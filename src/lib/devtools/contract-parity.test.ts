/**
 * Feature 020 (P055) — T018 : parité de vocabulaire client ↔ serveur (FR-006).
 *
 * Le défaut mesuré T005 : le client navigateur tape un contrat **plus étroit** que le
 * serveur (`GovernedState` sans `awaiting_approval`, `GovernedEvent.type` sans les trois
 * événements d'approbation). Conséquence à l'écran : une attente de décision humaine
 * rendue comme un refus. Ce test rougit dans les deux sens — le client ne doit être ni
 * plus étroit (il amputerait la réalité), ni plus large (il promettrait des états que
 * le noyau n'émet pas).
 */
import { describe, expect, it } from "vitest";
import type { ExecutionOutcome } from "@/lib/kernel/execution";
import { MISSION_EVENT_TYPES, MISSION_STATES } from "@/lib/kernel/mission";
import { APPROVAL_DECISIONS, APPROVAL_STATUSES, RISK_TIERS } from "@/lib/kernel/approval";
import { ApprovalDecisionSchema } from "@/lib/kernel/contracts";
import { GOVERNED_EVENT_TYPES, GOVERNED_STATES, type ExecutionApprovalView } from "@/lib/cockpitClient";
import {
  APPROVAL_RISKS as CLIENT_APPROVAL_RISKS,
  APPROVAL_STATUSES as CLIENT_APPROVAL_STATUSES,
  APPROVAL_DECISIONS as CLIENT_APPROVAL_DECISIONS,
} from "@/lib/approvalClient";
import { EVENT_LABELS } from "@/lib/devtools/journal";

/* ───────── parité de FORME vérifiée à la compilation (portée par `tsc --noEmit`) ───────── */

type ServerExecApproval = NonNullable<ExecutionOutcome["approval"]>;
type KeysEqual<A, B> = [keyof A] extends [keyof B] ? ([keyof B] extends [keyof A] ? true : false) : false;

// La vue que le client FRAPPE sur `/execute` a exactement les clés que le serveur envoie :
// ni `missionId`/`decidedAt` inventés, ni champ réel perdu. Un échec ici est une erreur
// de compilation — donc un échec de la porte, pas une promesse non testée.
const _executionApprovalKeys: KeysEqual<ExecutionApprovalView, ServerExecApproval> = true;
void _executionApprovalKeys;

/** Égalité d'ensemble, messages explicites dans les deux sens. */
function sameVocabulary(client: readonly string[], server: readonly string[], label: string): void {
  const missing = server.filter((s) => !client.includes(s));
  const extra = client.filter((s) => !server.includes(s));
  expect(missing, `${label} : le client ne connaît pas ${missing.join(", ")}`).toEqual([]);
  expect(extra, `${label} : le client promet ${extra.join(", ")}, le serveur ne les émet pas`).toEqual([]);
  expect(new Set(client).size, `${label} : doublons dans la liste client`).toBe(client.length);
}

describe("parité de contrat client ↔ serveur (FR-006)", () => {
  it("les états de mission du client sont exactement ceux du noyau", () => {
    sameVocabulary(GOVERNED_STATES, MISSION_STATES, "MissionState");
    expect(GOVERNED_STATES).toContain("awaiting_approval");
  });

  it("les types d'événements du client sont exactement ceux du journal", () => {
    sameVocabulary(GOVERNED_EVENT_TYPES, MISSION_EVENT_TYPES, "MissionEvent.type");
    for (const t of ["approval_required", "approved", "denied"]) {
      expect(GOVERNED_EVENT_TYPES).toContain(t as (typeof GOVERNED_EVENT_TYPES)[number]);
    }
  });

  it("le rendu du journal couvre chaque type émis par le serveur (aucun amputé)", () => {
    for (const t of MISSION_EVENT_TYPES) {
      expect(EVENT_LABELS[t], `EVENT_LABELS sans libellé pour « ${t} »`).toBeTypeOf("string");
    }
    // Réciproque : pas de libellé pour un type que le noyau n'émet pas.
    for (const t of Object.keys(EVENT_LABELS)) {
      expect(MISSION_EVENT_TYPES, `libellé orphelin « ${t} »`).toContain(t as (typeof MISSION_EVENT_TYPES)[number]);
    }
  });

  it("les statuts, risques et décisions d'approbation sont les mêmes des deux côtés", () => {
    sameVocabulary(CLIENT_APPROVAL_STATUSES, APPROVAL_STATUSES, "ApprovalStatus");
    sameVocabulary(CLIENT_APPROVAL_RISKS, RISK_TIERS, "RiskTier");
    sameVocabulary(CLIENT_APPROVAL_DECISIONS, APPROVAL_DECISIONS, "ApprovalDecision");
  });

  it("la décision acceptée par le schéma serveur est exactement celle du client", () => {
    const allowed = (ApprovalDecisionSchema.shape as { decision: { options: readonly string[] } }).decision.options;
    sameVocabulary(CLIENT_APPROVAL_DECISIONS, allowed, "ApprovalDecisionSchema");
    for (const d of CLIENT_APPROVAL_DECISIONS) {
      expect(ApprovalDecisionSchema.safeParse({ decision: d }).success, d).toBe(true);
    }
    expect(ApprovalDecisionSchema.safeParse({ decision: "oui" }).success).toBe(false);
  });

  it("la vue `/execute` est plus étroite que la vue liste — et le client le sait", () => {
    // Nuance MESURÉE, pas un défaut : `sanitizeApproval` (execution.ts) n'expose ni
    // `missionId` ni `decidedAt`; `toView` (route approvals) les expose. Les deux types
    // client sont donc distincts — les confondre ferait mentir l'écran.
    const execKeys = Object.keys({
      id: "", tool: "", risk: "", status: "", requestedAt: "", expiresAt: "",
    } satisfies ExecutionApprovalView);
    expect(execKeys).not.toContain("missionId");
    expect(execKeys).not.toContain("decidedAt");
    // `risk`/`status` arrivent typés `string` du noyau : le client ne doit les rendre
    // qu'après passage par les énumérations fermées (celles d'`approvalClient`).
    expect(CLIENT_APPROVAL_RISKS.includes("high")).toBe(true);
    expect(CLIENT_APPROVAL_STATUSES.includes("pending")).toBe(true);
  });
});
