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
  type GovernedMission,
} from "@/lib/cockpitClient";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
