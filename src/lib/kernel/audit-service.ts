/**
 * KelyOS kernel — Feature 009 (#24) : branchement I/O de la reconstruction d'audit.
 *
 * Finement mince : résout la mission (isolation tenant via `getMission` → `not_found`
 * pour autrui), relit le journal (`getMissionHistory`) et les approbations #09
 * (null-safe), puis délègue au module PUR `reconstructAudit`. Aucune mutation.
 * Ni LLM ni logique de vérification ici (ils vivent dans `audit.ts`).
 */
import { getMission, getMissionHistory } from "./operator";
import { reconstructAudit, type AuditTrail } from "./audit";
import type { MissionStore } from "./missionstore";
import type { ApprovalStore } from "./approvalstore";
import type { AuthContext } from "./types";

/**
 * Construit la trace d'audit vérifiée d'une mission, en lecture seule et
 * strictement tenant-isolée (`getMission` lève `not_found` pour une mission
 * d'un autre tenant avant toute lecture d'événements/approbations).
 *
 * `approvals` peut être `null` (base d'approbations absente) : la trace reste
 * valable sur le seul cycle de vie, la section #09 est simplement vide (additif).
 */
export async function buildAuditTrail(
  store: MissionStore | null,
  approvals: ApprovalStore | null,
  auth: AuthContext,
  missionId: string,
  limit = 50,
): Promise<AuditTrail> {
  const mission = await getMission(store, auth, missionId);
  const events = await getMissionHistory(store, auth, missionId, limit);
  const rows = approvals ? await approvals.listForMission(auth.tenant.id, missionId) : [];
  return reconstructAudit({ mission, events, approvals: rows });
}
