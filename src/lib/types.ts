/** Core domain types for Kelyos's multi-agent OS. */

export type AgentId =
  | "atlas"
  | "sage"
  | "forge"
  | "quill"
  | "iris"
  | "ledger"
  | "echo";

export interface Agent {
  id: AgentId;
  name: string;
  role: string;
  blurb: string;
  /** lucide-react icon name */
  icon: string;
  color: string;
  specialties: string[];
  /** system prompt used in BYO-key (real LLM) mode */
  system: string;
}

export type SubtaskStatus = "queued" | "running" | "done" | "failed";

export interface Subtask {
  id: string;
  agentId: AgentId;
  title: string;
  status: SubtaskStatus;
  output: string;
  /** ids of subtasks that must finish before this one runs */
  deps: string[];
  startedAt?: number;
  finishedAt?: number;
}

export type MissionStatus = "planning" | "running" | "done" | "failed";

export interface Mission {
  id: string;
  /** id Neon (uuid) une fois la mission persistée côté serveur */
  remoteId?: string;
  title: string;
  prompt: string;
  status: MissionStatus;
  createdAt: number;
  subtasks: Subtask[];
  result: string;
  /** how this mission was executed */
  engine: "sim" | "real" | "local";
  /**
   * Phase 4: this mission ran through the GOVERNED kernel (BFF → Operator Core → real
   * read-only tool → persistence), not the client simulation. `remoteId` carries the
   * authoritative `kernel_missions` id; the UI `id` is the local handle.
   */
  governed?: boolean;
  /**
   * Feature 003 (LOT 19): this governed mission is a MULTI-STEP orchestrated mission
   * submitted to the governed kernel via `/api/cockpit/missions/orchestrated`
   * (Operator Core). Only these missions expose the kernel cancel route in the UI.
   */
  orchestrated?: boolean;
  /**
   * Feature 045 (C-124, D-FK-11) — la mission orchestrée courante est en pause humaine
   * (`awaiting_approval` RELU du kernel par la relecture de polling, jamais deviné ni
   * fabriqué côté UI). Déclenche le panneau additif C9 : demandes, décision, reprise.
   */
  awaitingApproval?: boolean;
  /**
   * Feature 004 (LOT 20): filiation de reprise contrôlée (workflow-persistent).
   * `parentMissionId` = id kernel de la mission reprise ; `conversationId` = fil
   * de conversations persisté côté kernel (colonne 0011). Jamais fabriqué côté UI.
   */
  parentMissionId?: string;
  conversationId?: string;
}

export interface AgentMessage {
  id: string;
  from: AgentId | "system";
  to?: AgentId;
  text: string;
  ts: number;
}

export type ChatRole = "user" | "kelyos";

export interface ChatMessage {
  id: string;
  role: ChatRole;
  text: string;
  ts: number;
  streaming?: boolean;
  /** if this message kicked off a mission, link it */
  missionId?: string;
  /**
   * Feature 024 (P059) — quel moteur a RÉELLEMENT produit ce texte, décidé **à la source**
   * (`null` renvoyé par `think` ⇒ `"sim"`). Absent = texte d'auteur (accusé de réception,
   * consigne), qu'aucun moteur n'a généré : l'absence est une information, pas un trou.
   */
  engine?: Mission["engine"];
}

export interface FileDoc {
  id: string;
  /** id Neon (uuid) une fois l'artefact persisté côté serveur */
  remoteId?: string;
  name: string;
  kind: "md" | "code" | "data" | "note" | "image";
  /** for image kind, this is the image URL */
  content: string;
  createdBy: AgentId | "you";
  missionId?: string;
  /** id Neon du projet rattaché, le cas échéant */
  projectId?: string;
  ts: number;
}
