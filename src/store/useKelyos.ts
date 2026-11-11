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
  planMissionAsync,
  simulateOutput,
  smallTalk,
  synthesize,
} from "@/lib/simEngine";
import { callReal } from "@/lib/realEngine";
import { searchWeb, formatResearch, generateImageUrl } from "@/lib/runtime/tools";
import { runJs } from "@/lib/runtime/exec";
import { localComplete, localReady } from "@/lib/runtime/localBrain";
import { routeBrain, type BrainRequest } from "@/lib/brainRouter";
import { useOS, type Settings } from "./useOS";
import { useMail } from "./useMail";
import { speak, withEngineLabel } from "@/lib/voice";
import {
  VOICE_HELP,
  governedStateLabel,
  parseVoiceCommand,
  voiceIdempotencyKey,
  type VoiceOutcome,
} from "@/lib/voice/commands";
import {
  createRemoteMission,
  fromRemoteArtifact,
  fromRemoteMission,
  listRemoteArtifacts,
  listRemoteMissions,
  saveRemoteArtifact,
  toRemoteSubtask,
} from "@/lib/persistenceClient";
import { queryDwwmKnowledge } from "@/lib/dwwm/competencies";
import { ensureWorkspaceProject, listWorkspaceProjects } from "@/lib/projectsClient";
import { useSession } from "@/lib/session/useSession";
import { SCOPE } from "@/lib/kernel/types";
import {
  ensureExecutionSession,
  createGovernedMission,
  executeGovernedMission,
  readGovernedMission,
  getDemoAtelier,
  GovernedError,
  submitOrchestratedMission,
  getOrchestratedMission,
  getMissionStepJournal,
  cancelOrchestratedMission,
  getContinuationProposal,
  acceptContinuation,
  type ExecutionApprovalView,
  type GovernedMission,
  type CreateOrchestratedInput,
  type OrchestratedMissionDTO,
  type StepJournalResult,
  type ContinuationProposalResult,
} from "@/lib/cockpitClient";
import { isProjectCapabilityTool } from "@/lib/kernel/capability-tools";
import {
  listMissionApprovals,
  decideApproval,
  ApprovalError,
  type ApprovalView,
} from "@/lib/approvalClient";
import { interpretToolResult, readPersisted, type ToolVerdict } from "@/lib/devtools/verdict";
import { renderJournal } from "@/lib/devtools/journal";
import {
  renderOrchestratedReport,
  isTerminalMission,
  isAwaitingApproval,
  orchestratedMissionStatus,
} from "@/lib/orchestratedView";
// Feature 045 (C-124, D-FK-11) — client PAR PAS fail-fermé (T014) : lecture des demandes,
// décision humaine (CAS, `resumed:false` contractuel), reprise explicite. Messages serveur
// propagés TELS QUELS, jamais de réinterprétation ni d'objet à moitié lu.
import {
  listOrchestratedMissionApprovals,
  decideOrchestratedApproval,
  resumeOrchestratedMissionViaHttp,
  OrchestratedApprovalError,
  type OrchestratedApprovalView,
} from "@/lib/orchestratedApprovalClient";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Feature 039 (C-118, D-FK-12) — pointeur de l'atelier de DÉMONSTRATION, lu côté serveur.
 * Rends le `projectId` de l'atelier UNIQUEMENT s'il est `provisioned` ; sinon `null` (atelier
 * absent/non seedé, route injoignable, refus). Passing `null` laisse la route d'exécution
 * refuser nommément la capacité (`project_root_missing`) : le client ne DÉDUIT jamais une
 * racine, et n'écrira jamais dans le dépôt. Échec de lecture = `null`, jamais une lève.
 */
async function resolveDemoAtelierProjectId(): Promise<string | null> {
  try {
    const pointer = await getDemoAtelier();
    return pointer.workspaceState === "provisioned" ? pointer.projectId : null;
  } catch {
    return null;
  }
}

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

/**
 * Feature 020 (P055) — entrée d'une exécution gouvernée **générique** d'outil du
 * registre (`code.execute`, `test.run`, `project.analyze`, `code.analyze`, `system.info`,
 * `file.write`). `missionId` fourni = **relance** après décision humaine : le contrat #09
 * veut que la reprise soit un NOUVEL appel humain à `/execute` sur la MÊME mission —
 * jamais un automatisme du runtime.
 */
export interface GovernedToolRunInput {
  tool: string;
  args?: unknown;
  /** Libellé de la commande : sert de `request` persisté (traçabilité de la mission). */
  label: string;
  missionId?: string;
}

/**
 * Issue RÉELLE d'un outil gouverné, telle que relue du noyau. Quatre canaux, jamais
 * confondus : le **verdict** interprété (`verdict.ts`), le **journal** persisté rendu
 * (`journal.ts`), la **demande d'approbation** en attente s'il y en a une, et l'**erreur
 * de transport** (code et message du serveur TELS QUELS, FR-017). `verdict === null`
 * signifie « aucune mission lisible » — jamais « succès ».
 */
export interface GovernedToolRunResult {
  missionId: string | null;
  verdict: ToolVerdict | null;
  journal: string[];
  /** Demande dont la décision humaine est attendue (`/execute` ou relecture de la liste). */
  pending: ExecutionApprovalView | ApprovalView | null;
  error: { code: string; message: string } | null;
}

/** Liste des demandes d'approbation d'une mission — refus typé, jamais une liste vide maquillée. */
export type GovernedApprovalListOutcome =
  | { kind: "listed"; approvals: ApprovalView[] }
  | { kind: "rejected"; code: string; message: string };

/**
 * Décision HUMAINE enregistrée (CAS serveur `pending → approved|denied`). `resumed:
 * false` est un **contrat** prouvé en #09 : le runtime ne relance jamais seul — c'est
 * à l'opérateur de relancer la commande (`runGovernedTool` avec `missionId`).
 */
export type GovernedApprovalDecisionOutcome =
  | { kind: "decided"; approval: ApprovalView; resumed: false }
  | { kind: "rejected"; code: string; message: string };

/**
 * Feature 045 (C-124) — issues des trois gestes humains du chemin ORCHESTRÉ par pas.
 * Calquées sur les patronnes mono (#055/T022), élargies au `stepId` (vue portée par le
 * client fail-fermé). `rejected` porte le code et le message du runtime TELS QUELS
 * (409 `already_decided`/`expired`/`conflict`, 404 anti-énum, réseau) — jamais maquillés.
 */
export type OrchestratedApprovalListOutcome =
  | { kind: "listed"; approvals: OrchestratedApprovalView[] }
  | { kind: "rejected"; code: string; message: string };

export type OrchestratedApprovalDecisionOutcome =
  | { kind: "decided"; approval: OrchestratedApprovalView; resumed: false }
  | { kind: "rejected"; code: string; message: string };

export type OrchestratedResumeOutcome =
  | { kind: "resumed"; missionId: string; state: string }
  | { kind: "rejected"; code: string; message: string };

/**
 * Feature 051 (C-126) T015/T016 — issue du parcours Jarvis : proposition affichée,
 * jamais exécutée sans décision #09. `proposed` = proposition (+ question éventuelle)
 * à afficher ; `refused` = refus nommé (routeur injoignable, invalide, hors catalogue,
 * grammaire prioritaire, clarification épuisée). Aucune mission créée à ce stade.
 */
export type JarvisProposalOutcome =
  | {
      kind: "proposed";
      tool: string;
      args: Record<string, unknown>;
      state: string;
      missingFields: string[];
      expiresAt: string;
      question?: { field: string; asked: number; left: number };
    }
  | { kind: "refused"; code: string; message: string };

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
  if (m.state === "awaiting_approval") {
    return [
      "### En attente de ta décision humaine",
      `- Mission gouvernée \`${m.id}\` · corrélation \`${m.correlationId}\``,
      "- La garde d'écriture à risque (#09) a bloqué l'outil : **il n'a pas été appelé, aucun octet n'a été écrit**.",
      "- Une demande d'approbation est persistée. Décide (approuver/refuser), puis relance la commande.",
      "",
      "_Ni succès ni refus : le système attend une décision humaine._",
    ].join("\n");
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
 * `code.execute`, sous le contrat à trois statuts de `GovernedCodeOutcome`.
 *
 * Feature 020 (P055) T020 : l'arithmétique du verdict n'est plus DUPLIQUÉE ici — elle
 * vient du module PUR `interpretToolResult` (qui distingue cinq réalités) et ce bloc
 * n'est qu'un **adaptateur** de forme. Conséquence mesurée, corrigeant le défaut T005
 * côté écran : un `awaiting_approval` n'est plus jamais rendu comme une exécution
 * échouée ni comme un succès, mais comme l'attente d'une décision humaine.
 */
function interpretCodeResult(m: GovernedMission): GovernedCodeOutcome {
  const v = interpretToolResult(m);
  const p = readPersisted(m.result);
  const consoleOut = typeof p.output?.output === "string" ? p.output.output : "";

  if (v.kind === "success") {
    const r = p.output?.result;
    const returned =
      r === undefined || r === null ? null : typeof r === "string" ? r : String(r);
    return {
      status: "success",
      output: consoleOut,
      returned,
      durationMs: v.durationMs,
      missionId: m.id,
      correlationId: m.correlationId,
    };
  }
  if (v.kind === "runtime-error") {
    const errorMsg =
      typeof p.output?.error === "string" ? p.output.error : v.message ?? "Le code a échoué côté serveur.";
    return {
      status: "runtime-error",
      output: consoleOut,
      error: errorMsg,
      durationMs: v.durationMs,
      missionId: m.id,
      correlationId: m.correlationId,
    };
  }
  // `governed-refusal` | `awaiting-decision` | `incomplete` → refus typé, code et message
  // relus tels quels (contrat LOT 22 : trois statuts, aucun succès inventé).
  return {
    status: "rejected",
    code: v.code ?? m.state,
    message: v.message ?? v.title,
    missionId: m.id,
  };
}

type Turn = { role: "user" | "assistant"; content: string };

/**
 * Brain-agnostic completion. Tries the selected real brain (local in-browser
 * model, or server-key API through the governed gateway); returns null to signal
 * "fall back to the simulated engine". Agents are written once and run on
 * whichever brain is active. T013 (D4) : plus d'`apiKey` envoyée du navigateur ; un `401`
 * n'est plus un échec MUET — il rend le sentinel `AUTH_LOST`, que l'appelant DIT à l'écran.
 */
const AUTH_LOST = "__auth_lost__";

async function think(
  settings: Settings,
  system: string,
  prompt: string,
  history: Turn[] = [],
  role: "converse" | "tools" | "code" = "converse",
): Promise<string | null> {
  if (settings.brain === "local" && localReady(settings.localModel)) {
    try {
      return await localComplete(system, prompt, history);
    } catch {
      return null;
    }
  }
  // 051 T026 — Brain Ollama : serveur local via route gouvernée, refus nommé sinon.
  // Jamais de `null` silencieux vers la simulation : l'échec est DIT à l'écran.
  if (settings.brain === "ollama") {
    try {
      const brainResponse = await routeBrain({
        system,
        prompt,
        history: history.map((h) => ({ role: h.role as "user" | "assistant", content: h.content })),
        role,
      });
      console.log(`[Brain] Source: ${brainResponse.source}, Model: ${brainResponse.model}, Role: ${role}, Fallback: ${brainResponse.fallbackUsed}`);
      return brainResponse.text;
    } catch (e) {
      console.error(`[Brain] Ollama failed: ${e instanceof Error ? e.message : String(e)}`);
      return "BRAIN_UNREACHABLE";
    }
  }
  if (settings.brain === "api" && (settings.apiKey || settings.useServerKey)) {
    try {
      return await callReal(
        {
          provider: settings.apiProvider,
          model: settings.apiModel || undefined,
        },
        system,
        prompt,
        history,
      );
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("Session expirée")) return AUTH_LOST;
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

const DEFAULT_PROJECT_NAME = "Workspace KelyOS";
const DEFAULT_PROJECT_DESCRIPTION = "Projet par défaut du copilote KelyOS";

// Cache du projet Neon par défaut (créé à la demande, tolérant au refus).
// Feature 014 : la clé de cache est le TENANT de la session courante. Un cache global
// réutiliserait l'identifiant d'un espace après un changement de session — exactement
// la fuite que le socle gouverné ferme côté serveur.
let defaultProjectCache: { tenant: string; id: string } | undefined;
// Phase 4F : garde une seule relecture gouvernée par montage (non persistée).
let governedHydrated = false;

/**
 * Identifiant du projet par défaut du tenant courant, ou `null` si le runtime refuse.
 *
 * Le slug n'est plus envoyé : il est dérivé du nom côté serveur. Et surtout, on ne
 * fabrique jamais d'identifiant quand le serveur refuse (401/403/503) : la mission est
 * alors persistée sans projet plutôt qu'avec un identifiant qui n'existe pas.
 */
async function ensureDefaultProject(): Promise<string | null> {
  const tenant = useSession.getState().state?.tenant?.slug ?? "";
  if (defaultProjectCache && defaultProjectCache.tenant === tenant) return defaultProjectCache.id;
  try {
    const projects = await listWorkspaceProjects();
    const id =
      projects.length > 0
        ? projects[0].id
        : (
            await ensureWorkspaceProject({
              name: DEFAULT_PROJECT_NAME,
              description: DEFAULT_PROJECT_DESCRIPTION,
            })
          ).project.id;
    defaultProjectCache = { tenant, id };
    return id;
  } catch (err) {
    console.warn("Projet par défaut indisponible :", err instanceof Error ? err.message : String(err));
    return null;
  }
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
  /**
   * Feature 024 (P059) — exécute une commande vocale/écrite par la grammaire fermée.
   * Crée une mission (persistée puis RELUE), ouvre une application, ou refuse avec un motif.
   * N'exécute JAMAIS une mission : c'est un geste humain explicite.
   */
  runVoiceCommand: (text: string) => Promise<VoiceOutcome>;
  runMission: (prompt: string) => Promise<string>;
  runGovernedMission: (prompt: string) => Promise<void>;
  /**
   * Feature 045 (C-124) — `opts.withApprovalStep` ajoute un pas `file.write` (risque `high`)
   * dans l'atelier démo : la garde par pas doit alors marquer une pause humaine. Sans l'option,
   * le plan read-only PROVEN (LOT 19/20) est soumis OCTETS POUR OCTETS (C8 non-régression).
   */
  runGovernedOrchestrated: (
    prompt: string,
    opts?: { withApprovalStep?: boolean },
  ) => Promise<void>;
  /** LOT 22 — exécution JS via la voie gouvernée (`code.execute`), résultat relu honnêtement. */
  runGovernedCode: (code: string) => Promise<GovernedCodeOutcome>;
  /**
   * Feature 020 (P055) T020 — exécution gouvernée **générique** d'un outil du registre,
   * puis relecture de la mission **avec son journal persisté**. `missionId` fourni =
   * relance après décision humaine (contrat #09 : un nouvel appel humain, pas un automatisme).
   */
  runGovernedTool: (input: GovernedToolRunInput) => Promise<GovernedToolRunResult>;
  /**
   * Feature 051 (C-126) T015/T016 — parcours Jarvis : sur `unknown` de la grammaire,
   * propose via `POST /api/voice/propose` (proposition validée zod, jamais un acte),
   * puis exécute via `runGovernedTool` existant + décision `decideGovernedApproval`.
   * Le « oui » vocal n'est accepté que sur demande `pending` affichée ; ambigu = non.
   */
  runJarvisProposal: (text: string) => Promise<JarvisProposalOutcome>;
  /** Liste les demandes d'approbation persistées d'une mission gouvernée (`mission:read`). */
  /** Liste les demandes d'approbation persistées d'une mission gouvernée (`mission:read`). */
  listGovernedApprovals: (missionId: string) => Promise<GovernedApprovalListOutcome>;
  /** Enregistre une décision HUMAINE (approve|deny). Ne relance JAMAIS rien lui-même. */
  decideGovernedApproval: (
    missionId: string,
    approvalId: string,
    decision: "approve" | "deny",
  ) => Promise<GovernedApprovalDecisionOutcome>;
  cancelGovernedOrchestrated: (remoteId: string) => Promise<GovernedCancelOutcome>;
  /**
   * Feature 045 T016 — les trois gestes humains PAR PAS du panneau C9. Chaque action
   * retourne l'issue RÉELLE (succès ou refus typé du runtime) sans réinterprétation ;
   * aucune ne relance quoi que ce soit sans clic distinct (principe II).
   */
  listGovernedOrchestratedApprovals: (remoteId: string) => Promise<OrchestratedApprovalListOutcome>;
  decideGovernedOrchestratedApproval: (
    remoteId: string,
    approvalId: string,
    decision: "approve" | "deny",
  ) => Promise<OrchestratedApprovalDecisionOutcome>;
  resumeGovernedOrchestrated: (remoteId: string) => Promise<OrchestratedResumeOutcome>;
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

        // Les routes gouvernées refusent (401/403) sans session : un refus doit être
        // DIT et non converti en « base vide ». On garde donc l'état local tel quel.
        let remoteMissions: Awaited<ReturnType<typeof listRemoteMissions>>;
        let remoteArtifacts: Awaited<ReturnType<typeof listRemoteArtifacts>>;
        try {
          [remoteMissions, remoteArtifacts] = await Promise.all([
            listRemoteMissions(),
            listRemoteArtifacts(),
          ]);
        } catch (err) {
          console.warn(
            "Hydratation Neon ignorée :",
            err instanceof Error ? err.message : String(err),
          );
          return;
        }

        const state = get();
        const seenM = new Set(state.missions.map((m) => m.remoteId ?? m.id));
        const addMissions = remoteMissions.map(fromRemoteMission).filter((m) => !seenM.has(m.id));

        const seenF = new Set(state.files.map((f) => f.remoteId ?? f.id));
        const addFiles = remoteArtifacts.map(fromRemoteArtifact).filter((f) => !seenF.has(f.id));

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
        const finishKelyos = (missionId?: string, engine?: Mission["engine"]) =>
          set((s) => ({
            chat: s.chat.map((m) =>
              m.id === kelyosMsg.id
                ? { ...m, streaming: false, missionId, engine }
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
        // T013 — un 401 est DIT à l'écran, jamais avalé dans un repli simulé muet.
        if (llm === AUTH_LOST) {
          await typeStream(
            "🔒 Session expirée — reconnecte-toi pour que le cerveau réel réponde. (Repli simulé désactivé sur ce tour.)",
            patchKelyos,
          );
          finishKelyos(undefined, "sim");
          set({ busy: false });
          return;
        }
        const reply = llm ?? smallTalk(trimmed, ctx);
        // Feature 024 (D8) — le moteur est étiqueté À LA SOURCE, là où l'on sait encore
        // qui a répondu. `think` rend `null` quand le cerveau réel a échoué ou n'est pas
        // configuré : le repli simulé est alors DIT, jamais déguisé en réponse réelle.
        const engine: Mission["engine"] =
          llm === null
            ? "sim"
            : os.settings.brain === "local"
              ? "local"
              : "real";
        await typeStream(reply, patchKelyos);
        finishKelyos(undefined, engine);
        set({ busy: false });
        // FR-020 — une réponse simulée est prononcée AVEC sa nature, jamais sans.
        if (spoken && os.settings.voiceEnabled) speak(withEngineLabel(reply, engine));
      },

      // Feature 024 (P059) — la voix PILOTE par une grammaire fermée et des contrats déjà
      // prouvés. Ce que fait cette action, et ce qu'elle ne fait pas :
      //   - `mission.create` → `createGovernedMission` (mission:write) PUIS `readGovernedMission`
      //     (mission:read) : aucun `created` sans relecture réussie du noyau ;
      //   - `app.open` → `openApp(appId)`, état client, aucune écriture ;
      //   - `mission.execute` et `unknown` → refus motivé, zéro appel réseau ;
      //   - refus serveur (401, 403 démo, 403 portée) → rendu MOT POUR MOT, code compris.
      // Aucune route, portée, table ni champ de contrat n'est ajouté par cette action.
      runVoiceCommand: async (text) => {
        const command = parseVoiceCommand(text);

        if (command.kind === "mail.read" || command.kind === "mail.reply" || command.kind === "mail triage" || command.kind === "mail.agenda") {
          const action = command.kind === "mail.read" ? "read" : command.kind === "mail.reply" ? "reply" : command.kind === "mail triage" ? "triage" : "agenda";
          const target = command.appId ?? "mail";
          useMail.getState().request(action, command.request);
          // Voix omniprésente : l'app passe au premier plan, l'orbe ne bouge pas.
          useOS.getState().openApp(target);
          return {
            status: "opened", command, appId: target, message:
              action === "read" ? "Messagerie au premier plan. La lecture sera proposée après chargement de la boîte."
              : action === "reply" ? "Messagerie au premier plan pour répondre au message sélectionné. Aucun envoi sans validation à l’écran."
              : action === "triage" ? "Messagerie au premier plan en mode tri. Dites le geste, je le prépare sans l'exécuter seul."
              : command.request ? `Agenda au premier plan avec votre demande : « ${command.request} ». Précisez le titre, la date et l'heure, je prépare et vous validez.`
              : "Agenda au premier plan. Dites « crée un rendez-vous demain 10h avec Marie » pour préparer, je validerai avec vous.",
          };
        }

        if (command.kind === "help") {
          return { status: "help", command, message: VOICE_HELP };
        }

        if (command.kind === "mission.execute" || command.kind === "unknown") {
          // Refus LOCAL : la commande n'a jamais atteint le réseau (D1/D3).
          return {
            status: "refused",
            command,
            message: command.reason ?? VOICE_HELP,
            code: command.kind,
          };
        }

        if (command.kind === "app.open") {
          const appId = command.appId;
          if (!appId) {
            return {
              status: "refused",
              command,
              message: command.reason ?? VOICE_HELP,
              code: "app-unknown",
            };
          }
          // Voix omniprésente : l'orbe reste là où il est, aucune fenêtre ne s'ouvre ni
          // ne se ferme. L'application cible se contente de passer au premier plan.
          const os = useOS.getState();
          os.openApp(appId);
          // Si la commande porte un filtre (ex. uuid dicté après « ouvre la production »),
          // il est transmis à l'app via le store mail — l'app décide, jamais la voix.
          if (command.request) useMail.getState().request("triage", command.request);
          return {
            status: "opened",
            command,
            appId,
            message: `${command.label} — au premier plan, l'orbe reste ouvert.`,
          };
        }

        const request = command.request ?? "";
        const key = voiceIdempotencyKey(command);
        try {
          const { mission } = await createGovernedMission(request, key);
          try {
            const { mission: reread } = await readGovernedMission(mission.id);
            const state = governedStateLabel(reread.state);
            return {
              status: "created",
              command,
              missionId: reread.id,
              missionState: reread.state,
              message: `Mission créée et persistée (${state}) : ${request}`,
            };
          } catch (err) {
            // La mission EXISTE (le serveur a répondu), mais nous ne pouvons pas la relire :
            // c'est un échec de PREUVE, pas un succès. On nomme l'identifiant réel.
            const ge = err instanceof GovernedError ? err : null;
            return {
              status: "error",
              command,
              missionId: mission.id,
              code: ge?.code ?? "reread-failed",
              message: `La mission ${mission.id} a été créée mais n'a pas pu être relue : ${ge?.message ?? "le noyau n'a pas répondu."}`,
            };
          }
        } catch (err) {
          // Refus AUTHENTIQUE du serveur : rendu tel quel, jamais maquillé (§7.2).
          const ge =
            err instanceof GovernedError
              ? err
              : new GovernedError("internal", "Le noyau gouverné n'a pas pu traiter la commande.", 0);
          return {
            status: "error",
            command,
            code: ge.code,
            message: ge.message,
          };
        }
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
        const { title, subtasks } = await planMissionAsync(prompt);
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
          // Déterminer le rôle selon l'agent
          const brainRole: "converse" | "tools" | "code" =
            task.agentId === "forge" ? "code" :
            task.agentId === "sage" || task.agentId === "ledger" ? "tools" :
            "converse";
          let full: string;
          if (task.agentId === "sage" && research) {
            const llm = await think(
              os.settings,
              ag.system,
              `Mission: ${prompt}\n\nYou ran a web_search and got these LIVE results:\n\n${research}\n\nDeliver your subtask "${task.title}": synthesize the key findings in tight bullets and cite the sources.${dw}`,
              [],
              brainRole,
            );
            full = llm === null || llm === AUTH_LOST ? research : llm;
          } else {
            const llm = await think(
              os.settings,
              ag.system,
              `Mission: ${prompt}\n\nYour subtask: ${task.title}\nRespond as ${ag.name} (${ag.role}).${dw}`,
              [],
              brainRole,
            );
            full = llm === null || llm === AUTH_LOST ? simulateOutput(task.agentId, prompt) : llm;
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
            const remoteMission = await createRemoteMission({
              projectId: projectId ?? undefined,
              title,
              goal: prompt,
              status: "completed",
              plan: { subtasks: resolvedSubtasks.map(toRemoteSubtask) },
            });
            const missionId = remoteMission.id;
            set((s) => ({
              missions: s.missions.map((m) =>
                m.id === mid ? { ...m, remoteId: missionId } : m,
              ),
            }));
            const saved = await saveRemoteArtifact({
              projectId: projectId ?? undefined,
              missionId,
              title: `${title} (Rapport)`,
              type: "doc",
              content: artifactContent,
              filePath: `${slug || "mission"}.md`,
              metadata: { authorAgent: "atlas" },
            });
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
          // 1) session exploitable : la RÉELLE d'abord, la démo seulement si le serveur
          //    la déclare disponible (identités et portées décidées côté serveur)
          await ensureExecutionSession({
            action: "exécuter une mission gouvernée",
            scopes: [SCOPE.missionRead, SCOPE.missionWrite, SCOPE.toolExecute],
          });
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
            ge.code === "unauthorized" || ge.code === "session_required"
              ? "Aucune session exploitable : ouvrez une session dans la barre de menus."
              : ge.code === "insufficient_scope"
                ? "Portées insuffisantes sur ce compte — l'élargissement se décide à l'administration, pas à l'écran."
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
          await ensureExecutionSession({
            action: "exécuter du code gouverné",
            scopes: [SCOPE.missionRead, SCOPE.missionWrite, SCOPE.toolExecute],
          });
          const { mission: created } = await createGovernedMission(
            `Exécution JS gouvernée · ${src.slice(0, 48)}`,
            nanoid(12),
            // `code.execute` est une capacité FR-007 : elle s'ancre EXPLICITEMENT à l'atelier
            // de démo (jamais `process.cwd()` du dépôt). Atelier indisponible → `null`, la route
            // refusera `project_root_missing` — refus honnête remonté, jamais d'écriture dépôt.
            await resolveDemoAtelierProjectId(),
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

      // Feature 020 (P055) T020 — voie GOUVERNÉE GÉNÉRIQUE du shell développeur : le même
      // contrat kernel PROUVÉ (#09/#13), session démo → mission persistée → `/execute` →
      // RELECTURE de la mission avec son journal. N'introduit AUCUN endpoint, ne contourne
      // ni le kernel ni SocGuard ni le Tool Registry, et n'affirme JAMAIS un succès sans
      // verdict relu du persisté. Une écriture à risque rend la DEMANDE d'approbation à la
      // place d'un résultat (zéro octet écrit, décision humaine attendue).
      runGovernedTool: async (input) => {
        const label = (input.label ?? "").trim() || input.tool;
        // Garde anti double-soumission CONSERVÉE (identique à `runGovernedCode`).
        if (get().activeMissionId != null)
          return {
            missionId: input.missionId ?? null,
            verdict: null,
            journal: [],
            pending: null,
            error: { code: "busy", message: "Une mission est déjà en cours." },
          };

        let missionId: string | null = input.missionId ?? null;
        try {
          if (!missionId) {
            await ensureExecutionSession({
              action: "exécuter un outil enregistré du noyau",
              scopes: [SCOPE.missionRead, SCOPE.missionWrite, SCOPE.toolExecute],
            });
            // Capacité FR-007 → ancre explicite à l'atelier de démo ; lecture dépôt (ex. system.info)
            // → `null` (exemption T006, la route garde `process.cwd()` pour les non-capacités).
            const atelierProjectId = isProjectCapabilityTool(input.tool) ? await resolveDemoAtelierProjectId() : null;
            const { mission: created } = await createGovernedMission(label, nanoid(12), atelierProjectId);
            missionId = created.id;
          }
          // `missionId` fourni = relance HUMAINE après décision : le runtime ne reprend jamais seul.
          const exec = await executeGovernedMission(missionId, input.tool, input.args);
          const { mission: reloaded, events } = await readGovernedMission(missionId, true);
          const verdict = interpretToolResult(reloaded);
          const journal = renderJournal(
            {
              missionId: reloaded.id,
              correlationId: reloaded.correlationId,
              state: reloaded.state,
              createdAt: reloaded.createdAt,
              finishedAt: reloaded.finishedAt,
            },
            events ?? [],
          );
          // La demande attendue vient de `/execute` (vue immédiate) ou du journal persisté ;
          // dans les deux cas elle est exposée pour la décision — sinon `null`, jamais une invention.
          let pending: ExecutionApprovalView | ApprovalView | null =
            exec.approvalRequired ? (exec.approval ?? null) : null;
          if (!pending && journal.some((l) => l.includes("en attente de ta décision"))) {
            try {
              const rows = await listMissionApprovals(missionId);
              pending = rows.find((a) => a.status === "pending") ?? null;
            } catch {
              pending = null; // le journal dit l'attente ; la liste n'est pas relue — rien n'est fabricable
            }
          }
          return { missionId, verdict, journal, pending, error: null };
        } catch (err) {
          // Échec HONNÊTE : code et message du serveur rendus TELS QUELS (FR-017).
          const ge = err instanceof GovernedError || err instanceof ApprovalError ? err : null;
          return {
            missionId,
            verdict: null,
            journal: [],
            pending: null,
            error: {
              code: ge?.code ?? "internal",
              message: ge?.message ?? "Le noyau gouverné n'a pas pu traiter la commande.",
            },
          };
        }
      },

      // Feature 020 (P055) T022 — surface de lecture des demandes persistées. Un échec de
      // lecture est un refus TYPÉ, jamais une liste vide qui ferait croire à « rien à décider ».
      listGovernedApprovals: async (missionId) => {
        try {
          return { kind: "listed", approvals: await listMissionApprovals(missionId) };
        } catch (err) {
          const ae = err instanceof ApprovalError ? err : null;
          return {
            kind: "rejected",
            code: ae?.code ?? "internal",
            message: ae?.message ?? "Lecture des demandes d'approbation impossible.",
          };
        }
      },

      // Feature 051 (C-126) T016 — parcours Jarvis : sur `unknown`, propose via
      // `POST /api/voice/propose` (jamais un acte) ; l'exécution emprunte
      // `runGovernedTool` + `decideGovernedApproval` existants (#09 réutilisé).
      // Ne réécrit pas `runVoiceCommand` : la grammaire reste prioritaire (R-7).
      // Timeout borne V4 : la proposition ne doit jamais bloquer le refus sec.
      runJarvisProposal: async (text) => {
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 15000);
          let res: Response;
          try {
            res = await fetch("/api/voice/propose", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ text }),
              signal: ctrl.signal,
              credentials: "same-origin",
            });
          } finally {
            clearTimeout(timer);
          }
          const data = (await res.json().catch(() => null)) as {
            kind?: string;
            proposal?: { tool: string; args: Record<string, unknown>; state: string; missingFields: string[]; expiresAt: string };
            question?: { field: string; asked: number; left: number };
            code?: string;
            message?: string;
          } | null;
          if (!res.ok || !data) {
            return { kind: "refused", code: "proposal-invalid", message: "Proposition illisible — aucune action inventée." };
          }
          if (data.kind === "proposal" && data.proposal) {
            return {
              kind: "proposed",
              tool: data.proposal.tool,
              args: data.proposal.args,
              state: data.proposal.state,
              missingFields: data.proposal.missingFields,
              expiresAt: data.proposal.expiresAt,
              question: data.question,
            };
          }
          return { kind: "refused", code: data.code ?? "proposal-invalid", message: (data.message ?? "Aucune action connue.").slice(0, 300) };
        } catch {
          return { kind: "refused", code: "router-unreachable", message: "Routeur local injoignable — aucune action inventée." };
        }
      },

      // Feature 020 (P055) T022 — décision HUMAINE enregistrée (CAS serveur). Ce store ne
      // relance RIEN : la reprise est un nouvel appel `/execute` de l'opérateur.
      decideGovernedApproval: async (missionId, approvalId, decision) => {
        try {
          const res = await decideApproval(missionId, approvalId, decision);
          return { kind: "decided", approval: res.approval, resumed: false };
        } catch (err) {
          const ae = err instanceof ApprovalError ? err : null;
          return {
            kind: "rejected",
            code: ae?.code ?? "internal",
            message: ae?.message ?? "Le runtime a refusé la décision.",
          };
        }
      },

      // Feature 003 (LOT 18) — Pilotage RÉEL d'une mission orchestrée multi-étapes
      // depuis le cockpit, via le noyau gouverné (Operator Core). Additif : n'affecte
      // pas `runMission` (repli simulé licite, ADR-0001). Ne fabrique JAMAIS un succès :
      // l'affichage provient de la relecture du kernel (état de mission + journal d'étapes).
      runGovernedOrchestrated: async (prompt, opts) => {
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
          await ensureExecutionSession({
            action: "lancer une mission orchestrée",
            scopes: [SCOPE.missionRead, SCOPE.missionWrite, SCOPE.toolExecute],
          });
          // Feature 045 — ancre d'atelier TOUJOURS résolue AVANT soumission (pointeur
          // serveur `demo-atelier`, Jamais une racine devinée) : depuis C-118, le chemin
          // orchestré confine CHAQUE mission à un projet — une soumission sans ancre est
          // refusée `project_root_missing` (les E2E LOT 19/20 jouaient là-dessus avant
          // le semis T019). Atelier indisponible → `projectId` absent, et la route refuse
          // nommément — jamais d'écriture dépôt. C8 : la SEMANTIQUE d'approbation reste
          // portée par `withApprovalStep` seul (aucune demande créée sans pas `high`).
          const withApproval = opts?.withApprovalStep === true;
          const atelierProjectId = await resolveDemoAtelierProjectId();
          // Voie gouvernée pilotée depuis le cockpit — plan déterministe read-only
          // PROVEN (LOT 19/20). Intentionnellement inchangé (principe VI : ne pas
          // régresser un lot prouvé ni rendre non-déterministe cette voie). La
          // production de plan par le cerveau local (#3, Feature 006) est SERVIE par
          // la route gouvernée /api/planner/mission et PROUVÉE en vif par e2e dédiée ;
          // son branchement sur une commande UI explicite est un suivi additif.
          const input: CreateOrchestratedInput = {
            goal: t,
            steps: withApproval
              ? [
                  { id: "s1", tool: "system.info", args: {} },
                  {
                    id: "s2",
                    tool: "file.write",
                    args: {
                      subpath: `approbation-045-${nanoid(6)}.md`,
                      content:
                        "Feature 045 — effet RÉEL écrit uniquement après approbation humaine explicite du pas.\n",
                      createOnly: true,
                    },
                    dependsOn: ["s1"],
                  },
                ]
              : [
                  { id: "s1", tool: "system.info", args: {} },
                  { id: "s2", tool: "system.info", args: {}, dependsOn: ["s1"] },
                ],
            limits: { maxSteps: 8, stepTimeoutMs: 15000, missionTimeoutMs: 40000 },
            idempotencyKey: nanoid(12),
            ...(atelierProjectId ? { projectId: atelierProjectId } : {}),
          };
          const { mission: submitted } = await submitOrchestratedMission(input);
          patchMission({ remoteId: submitted.id });
          patchTask({
            output: `Mission créée (id ${submitted.id}) · état ${submitted.state}. Polling borné…`,
          });

          // Attente bornée de l'état terminal OU de la pause humaine (Feature 045 : la
          // garde par pas gèle la mission jusqu'à décision — le polling s'y arrête pour
          // rendre l'attente honnête plutôt qu'un faux « en cours » jusqu'au deadline).
          let current: OrchestratedMissionDTO = submitted;
          const deadline = Date.now() + 45000;
          while (
            !isTerminalMission(current.state) &&
            !isAwaitingApproval(current.state) &&
            Date.now() < deadline
          ) {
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
          const paused = isAwaitingApproval(current.state);
          patchMission({ status, result: text, remoteId: current.id, awaitingApproval: paused });
          patchTask({ status: status === "done" ? "done" : status === "failed" ? "failed" : "running", output: text });
          useOS.getState().notify(
            paused
              ? {
                  title: "Mission orchestrée : en attente de ta décision humaine",
                  body: t.slice(0, 60),
                  icon: "Clock",
                  color: "#22d3ee",
                }
              : {
                  title:
                    current.state === "succeeded"
                      ? "Mission orchestrée terminée"
                      : `Mission orchestrée : ${current.state}`,
                  body: t.slice(0, 60),
                  icon: current.state === "succeeded" ? "Sparkles" : "X",
                  color: current.state === "succeeded" ? "#34d399" : "#fb7185",
                },
          );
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

      // Feature 045 (C-124) T016 — les trois gestes humains PAR PAS, via le client
      // fail-fermé T014. Aucun ne fabrique de succès : les refus du runtime (409
      // `already_decided`/`expired`/`conflict`, 404 anti-énum, réseau) sont retournés avec
      // leur code et leur message TELS QUELS. Principe II : `approve` ne relance RIEN —
      // la reprise est un clic `/resume` distinct.
      listGovernedOrchestratedApprovals: async (remoteId) => {
        if (!remoteId) {
          return {
            kind: "rejected",
            code: "no_remote_id",
            message: "Aucun identifiant kernel pour cette mission — demandes illisibles.",
          };
        }
        try {
          const approvals = await listOrchestratedMissionApprovals(remoteId);
          return { kind: "listed", approvals };
        } catch (err) {
          const oe =
            err instanceof OrchestratedApprovalError
              ? err
              : new OrchestratedApprovalError("internal", "Erreur inattendue du client gouverné.", 0);
          return { kind: "rejected", code: oe.code, message: oe.message };
        }
      },

      decideGovernedOrchestratedApproval: async (remoteId, approvalId, decision) => {
        try {
          const res = await decideOrchestratedApproval(remoteId, approvalId, decision);
          // `deny` : le kernel a transitionné la mission en `failed` {code:"denied"} —
          // on RELIT mission + journal pour rendre l'issue réelle (jamais le seul écho
          // de la décision). `approve` : la mission reste en attente — aucune relecture
          // de statut nécessaire, `resumed:false` est le contrat de la route.
          if (decision === "deny") {
            try {
              // Relecture bornée : la route a transitionné `awaiting_approval → failed` AVANT
              // réponse, mais le pilote HTTP Neon ne garantit pas read-your-writes — une lecture
              // unique peut encore rendre l'attente. Sonder jusqu'au terminal (ou plafond), puis
              // rendre le DERNIER état RELU tel quel, jamais réinterprété (patron du polling).
              let reloaded = (await getOrchestratedMission(remoteId)).mission;
              const denyDeadline = Date.now() + 15000;
              while (!isTerminalMission(reloaded.state) && Date.now() < denyDeadline) {
                await sleep(800);
                try {
                  reloaded = (await getOrchestratedMission(remoteId)).mission;
                } catch {
                  break;
                }
              }
              let journal: StepJournalResult | null = null;
              try {
                journal = await getMissionStepJournal(remoteId);
              } catch {
                journal = null;
              }
              const text = renderOrchestratedReport(reloaded, journal);
              const status = orchestratedMissionStatus(reloaded.state);
              // La carte visible du cockpit rend le SOUS-TÂCHE orchestrée (output du flux
              // de lancement) ; mission.result n'est affiché qu'au bloc « complete ». Le
              // patch de relecture met donc les DEUX à jour, avec l'état RELU tel quel.
              const subStatus = status === "done" ? "done" : status === "failed" ? "failed" : "running";
              set((s) => ({
                missions: s.missions.map((m) =>
                  m.orchestrated && m.remoteId === remoteId
                    ? {
                        ...m,
                        status,
                        result: text,
                        awaitingApproval: false,
                        subtasks: m.subtasks.map((task) => ({ ...task, status: subStatus, output: text })),
                      }
                    : m,
                ),
              }));
            } catch {
              // Relecture best-effort : l'issue de la décision reste rendue telle quelle.
            }
          }
          return { kind: "decided", approval: res.approval, resumed: false };
        } catch (err) {
          const oe =
            err instanceof OrchestratedApprovalError
              ? err
              : new OrchestratedApprovalError("internal", "Erreur inattendue du client gouverné.", 0);
          return { kind: "rejected", code: oe.code, message: oe.message };
        }
      },

      resumeGovernedOrchestrated: async (remoteId) => {
        if (!remoteId) {
          return {
            kind: "rejected",
            code: "no_remote_id",
            message: "Aucun identifiant kernel pour cette mission — reprise impossible.",
          };
        }
        try {
          const res = await resumeOrchestratedMissionViaHttp(remoteId);
          // La route mène l'exécution jusqu'au terminal OU la re-pause (pauses
          // séquentielles C3) ; polling borné de relecture, aucune invention si le
          // plafond est atteint — le dernier état RELU est rendu tel quel.
          let current: OrchestratedMissionDTO | null = null;
          try {
            const { mission: m } = await getOrchestratedMission(res.missionId);
            current = m;
          } catch {
            current = null;
          }
          const deadline = Date.now() + 45000;
          while (
            current &&
            !isTerminalMission(current.state) &&
            !isAwaitingApproval(current.state) &&
            Date.now() < deadline
          ) {
            await sleep(800);
            try {
              const { mission: m } = await getOrchestratedMission(res.missionId);
              current = m;
            } catch {
              break;
            }
          }
          let journal: StepJournalResult | null = null;
          if (current) {
            try {
              journal = await getMissionStepJournal(res.missionId);
            } catch {
              journal = null;
            }
          }
          const paused = current ? isAwaitingApproval(current.state) : false;
          const text = current
            ? renderOrchestratedReport(current, journal)
            : `Reprise transmise au kernel — état ${res.state}, relecture indisponible. Rien n'est réinterprété.`;
          const status = current ? orchestratedMissionStatus(current.state) : "running";
          // La carte visible rend le sous-tâche : patch mission + sous-tâche avec l'état
          // RELU, comme au lancement (jamais un journal de pause persistant après reprise).
          const subStatus = status === "done" ? "done" : status === "failed" ? "failed" : "running";
          set((s) => ({
            missions: s.missions.map((m) =>
              m.orchestrated && m.remoteId === res.missionId
                ? {
                    ...m,
                    status,
                    result: text,
                    awaitingApproval: paused,
                    subtasks: m.subtasks.map((task) => ({ ...task, status: subStatus, output: text })),
                  }
                : m,
            ),
          }));
          return { kind: "resumed", missionId: res.missionId, state: current?.state ?? res.state };
        } catch (err) {
          const oe =
            err instanceof OrchestratedApprovalError
              ? err
              : new OrchestratedApprovalError("internal", "Erreur inattendue du client gouverné.", 0);
          return { kind: "rejected", code: oe.code, message: oe.message };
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
          await ensureExecutionSession({
            action: "reprendre une mission",
            scopes: [SCOPE.missionRead, SCOPE.missionWrite, SCOPE.toolExecute],
          });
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
          while (
            !isTerminalMission(current.state) &&
            !isAwaitingApproval(current.state) &&
            Date.now() < deadline
          ) {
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
          patchChild({ status, result: text, awaitingApproval: isAwaitingApproval(current.state) });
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
