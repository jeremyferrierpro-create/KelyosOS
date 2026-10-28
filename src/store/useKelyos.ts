"use client";

import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { nanoid } from "nanoid";
import type {
  AgentId,
  AgentMessage,
  ChatMessage,
  FileDoc,
  Mission,
  Subtask,
} from "@/lib/types";
import { AGENTS } from "@/lib/agents";
import {
  extractName,
  isMission,
  planMission,
  simulateOutput,
  smallTalk,
  synthesize,
} from "@/lib/simEngine";
import { callReal } from "@/lib/realEngine";
import { searchWeb, formatResearch, generateImageUrl } from "@/lib/runtime/tools";
import { runJs } from "@/lib/runtime/exec";
import { localComplete, localReady } from "@/lib/runtime/localBrain";
import { useOS, type Settings } from "./useOS";
import { speak } from "@/lib/voice";
import {
  api,
  fromRemoteMission,
  fromRemoteArtifact,
  toRemoteSubtask,
} from "@/lib/api";
import { queryDwwmKnowledge } from "@/lib/dwwm/competencies";
import {
  ensureDemoSession,
  createGovernedMission,
  executeGovernedMission,
  readGovernedMission,
  GovernedError,
  submitOrchestratedMission,
  getOrchestratedMission,
  getMissionStepJournal,
  cancelOrchestratedMission,
  getContinuationProposal,
  acceptContinuation,
  type GovernedMission,
  type CreateOrchestratedInput,
  type OrchestratedMissionDTO,
  type StepJournalResult,
  type ContinuationProposalResult,
} from "@/lib/cockpitClient";
import {
  renderOrchestratedReport,
  isTerminalMission,
  orchestratedMissionStatus,
} from "@/lib/orchestratedView";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Feature 003 (LOT 19) — Issue RÉELLE d'une commande d'annulation orchestrée.
 * `accepted` : le kernel a enregistré la demande (état retourné, ex. `cancel_requested`).
 * `rejected` : le kernel a refusé (ex. `conflict` mission déjà terminale, `unauthorized`,
 * `not_found`) ou la mission n'a pas d'identifiant kernel. L'UI rend ce verdict sans
 * jamais le maquiller en succès.
 */
export type GovernedCancelOutcome =
  | { kind: "accepted"; state: string; message: string }
  | { kind: "rejected"; code: string; message: string };

/**
 * Feature 004 (LOT 20) — Issue RÉELLE d'une demande de PROPOSITION de reprise
 * contrôlée. `accepted` : le kernel a calculé la proposition depuis la mission +
 * le journal persistés. `rejected` : échec authentique (409 inéligible, 401,
 * 404…) rendu tel quel, sans maquillage.
 */
export type GovernedContinuationProposalOutcome =
  | { kind: "accepted"; proposal: ContinuationProposalResult }
  | { kind: "rejected"; code: string; message: string };

/**
 * Feature 004 (LOT 20) — Issue RÉELLE de l'ACCEPTATION d'une reprise : le kernel
 * a soit créé la mission enfant (202, id retourné), soit refusé (409 idempotence/
 * inéligibilité, 401, 404). L'UI rend le verdict sans jamais le réinterpréter.
 */
export type GovernedContinuationAcceptOutcome =
  | { kind: "accepted"; childMissionId: string; reusedStepIds: string[]; message: string }
  | { kind: "rejected"; code: string; message: string };

/**
 * LOT 22 — Issue RÉELLE d'une exécution de code via la VOIE GOUVERNÉE
 * (`code.execute`, outil serveur sandboxé du kernel). Trois verdicts distincts,
 * jamais confondus, pour ne maquiller aucun résultat :
 *  - `success`      : la mission gouvernée est `completed` ET l'outil a renvoyé
 *    `ok:true` (sortie/console réelle + valeur retournée) ;
 *  - `runtime-error`: la mission est `completed` mais le code a levé côté serveur
 *    (`ok:false`) — exécution RÉELLE ayant échoué, rendue telle quelle ;
 *  - `rejected`     : refus LOCAL avant kernel (Python non gouverné, vide, occupé)
 *    OU échec gouverné persisté (auth/scope/moteur bloqué, mission `failed`).
 * Aucun succès n'est affirmé sans résultat réellement relu du noyau.
 */
export type GovernedCodeOutcome =
  | {
      status: "success";
      output: string;
      returned: string | null;
      durationMs: number | null;
      missionId: string;
      correlationId?: string;
    }
  | {
      status: "runtime-error";
      output: string;
      error: string;
      durationMs: number | null;
      missionId: string;
      correlationId?: string;
    }
  | { status: "rejected"; code: string; message: string; missionId?: string };

/** Maps the governed kernel lifecycle state to the cockpit's Mission status. */
function governedStatus(state: GovernedMission["state"]): Mission["status"] {
  switch (state) {
    case "completed":
      return "done";
    case "failed":
    case "cancelled":
      return "failed";
    default:
      return "running"; // queued | running
  }
}

function taskStatusFrom(state: GovernedMission["state"]): Subtask["status"] {
  switch (state) {
    case "completed":
      return "done";
    case "failed":
    case "cancelled":
      return "failed";
    default:
      return "running";
  }
}

/**
 * Renders the REAL persisted result (or the honest failure) as Markdown. Never fabricates
 * a success: a failed/cancelled mission shows its structured error, and the display is
 * explicitly attributed to the governed kernel (not a simulation, not a claim of an LLM).
 */
function renderGoverned(m: GovernedMission): string {
  if (m.state === "completed" && m.result) {
    const r = m.result as { audit?: Record<string, unknown>; output?: unknown };
    const audit = r.audit ?? {};
    const lines = [
      "### Exécution gouvernée réelle — `system.info`",
      `- Moteur : noyau gouverné Kelyos (outil réel, **non simulé**`,
      `- Outil : \`${String(audit.tool ?? "system.info")}\` · réel : ${String(audit.real ?? true)} · lecture seule : ${String(audit.readOnly ?? true)}`,
      `- Durée : ${String(audit.durationMs ?? "?")} ms · corrélation : \`${String(audit.correlationId ?? m.correlationId)}\``,
      `- État serveur persisté : **${m.state}** (relu après exécution)`,
      "",
      "Sortie réelle de l'outil :",
      "```json",
      JSON.stringify(r.output ?? {}, null, 2),
      "```",
    ];
    return lines.join("\n");
  }
  if (m.state === "failed" || m.state === "cancelled") {
    const code = m.error?.code ?? "unknown";
    const message = m.error?.message ?? "Échec sans détail.";
    return [
      `### Mission gouvernée : **${m.state}**`,
      `- Code : \`${code}\``,
      `- Message : ${message}`,
      "",
      "_Aucun résultat simulé n'est substitué à l'échec réel._",
    ].join("\n");
  }
  return `Mission gouvernée en état **${m.state}** — résultat non encore disponible.`;
}

/**
 * LOT 22 — Interprète le résultat PERSISTÉ d'une mission gouvernée ayant invoqué
 * l'outil `code.execute`. Distingue trois réalités sans jamais les confondre :
 * succès réel (ok:true), erreur d'exécution réelle (ok:false), et échec/refus
 * gouverné (mission failed/queued). Un succès n'est jamais affirmé sans `ok:true`
 * relu du noyau.
 */
function interpretCodeResult(m: GovernedMission): GovernedCodeOutcome {
  if (m.state === "failed" || m.state === "cancelled") {
    return {
      status: "rejected",
      code: m.error?.code ?? "failed",
      message: m.error?.message ?? "Exécution gouvernée échouée.",
      missionId: m.id,
    };
  }
  if (m.state !== "completed" || !m.result) {
    return {
      status: "rejected",
      code: m.state,
      message: "Résultat gouverné indisponible (mission non terminée).",
      missionId: m.id,
    };
  }
  const r = m.result as { audit?: Record<string, unknown>; output?: Record<string, unknown> };
  const out = (r.output ?? {}) as Record<string, unknown>;
  const audit = r.audit ?? {};
  const durationMs =
    typeof out.durationMs === "number"
      ? out.durationMs
      : typeof audit.durationMs === "number"
        ? audit.durationMs
        : null;
  const consoleOut = typeof out.output === "string" ? out.output : "";
  if (out.ok === true) {
    const returned =
      out.result === undefined || out.result === null
        ? null
        : typeof out.result === "string"
          ? out.result
          : String(out.result);
    return { status: "success", output: consoleOut, returned, durationMs, missionId: m.id, correlationId: m.correlationId };
  }
  const errorMsg = typeof out.error === "string" ? out.error : "Le code a échoué côté serveur.";
  return { status: "runtime-error", output: consoleOut, error: errorMsg, durationMs, missionId: m.id, correlationId: m.correlationId };
}

type Turn = { role: "user" | "assistant"; content: string };

/**
 * Brain-agnostic completion. Tries the selected real brain (local in-browser
 * model, or BYO-key API); returns null to signal "fall back to the simulated
 * engine". Agents are written once and run on whichever brain is active.
 */
async function think(
  settings: Settings,
  system: string,
  prompt: string,
  history: Turn[] = [],
): Promise<string | null> {
  if (settings.brain === "local" && localReady(settings.localModel)) {
    try {
      return await localComplete(system, prompt, history);
    } catch {
      return null;
    }
  }
  if (settings.brain === "api" && (settings.apiKey || settings.useServerKey)) {
    try {
      return await callReal(
        {
          provider: settings.apiProvider,
          apiKey: settings.apiKey,
          model: settings.apiModel || undefined,
        },
        system,
        prompt,
        history,
      );
    } catch {
      return null;
    }
  }
  return null;
}

/** Stream `full` out in small chunks, calling onChunk with the text-so-far. */
async function typeStream(
  full: string,
  onChunk: (soFar: string) => void,
  charsPer = 5,
  delay = 14,
) {
  let i = 0;
  while (i < full.length) {
    i = Math.min(full.length, i + charsPer);
    onChunk(full.slice(0, i));
    await sleep(delay);
  }
}

const FILE_FOR: Partial<Record<AgentId, { kind: FileDoc["kind"]; name: string }>> = {
  sage: { kind: "md", name: "research.md" },
  forge: { kind: "code", name: "solution.ts" },
  quill: { kind: "md", name: "draft.md" },
  iris: { kind: "note", name: "design-notes.md" },
  ledger: { kind: "data", name: "analysis.md" },
};

/** Grounds an agent prompt in the DWWM competency référentiel (client-safe). */
function dwwmContext(prompt: string, taskTitle: string): string {
  const comps = queryDwwmKnowledge(`${prompt} ${taskTitle}`);
  if (!comps.length) return "";
  const lines = comps.map((c) => `  - ${c.code} (${c.activity}) : ${c.title}`);
  return `\n\n[Référentiel DWWM — attendus métier applicables]\n${lines.join(
    "\n",
  )}\nAppuie-toi explicitement sur ces compétences de le Titre Pro DWWM.`;
}

// Cache du projet Neon par défaut (créé à la demande, tolérant hors-ligne).
let defaultProjectId: string | null | undefined;
// Phase 4F : garde une seule relecture gouvernée par montage (non persistée).
let governedHydrated = false;
async function ensureDefaultProject(): Promise<string | null> {
  if (defaultProjectId !== undefined) return defaultProjectId;
  const projects = await api.fetchProjects();
  if (projects && projects.length) {
    defaultProjectId = projects[0].id;
    return defaultProjectId;
  }
  const created = await api.createProject({
    name: "Workspace KelyOS",
    slug: "workspace-kelyos",
    description: "Projet par défaut du copilote KelyOS",
  });
  defaultProjectId = created?.id ?? null;
  return defaultProjectId;
}

interface KelyosState {
  chat: ChatMessage[];
  missions: Mission[];
  files: FileDoc[];
  bus: AgentMessage[];
  agentStatus: Record<AgentId, "idle" | "working" | "done">;
  activeMissionId: string | null;
  tokens: number;
  busy: boolean;
  memory: { name?: string };
  hydrated: boolean;

  sendChat: (text: string, spoken?: boolean) => Promise<void>;
  runMission: (prompt: string) => Promise<string>;
  runGovernedMission: (prompt: string) => Promise<void>;
  runGovernedOrchestrated: (prompt: string) => Promise<void>;
  /** LOT 22 — exécution JS via la voie gouvernée (`code.execute`), résultat relu honnêtement. */
  runGovernedCode: (code: string) => Promise<GovernedCodeOutcome>;
  cancelGovernedOrchestrated: (remoteId: string) => Promise<GovernedCancelOutcome>;
  proposeGovernedContinuation: (remoteId: string) => Promise<GovernedContinuationProposalOutcome>;
  acceptGovernedContinuation: (
    remoteId: string,
    overrides?: Record<string, { tool?: string; args?: Record<string, unknown> }>,
  ) => Promise<GovernedContinuationAcceptOutcome>;
  rehydrateGoverned: () => Promise<void>;
  hydrateFromNeon: () => Promise<void>;
  clearChat: () => void;
  removeFile: (id: string) => void;
  addNote: (name: string, content: string) => string;
  updateFile: (id: string, patch: { name?: string; content?: string }) => void;
  reset: () => void;
}

const idleStatus = (): Record<AgentId, "idle" | "working" | "done"> => ({
  atlas: "idle",
  sage: "idle",
  forge: "idle",
  quill: "idle",
  iris: "idle",
  ledger: "idle",
  echo: "idle",
});

export const useKelyos = create<KelyosState>()(
  persist(
    (set, get) => ({
      chat: [
        {
          id: "welcome",
          role: "kelyos",
          text: "Hi, I'm Kelyos — your AI operating system. Give me a goal and I'll put my team of seven agents on it. Try “research the best mechanical keyboards” or “build me a pricing page”.",
          ts: Date.now(),
        },
      ],
      missions: [],
      files: [],
      bus: [],
      agentStatus: idleStatus(),
      activeMissionId: null,
      tokens: 0,
      busy: false,
      memory: {},
      hydrated: false,

      clearChat: () =>
        set({
          chat: [
            {
              id: nanoid(8),
              role: "kelyos",
              text: "Fresh start. What are we building?",
              ts: Date.now(),
            },
          ],
        }),

      removeFile: (id) =>
        set((s) => ({ files: s.files.filter((f) => f.id !== id) })),

      addNote: (name, content) => {
        const id = nanoid(8);
        set((s) => ({
          files: [
            {
              id,
              name,
              kind: "note",
              content,
              createdBy: "you",
              ts: Date.now(),
            },
            ...s.files,
          ],
        }));
        return id;
      },

      updateFile: (id, patch) =>
        set((s) => ({
          files: s.files.map((f) => (f.id === id ? { ...f, ...patch } : f)),
        })),

      reset: () =>
        set({
          missions: [],
          files: [],
          bus: [],
          agentStatus: idleStatus(),
          activeMissionId: null,
          tokens: 0,
        }),

      // Read-through Neon : recharge l'état depuis la base (source de vérité).
      // Idempotent et non bloquant — bascule silencieuse si DB absente (503/hors-ligne).
      hydrateFromNeon: async () => {
        if (typeof window === "undefined") return;
        if (get().hydrated) return;
        set({ hydrated: true });

        const [remoteMissions, remoteArtifacts] = await Promise.all([
          api.fetchMissions(),
          api.fetchArtifacts(),
        ]);
        if (!remoteMissions && !remoteArtifacts) return;

        const state = get();
        const seenM = new Set(state.missions.map((m) => m.remoteId ?? m.id));
        const addMissions = (remoteMissions || [])
          .map(fromRemoteMission)
          .filter((m) => !seenM.has(m.id));

        const seenF = new Set(state.files.map((f) => f.remoteId ?? f.id));
        const addFiles = (remoteArtifacts || [])
          .map(fromRemoteArtifact)
          .filter((f) => !seenF.has(f.id));

        if (addMissions.length)
          set((s) => ({ missions: [...s.missions, ...addMissions] }));
        if (addFiles.length)
          set((s) => ({ files: [...s.files, ...addFiles] }));
      },

      sendChat: async (text, spoken = false) => {
        const trimmed = text.trim();
        if (!trimmed || get().busy) return;
        const os = useOS.getState();

        // lightweight memory: remember a name the user shares
        const captured = extractName(trimmed);
        if (captured) set((s) => ({ memory: { ...s.memory, name: captured } }));

        const userMsg: ChatMessage = {
          id: nanoid(8),
          role: "user",
          text: trimmed,
          ts: Date.now(),
        };
        const kelyosMsg: ChatMessage = {
          id: nanoid(8),
          role: "kelyos",
          text: "",
          ts: Date.now() + 1,
          streaming: true,
        };
        set((s) => ({ chat: [...s.chat, userMsg, kelyosMsg], busy: true }));

        const patchKelyos = (txt: string) =>
          set((s) => ({
            chat: s.chat.map((m) =>
              m.id === kelyosMsg.id ? { ...m, text: txt } : m,
            ),
          }));
        const finishKelyos = (missionId?: string) =>
          set((s) => ({
            chat: s.chat.map((m) =>
              m.id === kelyosMsg.id
                ? { ...m, streaming: false, missionId }
                : m,
            ),
          }));

        if (isMission(trimmed)) {
          const ack =
            "On it — briefing the team now. Open the **Agents** app to watch them work. I'll report back when it's done.";
          await typeStream(ack, patchKelyos);
          finishKelyos();
          os.openApp("agents");
          if (spoken && os.settings.voiceEnabled) speak(ack);

          const result = await get().runMission(trimmed);

          // Kelyos reports the synthesis as a follow-up message.
          const followId = nanoid(8);
          set((s) => ({
            chat: [
              ...s.chat,
              {
                id: followId,
                role: "kelyos",
                text: "",
                ts: Date.now(),
                streaming: true,
              },
            ],
          }));
          await typeStream(result, (txt) =>
            set((s) => ({
              chat: s.chat.map((m) =>
                m.id === followId ? { ...m, text: txt } : m,
              ),
            })),
          );
          set((s) => ({
            chat: s.chat.map((m) =>
              m.id === followId ? { ...m, streaming: false } : m,
            ),
            busy: false,
          }));
          if (spoken && os.settings.voiceEnabled) speak(result);
          return;
        }

        // plain conversational reply — now with memory + context
        const ctx = {
          name: get().memory.name,
          lastMissionTitle: get().missions[0]?.title,
          missionsCount: get().missions.length,
          filesCount: get().files.length,
        };
        const history = get()
          .chat.filter(
            (m) => m.id !== kelyosMsg.id && m.id !== userMsg.id && !!m.text,
          )
          .slice(-8)
          .map((m) => ({
            role: (m.role === "user" ? "user" : "assistant") as
              | "user"
              | "assistant",
            content: m.text,
          }));

        const sys = `You are Kelyos, a warm, concise AI operating system assistant with a team of agents. Reply in 1-3 sentences.${
          ctx.name ? ` The user's name is ${ctx.name}.` : ""
        }`;
        const llm = await think(os.settings, sys, trimmed, history);
        const reply = llm ?? smallTalk(trimmed, ctx);
        await typeStream(reply, patchKelyos);
        finishKelyos();
        set({ busy: false });
        if (spoken && os.settings.voiceEnabled) speak(reply);
      },

      runMission: async (prompt) => {
        const os = useOS.getState();
        const useLocal =
          os.settings.brain === "local" && localReady(os.settings.localModel);
        const useApi = os.settings.brain === "api" && (!!os.settings.apiKey || os.settings.useServerKey);
        const engineKind: Mission["engine"] = useLocal
          ? "local"
          : useApi
            ? "real"
            : "sim";
        const { title, subtasks } = planMission(prompt);
        const mission: Mission = {
          id: nanoid(8),
          title,
          prompt,
          status: "planning",
          createdAt: Date.now(),
          subtasks,
          result: "",
          engine: engineKind,
        };
        set((s) => ({
          missions: [mission, ...s.missions],
          activeMissionId: mission.id,
          agentStatus: idleStatus(),
        }));

        const mid = mission.id;
        const patchTask = (subId: string, patch: Partial<Subtask>) =>
          set((s) => ({
            missions: s.missions.map((m) =>
              m.id === mid
                ? {
                    ...m,
                    subtasks: m.subtasks.map((t) =>
                      t.id === subId ? { ...t, ...patch } : t,
                    ),
                  }
                : m,
            ),
          }));
        const setMission = (patch: Partial<Mission>) =>
          set((s) => ({
            missions: s.missions.map((m) =>
              m.id === mid ? { ...m, ...patch } : m,
            ),
          }));
        const post = (m: Omit<AgentMessage, "id" | "ts">) =>
          set((s) => ({
            bus: [
              ...s.bus,
              { ...m, id: nanoid(8), ts: Date.now() },
            ].slice(-200),
          }));
        const setStatus = (id: AgentId, st: "idle" | "working" | "done") =>
          set((s) => ({ agentStatus: { ...s.agentStatus, [id]: st } }));

        setMission({ status: "running" });

        const runTask = async (task: Subtask) => {
          const ag = AGENTS[task.agentId];
          setStatus(task.agentId, "working");
          patchTask(task.id, { status: "running", startedAt: Date.now() });
          post({ from: task.agentId, text: `Picking up: ${task.title}.` });
          await sleep(250 + Math.random() * 400);

          // Real tool use: Sage searches the live web before reasoning.
          let research = "";
          if (task.agentId === "sage") {
            post({ from: "sage", text: `🔎 web_search("${prompt.slice(0, 48)}")` });
            const { results, source } = await searchWeb(prompt);
            if (results.length) {
              research = formatResearch(prompt, results);
              post({
                from: "sage",
                text: `✓ ${results.length} live source${results.length > 1 ? "s" : ""} (${source})`,
              });
            } else {
              post({ from: "sage", text: "web_search came back empty — reasoning instead" });
            }
          }

          // One brain-agnostic call; null → fall back to the simulated engine.
          const dw = dwwmContext(prompt, task.title);
          let full: string;
          if (task.agentId === "sage" && research) {
            const llm = await think(
              os.settings,
              ag.system,
              `Mission: ${prompt}\n\nYou ran a web_search and got these LIVE results:\n\n${research}\n\nDeliver your subtask "${task.title}": synthesize the key findings in tight bullets and cite the sources.${dw}`,
            );
            full = llm ?? research;
          } else {
            const llm = await think(
              os.settings,
              ag.system,
              `Mission: ${prompt}\n\nYour subtask: ${task.title}\nRespond as ${ag.name} (${ag.role}).${dw}`,
            );
            full = llm ?? simulateOutput(task.agentId, prompt);
          }

          // Real tool use: Forge actually RUNS the JS it writes.
          if (task.agentId === "forge") {
            const m = full.match(/```(?:js|javascript)\n([\s\S]*?)```/);
            if (m) {
              post({ from: "forge", text: "▶ run_js(prototype)" });
              const res = await runJs(m[1]);
              full += res.ok
                ? `\n\n**▶ Live output** (${res.durationMs}ms):\n\`\`\`\n${res.output || "(no output)"}\n\`\`\``
                : `\n\n**▶ Execution failed:** ${res.error}`;
              post({
                from: "forge",
                text: res.ok ? `✓ ran in ${res.durationMs}ms` : "execution failed",
              });
            }
          }

          // Real tool use: Iris generates an actual concept image.
          if (task.agentId === "iris") {
            post({ from: "iris", text: "🎨 image_gen(concept)" });
            const imgPrompt = `${prompt.slice(0, 70)}, minimal concept art, dark`;
            const url = generateImageUrl(
              imgPrompt,
              1 + Math.floor(Math.random() * 9999),
            );
            full += `\n\n![concept](${url})`;
            set((s) => ({
              files: [
                {
                  id: nanoid(8),
                  name: "concept.jpg",
                  kind: "image",
                  content: url,
                  createdBy: "iris",
                  missionId: mid,
                  ts: Date.now(),
                },
                ...s.files,
              ],
            }));
            post({ from: "iris", text: "✓ generated concept image" });
          }

          await typeStream(
            full,
            (txt) => patchTask(task.id, { output: txt }),
            6,
            12,
          );
          // P0 Fix : mettre à jour la référence de la sous-tâche locale
          task.output = full;
          patchTask(task.id, { output: full, status: "done", finishedAt: Date.now() });
          setStatus(task.agentId, "done");
          set((s) => ({ tokens: s.tokens + Math.ceil(full.length / 4) }));
          post({ from: task.agentId, text: `Finished: ${task.title}.` });

          // save artifact files for the building agents
          const fileSpec = FILE_FOR[task.agentId];
          if (fileSpec) {
            set((s) => ({
              files: [
                {
                  id: nanoid(8),
                  name: fileSpec.name,
                  kind: fileSpec.kind,
                  content: full,
                  createdBy: task.agentId,
                  missionId: mid,
                  ts: Date.now(),
                },
                ...s.files,
              ],
            }));
          }
        };

        // 1. Atlas plans first.
        const atlas = subtasks.find((t) => t.agentId === "atlas")!;
        await runTask(atlas);

        // 2. Core specialists work in parallel.
        const core = subtasks.filter(
          (t) => t.agentId !== "atlas" && t.agentId !== "echo",
        );
        await Promise.all(core.map(runTask));

        // 3. Echo reviews last.
        const echo = subtasks.find((t) => t.agentId === "echo");
        if (echo) await runTask(echo);

        const result = synthesize(prompt);
        setMission({ status: "done", result });
        set({ activeMissionId: null });

        // P0 Fix : Récupérer les sous-tâches à jour depuis le store pour éviter les sections vides
        const currentMission = get().missions.find((m) => m.id === mid);
        const resolvedSubtasks = currentMission?.subtasks || subtasks;

        // save the synthesis + reset agent badges shortly after
        const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40);
        const artifactContent = `# ${title}\n\n${result}\n\n---\n\n${resolvedSubtasks
          .map((t) => `## ${AGENTS[t.agentId].name} — ${t.title}\n\n${t.output || "(Aucune sortie)"}`)
          .join("\n\n")}`;

        set((s) => ({
          files: [
            {
              id: nanoid(8),
              name: `${slug || "mission"}.md`,
              kind: "md",
              content: artifactContent,
              createdBy: "atlas",
              missionId: mid,
              ts: Date.now(),
            },
            ...s.files,
          ],
        }));

        // Persistance Neon 100% : crée la mission serveur (uuid), puis l'artefact
        // qui y est rattaché (projectId + missionId réels). Non bloquant pour l'UI.
        if (typeof window !== "undefined") {
          (async () => {
            const projectId = await ensureDefaultProject();
            const remoteMission = await api.createMission({
              projectId: projectId ?? undefined,
              title,
              goal: prompt,
              status: "completed",
              plan: { subtasks: resolvedSubtasks.map(toRemoteSubtask) },
            });
            const missionId = remoteMission?.id;
            if (missionId) {
              set((s) => ({
                missions: s.missions.map((m) =>
                  m.id === mid ? { ...m, remoteId: missionId } : m,
                ),
              }));
            }
            const saved = await api.saveArtifact({
              projectId: projectId ?? undefined,
              missionId: missionId ?? undefined,
              title: `${title} (Rapport)`,
              type: "doc",
              content: artifactContent,
              filePath: `${slug || "mission"}.md`,
              metadata: { authorAgent: "atlas" },
            });
            if (saved) {
              set((s) => ({
                files: s.files.map((f) =>
                  f.missionId === mid && f.name === `${slug || "mission"}.md`
                    ? {
                        ...f,
                        remoteId: saved.id,
                        missionId,
                        projectId: saved.projectId ?? undefined,
                      }
                    : f,
                ),
              }));
            }
          })().catch((err) => console.warn("Sync Neon non critique:", err));
        }

        useOS.getState().notify({
          title: "Mission complete",
          body: title,
          icon: "Sparkles",
          color: "#7c6cff",
        });

        setTimeout(() => set({ agentStatus: idleStatus() }), 2500);
        return result;
      },

      runGovernedMission: async (prompt) => {
        const t = prompt.trim();
        if (!t) return;
        const mid = nanoid(8);
        const taskId = nanoid(6);
        const mission: Mission = {
          id: mid,
          title: `Noyau gouverné · ${t.slice(0, 48)}`,
          prompt: t,
          status: "running",
          createdAt: Date.now(),
          result: "",
          engine: "real",
          governed: true,
          subtasks: [
            {
              id: taskId,
              agentId: "atlas",
              title: "Exécution réelle gouvernée (system.info)",
              status: "running",
              output: "",
              deps: [],
            },
          ],
        };
        set((s) => ({ missions: [mission, ...s.missions], activeMissionId: mid }));
        const patchMission = (patch: Partial<Mission>) =>
          set((s) => ({
            missions: s.missions.map((m) => (m.id === mid ? { ...m, ...patch } : m)),
          }));
        const patchTask = (patch: Partial<Subtask>) =>
          set((s) => ({
            missions: s.missions.map((m) =>
              m.id === mid
                ? {
                    ...m,
                    subtasks: m.subtasks.map((task) =>
                      task.id === taskId ? { ...task, ...patch } : task,
                    ),
                  }
                : m,
            ),
          }));

        try {
          // 1) explicit, bounded demo session (server decides identity/scope)
          await ensureDemoSession();
          // 2) create a governed, persisted mission (server idempotency guards doubles)
          const { mission: created } = await createGovernedMission(t, nanoid(12));
          patchMission({ remoteId: created.id });
          patchTask({
            output: `Mission gouvernée créée (id ${created.id}) · état ${created.state}. Exécution de l'outil réel…`,
          });
          // 3) run the authorized READ-ONLY real tool through the kernel
          await executeGovernedMission(created.id, "system.info");
          // 4) RE-READ the persisted state/result via a DISTINCT request (proof of persistence)
          const { mission: reloaded } = await readGovernedMission(created.id, true);
          const text = renderGoverned(reloaded);
          patchMission({ status: governedStatus(reloaded.state), result: text, remoteId: reloaded.id });
          patchTask({ status: taskStatusFrom(reloaded.state), output: text });
          useOS.getState().notify({
            title:
              reloaded.state === "completed"
                ? "Mission gouvernée terminée"
                : "Mission gouvernée échouée",
            body: t.slice(0, 60),
            icon: reloaded.state === "completed" ? "Sparkles" : "X",
            color: reloaded.state === "completed" ? "#34d399" : "#fb7185",
          });
        } catch (err) {
          // Honest failure — NEVER fall back to simulateOutput().
          const ge =
            err instanceof GovernedError
              ? err
              : new GovernedError("internal", "Erreur inattendue du client gouverné.", 0);
          const text = [
            "### Mission gouvernée : échec",
            `- Code : \`${ge.code}\``,
            `- Message : ${ge.message}`,
            ge.correlationId ? `- Corrélation : \`${ge.correlationId}\`` : "",
            "",
            ge.code === "unauthorized"
              ? "Session de démonstration absente ou expirée — réactivez la démo."
              : "_Aucune sortie simulée n'est substituée à l'échec réel._",
          ]
            .filter(Boolean)
            .join("\n");
          patchMission({ status: "failed", result: text });
          patchTask({ status: "failed", output: text });
        } finally {
          set({ activeMissionId: null });
        }
      },

      // LOT 22 — Exécution JavaScript par la VOIE GOUVERNÉE (réutilise le contrat
      // kernel existant : session démo → mission gouvernée → outil réel `code.execute`
      // → RELECTURE du résultat persisté). N'introduit AUCUN nouvel endpoint et ne
      // contourne ni le kernel ni SocGuard ni le Tool Registry. Ne fabrique JAMAIS un
      // succès : le verdict provient de `ok` relu du noyau. Python = pas de voie
      // gouvernée serveur (`code.execute` est JS-only) → refus explicite, non simulé.
      runGovernedCode: async (code) => {
        const src = (code ?? "").trim();
        if (!src) return { status: "rejected", code: "empty", message: "Aucun code à exécuter." };
        // Garde anti double-soumission : une mission est déjà pilotée côté cockpit.
        if (get().activeMissionId != null)
          return { status: "rejected", code: "busy", message: "Une mission est déjà en cours." };
        // Périmètre gouverné : uniquement JavaScript (l'outil serveur est JS-only).
        // La voie navegador (Pyodide) reste disponible pour Python, NON gouvernée.
        try {
          await ensureDemoSession();
          const { mission: created } = await createGovernedMission(
            `Exécution JS gouvernée · ${src.slice(0, 48)}`,
            nanoid(12),
          );
          await executeGovernedMission(created.id, "code.execute", { code: src, language: "javascript" });
          // Relit le résultat PERSISTÉ (preuve de persistance ; pas de succès supposé).
          const { mission: reloaded } = await readGovernedMission(created.id);
          return interpretCodeResult(reloaded);
        } catch (err) {
          if (err instanceof GovernedError)
            return { status: "rejected", code: err.code, message: err.message };
          return {
            status: "rejected",
            code: "internal",
            message: "Le noyau gouverné n'a pas pu traiter la demande.",
          };
        }
      },

      // Feature 003 (LOT 18) — Pilotage RÉEL d'une mission orchestrée multi-étapes
      // depuis le cockpit, via le noyau gouverné (Operator Core). Additif : n'affecte
      // pas `runMission` (repli simulé licite, ADR-0001). Ne fabrique JAMAIS un succès :
      // l'affichage provient de la relecture du kernel (état de mission + journal d'étapes).
      runGovernedOrchestrated: async (prompt) => {
        const t = prompt.trim();
        if (!t) return;
        // Garde anti double-soumission au niveau store : une mission (simulée ou
        // gouvernée) est déjà en cours → refus silencieux côté client, sans créer
        // de seconde mission ni toucher à la première.
        if (get().activeMissionId != null) return;
        const mid = nanoid(8);
        const taskId = nanoid(6);
        const mission: Mission = {
          id: mid,
          title: `Noyau gouverné orchestré · ${t.slice(0, 48)}`,
          prompt: t,
          status: "running",
          createdAt: Date.now(),
          result: "",
          engine: "real",
          governed: true,
          orchestrated: true,
          subtasks: [
            {
              id: taskId,
              agentId: "atlas",
              title: "Mission orchestrée réelle (2 étapes gouvernées)",
              status: "running",
              output: "",
              deps: [],
            },
          ],
        };
        set((s) => ({ missions: [mission, ...s.missions], activeMissionId: mid }));
        const patchMission = (patch: Partial<Mission>) =>
          set((s) => ({
            missions: s.missions.map((m) => (m.id === mid ? { ...m, ...patch } : m)),
          }));
        const patchTask = (patch: Partial<Subtask>) =>
          set((s) => ({
            missions: s.missions.map((m) =>
              m.id === mid
                ? {
                    ...m,
                    subtasks: m.subtasks.map((task) =>
                      task.id === taskId ? { ...task, ...patch } : task,
                    ),
                  }
                : m,
            ),
          }));

        try {
          await ensureDemoSession();
          // Plan DÉTERMINISTE d'outils réels read-only (system.info) : exerce le VRAI
          // chemin gouverné (DAG + dépendance + journal + verdicts LOT 17) sans coût ni
          // effet externe. La sélection de plan par LLM reste BLOCKED (décision D6).
          const input: CreateOrchestratedInput = {
            goal: t,
            steps: [
              { id: "s1", tool: "system.info", args: {} },
              { id: "s2", tool: "system.info", args: {}, dependsOn: ["s1"] },
            ],
            limits: { maxSteps: 8, stepTimeoutMs: 15000, missionTimeoutMs: 40000 },
            idempotencyKey: nanoid(12),
          };
          const { mission: submitted } = await submitOrchestratedMission(input);
          patchMission({ remoteId: submitted.id });
          patchTask({
            output: `Mission orchestrée créée (id ${submitted.id}) · état ${submitted.state}. Polling borné…`,
          });

          // Attente bornée de l'état terminal (aucune invention si plafond atteint).
          let current: OrchestratedMissionDTO = submitted;
          const deadline = Date.now() + 45000;
          while (!isTerminalMission(current.state) && Date.now() < deadline) {
            await sleep(800);
            const { mission: m } = await getOrchestratedMission(submitted.id);
            current = m;
          }

          // Relecture du journal d'étapes RÉEL (best-effort ; null toléré).
          let journal: StepJournalResult | null = null;
          try {
            journal = await getMissionStepJournal(submitted.id);
          } catch {
            journal = null;
          }

          const text = renderOrchestratedReport(current, journal);
          const status = orchestratedMissionStatus(current.state);
          patchMission({ status, result: text, remoteId: current.id });
          patchTask({ status: status === "done" ? "done" : status === "failed" ? "failed" : "running", output: text });
          useOS.getState().notify({
            title:
              current.state === "succeeded"
                ? "Mission orchestrée terminée"
                : `Mission orchestrée : ${current.state}`,
            body: t.slice(0, 60),
            icon: current.state === "succeeded" ? "Sparkles" : "X",
            color: current.state === "succeeded" ? "#34d399" : "#fb7185",
          });
        } catch (err) {
          // Honest failure — NEVER fall back to simulateOutput().
          const ge =
            err instanceof GovernedError
              ? err
              : new GovernedError("internal", "Erreur inattendue du client gouverné.", 0);
          const text = [
            "### Mission orchestrée : échec réel",
            `- Code : \`${ge.code}\``,
            `- Message : ${ge.message}`,
            ge.correlationId ? `- Corrélation : \`${ge.correlationId}\`` : "",
            "",
            "_Aucune sortie simulée n'est substituée à l'échec réel._",
          ]
            .filter(Boolean)
            .join("\n");
          patchMission({ status: "failed", result: text });
          patchTask({ status: "failed", output: text });
        } finally {
          set({ activeMissionId: null });
        }
      },

      // Feature 003 (LOT 19) — Annulation RÉELLE d'une mission orchestrée depuis le
      // cockpit. Retourne l'issue authentique du kernel (acceptée/refusée) que l'UI
      // affiche telle quelle. Garde locale : une mission déjà terminale côté cockpit
      // n'est pas renvoyée au kernel (le backend renverrait 409 conflict de toute façon).
      cancelGovernedOrchestrated: async (remoteId) => {
        if (!remoteId) {
          return {
            kind: "rejected",
            code: "no_remote_id",
            message: "Aucun identifiant kernel pour cette mission — annulation impossible.",
          };
        }
        const local = get().missions.find((m) => m.remoteId === remoteId);
        if (local && local.status !== "running" && local.status !== "planning") {
          return {
            kind: "rejected",
            code: "already_terminal",
            message: `Mission déjà dans un état terminal (${local.status}) — annulation refusée localement.`,
          };
        }
        try {
          const r = await cancelOrchestratedMission(remoteId);
          return {
            kind: "accepted",
            state: r.state,
            message:
              r.message ??
              `Annulation transmise au kernel — état ${r.state} (issue finalisée par le moteur).`,
          };
        } catch (err) {
          const ge =
            err instanceof GovernedError
              ? err
              : new GovernedError("internal", "Erreur inattendue du client gouverné.", 0);
          return { kind: "rejected", code: ge.code, message: ge.message };
        }
      },

      // Feature 004 (LOT 20) — Proposition de reprise contrôlée : LECTURE seule
      // auprès du kernel, qui la calcule depuis la mission + le journal PERSISTÉS.
      // Aucun effet, aucune exécution déclenchée ; le verdict d'inéligibilité (409)
      // est retourné tel quel, jamais transformé en succès ni en silence.
      proposeGovernedContinuation: async (remoteId) => {
        if (!remoteId) {
          return {
            kind: "rejected",
            code: "no_remote_id",
            message: "Aucun identifiant kernel pour cette mission — reprise impossible.",
          };
        }
        try {
          const proposal = await getContinuationProposal(remoteId);
          return { kind: "accepted", proposal };
        } catch (err) {
          const ge =
            err instanceof GovernedError
              ? err
              : new GovernedError("internal", "Erreur inattendue du client gouverné.", 0);
          return { kind: "rejected", code: ge.code, message: ge.message };
        }
      },

      // Feature 004 (LOT 20) — ACCEPTATION explicite de la reprise : le kernel
      // crée la mission ENFANT via le même chemin gouverné submit (202) ; le cockpit
      // suit ensuite l'enfant par polling + relecture journal, exactement comme le
      // launch LOT 18. Les seules corrections du plan rejoué sont les `overrides`
      // explicitement fournis par l'opérateur — le kernel ne s'auto-corrige jamais.
      // Garde `activeMissionId` : pas de double soumission ; jamais de succès fabriqué.
      acceptGovernedContinuation: async (remoteId, overrides) => {
        if (!remoteId) {
          return {
            kind: "rejected",
            code: "no_remote_id",
            message: "Aucun identifiant kernel pour cette mission — reprise impossible.",
          };
        }
        if (get().activeMissionId != null) {
          return {
            kind: "rejected",
            code: "busy",
            message: "Une mission est déjà en cours dans ce cockpit — aucune seconde soumission.",
          };
        }
        try {
          await ensureDemoSession();
          const accepted = await acceptContinuation(remoteId, overrides);
          const child = accepted.mission;
          const parent = get().missions.find((m) => m.remoteId === remoteId);
          const goal = parent?.prompt ?? "Reprise contrôlée";
          const mid = nanoid(8);
          const taskId = nanoid(6);
          const mission: Mission = {
            id: mid,
            title: `Reprise contrôlée · ${goal.slice(0, 42)}`,
            prompt: goal,
            status: "running",
            createdAt: Date.now(),
            result: "",
            engine: "real",
            governed: true,
            orchestrated: true,
            remoteId: child.id,
            parentMissionId: accepted.parentMissionId,
            conversationId: accepted.conversationId,
            subtasks: [
              {
                id: taskId,
                agentId: "atlas",
                title: "Mission de reprise (étapes rejouées, kernel gouverné)",
                status: "running",
                output: `Enfant ${child.id} créé (état ${child.state}) · étapes réutilisées au journal : ${accepted.reusedStepIds.join(", ") || "aucune"}. Polling borné…`,
                deps: [],
              },
            ],
          };
          set((s) => ({ missions: [mission, ...s.missions], activeMissionId: mid }));
          const patchChild = (patch: Partial<Mission>) =>
            set((s) => ({
              missions: s.missions.map((m) => (m.id === mid ? { ...m, ...patch } : m)),
            }));
          const patchChildTask = (patch: Partial<Subtask>) =>
            set((s) => ({
              missions: s.missions.map((m) =>
                m.id === mid
                  ? { ...m, subtasks: m.subtasks.map((t) => (t.id === taskId ? { ...t, ...patch } : t)) }
                  : m,
              ),
            }));

          let current: OrchestratedMissionDTO = child;
          const deadline = Date.now() + 45000;
          while (!isTerminalMission(current.state) && Date.now() < deadline) {
            await sleep(800);
            const { mission: m } = await getOrchestratedMission(child.id);
            current = m;
          }
          let journal: StepJournalResult | null = null;
          try {
            journal = await getMissionStepJournal(child.id);
          } catch {
            journal = null;
          }
          const text = renderOrchestratedReport(current, journal);
          const status = orchestratedMissionStatus(current.state);
          patchChild({ status, result: text });
          patchChildTask({
            status: status === "done" ? "done" : status === "failed" ? "failed" : "running",
            output: text,
          });
          useOS.getState().notify({
            title:
              current.state === "succeeded"
                ? "Reprise contrôlée terminée"
                : `Reprise contrôlée : ${current.state}`,
            body: goal.slice(0, 60),
            icon: current.state === "succeeded" ? "Sparkles" : "X",
            color: current.state === "succeeded" ? "#34d399" : "#fb7185",
          });
          return {
            kind: "accepted",
            childMissionId: child.id,
            reusedStepIds: accepted.reusedStepIds,
            message: `Mission enfant ${child.id} créée et suivie — fil ${accepted.conversationId.slice(0, 8)}.`,
          };
        } catch (err) {
          const ge =
            err instanceof GovernedError
              ? err
              : new GovernedError("internal", "Erreur inattendue du client gouverné.", 0);
          // Refus authentique (409 inéligible/idempotence, 401, 404) : retourné tel
          // quel, AUCUNE mission enfant créée, AUCUN succès simulé.
          return { kind: "rejected", code: ge.code, message: ge.message };
        } finally {
          set({ activeMissionId: null });
        }
      },

      // Phase 4F : au rafraîchissement, relire l'état/résultat RÉELS depuis
      // kernel_missions (source de vérité) plutôt que de s'en remettre au seul cache
      // localStorage. Réutilise le cookie de session démo s'il existe encore ; ne
      // MINT jamais de session ici (la démo reste une activation explicite). Sans
      // session valide (401) ou magasin indisponible, on conserve la vue réelle déjà
      // persistée — jamais de fabrication ni de faux succès.
      rehydrateGoverned: async () => {
        if (typeof window === "undefined") return;
        if (governedHydrated) return;
        governedHydrated = true;
        const governed = get().missions.filter((m) => m.governed && m.remoteId);
        for (const m of governed) {
          try {
            const { mission: reloaded } = await readGovernedMission(m.remoteId!, true);
            const text = renderGoverned(reloaded);
            set((s) => ({
              missions: s.missions.map((x) =>
                x.id === m.id
                  ? {
                      ...x,
                      status: governedStatus(reloaded.state),
                      result: text,
                      subtasks: x.subtasks.map((t) =>
                        x.governed && t.agentId === "atlas"
                          ? { ...t, status: taskStatusFrom(reloaded.state), output: text }
                          : t,
                      ),
                    }
                  : x,
              ),
            }));
          } catch {
            // Session absente/expirée ou indisponible : conserver le réel déjà affiché.
          }
        }
      },
    }),
    {
      name: "kelyos-data",
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        files: s.files,
        missions: s.missions,
        memory: s.memory,
      }),
    },
  ),
);
