/**
 * KelyOS kernel — Feature 009 (moteur #24) : reconstruction d'audit vérifiable.
 *
 * Ce module est PUR et DÉTERMINISTE : aucun LLM/provider (ADR-0001), aucune I/O
 * base/réseau (seul `node:crypto` pour l'empreinte). Il transforme le journal
 * append-only `kernel_mission_events` (déjà alimenté et PROUVÉ par l'Operator
 * Core) en une **preuve lisible et VÉRIFIÉE** :
 *  - chaîne **ordonnée** chronologiquement (`at` asc, puis `id` asc) ;
 *  - **continuité d'état** confrontée à la machine canonique `canTransition` ;
 *  - **corrélation** exigée sur chaque ligne ;
 *  - **verdict honnête** (`consistent` n'est vrai que si TOUT est cohérent —
 *    une incohérence est SIGNALÉE en `issue` typée, jamais masquée, jamais levée
 *    en exception) ;
 *  - **ancre d'intégrité** (SHA-256 canonique bornée de la chaîne) ;
 *  - enrichissement **additif** par les décisions d'approbation #09 et le
 *    **terminal résumé assaini**.
 *
 * #24 LIT le journal, ne l'écrit JAMAIS. Aucune mutation ici.
 */
import { createHash } from "node:crypto";
import { canTransition, type MissionEvent, type MissionRecord, type MissionState } from "./mission";
import type { ApprovalRecord } from "./approvalstore";
import type { RiskTier } from "./approval";

export type AuditIssueCode =
  | "gap"
  | "illegal_transition"
  | "state_divergence"
  | "missing_correlation"
  | "empty_journal";

export interface AuditEntry {
  seq: number;
  at: string;
  type: MissionEvent["type"];
  fromState: MissionState | null;
  toState: MissionState;
  correlationId: string;
  origin: "lifecycle";
}

export interface AuditIssue {
  code: AuditIssueCode;
  seq?: number;
  detail: string;
}

/** Vue assainie d'une décision #09 : ni empreinte d'arguments, ni identifiants internes. */
export interface AuditApprovalView {
  tool: string;
  risk: RiskTier;
  status: ApprovalRecord["status"];
  requestedAt: string;
  decidedAt: string | null;
}

/** Terminal résumé assaini (le `result` d'outil n'est JAMAIS recopié). */
export interface AuditTerminal {
  state: MissionState;
  code?: string;
  message?: string;
}

export interface AuditTrail {
  missionId: string;
  correlationId: string;
  entries: AuditEntry[];
  approvals: AuditApprovalView[];
  terminal: AuditTerminal;
  verdict: { consistent: boolean; issues: AuditIssue[] };
  attestationHash: string;
}

export interface ReconstructInput {
  mission: MissionRecord;
  events: MissionEvent[];
  approvals?: ApprovalRecord[];
}

/** Borne de longueur d'une chaîne dans la forme canonique (anti-explosion, déterministe). */
const MAX_FIELD = 200;
function clip(s: string): string {
  return s.length > MAX_FIELD ? `${s.slice(0, MAX_FIELD)}…` : s;
}

/** Tri chronologique déterministe : `at` croissant, puis `id` (résout les égalités d'horodatage). */
function chronological(events: MissionEvent[]): MissionEvent[] {
  return events
    .slice()
    .sort((a, b) => {
      const ta = Date.parse(a.at);
      const tb = Date.parse(b.at);
      if (ta !== tb) return ta - tb;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
}

/**
 * Empreinte d'attestation = SHA-256 hex de la forme canonique TRIÉE et BORNÉE de
 * la chaîne (liste de tuples `[seq, at, type, fromState, toState, correlationId]`).
 * Déterministe : le même ensemble de lignes (déjà trié en entrée) → même empreinte,
 * quel que soit l'ordre renvoyé par la base. Une altération/ajout → empreinte différente.
 * C'est une **empreinte de continuité**, pas une signature à clé (hors V1).
 */
export function attestationHash(entries: AuditEntry[]): string {
  const canonical = JSON.stringify(
    entries.map((e) => [
      e.seq,
      clip(e.at),
      clip(e.type),
      clip(e.fromState ?? ""),
      clip(e.toState),
      clip(e.correlationId),
    ]),
  );
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function sanitizeApproval(a: ApprovalRecord): AuditApprovalView {
  return {
    tool: a.tool,
    risk: a.risk,
    status: a.status,
    requestedAt: a.requestedAt,
    decidedAt: a.decidedAt,
  };
}

function sanitizeTerminal(mission: MissionRecord): AuditTerminal {
  const t: AuditTerminal = { state: mission.state };
  // L'`error` est déjà une structure { code, message } publique (opérateur). On ne
  // copie JAMAIS le `result` d'outil (contenu sensible potentiel).
  if (mission.error) {
    t.code = mission.error.code;
    t.message = mission.error.message;
  }
  return t;
}

/**
 * Reconstruit une trace d'audit ordonnée et VÉRIFIÉE à partir du journal brut.
 * Ne lève jamais sur une incohérence de données : le verdict la signale (`issues`).
 */
export function reconstructAudit(input: ReconstructInput): AuditTrail {
  const { mission } = input;
  const sorted = chronological(input.events);
  const issues: AuditIssue[] = [];

  if (sorted.length === 0) {
    issues.push({ code: "empty_journal", detail: "Journal de mission vide : aucune transition enregistrée." });
  }

  const entries: AuditEntry[] = sorted.map((e, i) => {
    if (!e.correlationId || e.correlationId.trim() === "") {
      issues.push({ code: "missing_correlation", seq: i, detail: `Ligne ${i} sans identifiant de corrélation.` });
    }
    if (i === 0) {
      // Première ligne canonique d'une mission : `created` part de `null` → `queued`.
      if (!(e.fromState === null && e.toState === "queued")) {
        issues.push({ code: "gap", seq: 0, detail: `Ligne initiale inattendue (${e.fromState ?? "null"} → ${e.toState}), attendu null → queued.` });
      }
    } else {
      const prev = sorted[i - 1];
      if (e.fromState !== prev.toState) {
        issues.push({ code: "gap", seq: i, detail: `Rupture de continuité : part de ${e.fromState ?? "null"} alors que la ligne précédente arrive à ${prev.toState}.` });
      }
      if (e.fromState !== null && !canTransition(e.fromState, e.toState)) {
        issues.push({ code: "illegal_transition", seq: i, detail: `Transition interdite par la machine canonique : ${e.fromState} → ${e.toState}.` });
      }
    }
    return {
      seq: i,
      at: e.at,
      type: e.type,
      fromState: e.fromState,
      toState: e.toState,
      correlationId: e.correlationId,
      origin: "lifecycle" as const,
    };
  });

  if (entries.length > 0) {
    const last = entries[entries.length - 1];
    if (last.toState !== mission.state) {
      issues.push({ code: "state_divergence", detail: `Le journal s'arrête à « ${last.toState} » mais l'état courant persisté est « ${mission.state} ».` });
    }
  }

  return {
    missionId: mission.id,
    correlationId: mission.correlationId,
    entries,
    approvals: (input.approvals ?? []).map(sanitizeApproval),
    terminal: sanitizeTerminal(mission),
    // Honnêteté (FR-007) : `consistent` n'est vrai que si AUCUN écart typé.
    verdict: { consistent: issues.length === 0, issues },
    attestationHash: attestationHash(entries),
  };
}
