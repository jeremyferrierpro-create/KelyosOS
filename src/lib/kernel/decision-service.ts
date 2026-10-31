/**
 * KelyOS kernel — Feature 010 (#02) : couche FIDÈLE de résolution des signaux de décision.
 *
 * Ce module est la seule partie qui touche aux primitives d'admission. Il ne réinvente
 * AUCUNE règle et n'exécute AUCUN outil : il réappelle les MÊMES primitives que
 * `executeMission` pour assembler des `DecisionSignals`, puis délègue la mise en forme au
 * module PUR `decision.ts`. Ainsi l'explication ne peut pas diverger de la garde réelle :
 *  - existence outil          → `registry.get` (miroir étape 1 de `execution.ts`) ;
 *  - résolution moteur/scope  → `findEnginesForTool` + `resolveForExecution` (le cœur même
 *    de `validateToolExecution`, appelé par `execution.ts` à l'étape 1b) — on capture le code
 *    machine précis (`SCOPE_DENIED`/`ENGINE_BLOCKED`/`ENGINE_DEPRECATED`) sans réécrire la logique ;
 *  - scope de dispatch        → `TOOL_EXECUTE_SCOPE` + `tool.permissions` (miroir `requireScope`, étape 2) ;
 *  - palier de risque         → `gateForTool` (#09) ;
 *  - état d'approbation       → `ApprovalStore` #09 (`findValidApproved` puis `listForMission`),
 *    empreinte via `argsHash` sur les args VALIDÉS (miroir exact du hash calculé par `execution.ts`).
 *
 * Lecture seule stricte : aucune mutation, aucune écriture de journal/approbation, aucun LLM
 * (ADR-0001). Isolation tenant héritée des primitives (`WHERE tenant_id`).
 */
import { randomUUID } from "node:crypto";
import { findEnginesForTool } from "./catalogue-bridge";
import { resolveForExecution, EngineResolutionError } from "../catalogue/execution";
import type { EngineEntry } from "../catalogue/types";
import { argsHash, gateForTool } from "./approval";
import { TOOL_EXECUTE_SCOPE, type ToolRegistry } from "./tools";
import type { ApprovalStore } from "./approvalstore";
import type { AuthContext } from "./types";
import {
  explainDecision,
  type AdmissionCode,
  type ApprovalState,
  type DecisionTrace,
} from "./decision";

export interface ExplainParams {
  registry: ToolRegistry;
  auth: AuthContext;
  /** Identifiant de l'outil à expliquer. */
  tool: string;
  correlationId?: string;
  missionId?: string;
  /** Arguments de l'invocation (jamais rendus ni loggés ; servant uniquement à l'empreinte). */
  args?: unknown;
  /** Magasin #09 (null → état d'approbation indisponible → fail-closed neutre). */
  approvals?: ApprovalStore | null;
  /** Horloge serveur (déterminisme des tests) ; défaut `new Date()`. */
  now?: Date;
}

/** Hache les arguments de façon sûre : une empreinte non calculable échoue fail-closed (`null`). */
function safeArgsHash(toolId: string, args: unknown): string | null {
  try {
    return argsHash(toolId, args);
  } catch {
    // Arguments cycliques/trop volumineux/sérialisables → aucune approbation ne peut être prouvée.
    return null;
  }
}

/**
 * Reproduit l'état d'approbation #09 pour CETTE invocation, en lecture tenant-isolée.
 * Retourne `n/a` quand la preuve est impossible (magasin/mission/args absents) — la trace
 * reste honnête (« explication à blanc ») sans jamais inventer une approbation.
 */
async function resolveApprovalState(a: {
  store: ApprovalStore | null;
  auth: AuthContext;
  tool: string;
  missionId?: string;
  args?: unknown;
  now: Date;
}): Promise<ApprovalState> {
  const { store, auth, tool, missionId, args, now } = a;
  if (!store || !missionId || args === undefined) return "n/a";

  // Miroir exact d'`execution.ts` : l'empreinte porte sur les args VALIDÉS par le schéma.
  // (Le schéma est appliqué en amont par l'exécution ; ici on ne réécrit pas la validation,
  //  on se contente de hacher les args tels que fournis — mêmes args → même empreinte.)
  const hash = safeArgsHash(tool, args);
  if (!hash) return "none";

  const valid = await store.findValidApproved(auth.tenant.id, missionId, tool, hash, now);
  if (valid) return "approved";

  // Pas d'approbation valide : distinguer pending / denied / expired / none via l'historique
  // tenant-isolé de la mission (jamais de lecture inter-tenant).
  const rows = await store.listForMission(auth.tenant.id, missionId);
  const relevant = rows.filter((r) => r.tool === tool && r.argsHash === hash);
  if (relevant.length === 0) return "none";
  // `listForMission` est anti-chronologique : la demande la plus récente fait foi.
  switch (relevant[0].status) {
    case "pending":
      return "pending";
    case "denied":
      return "denied";
    case "expired":
      return "expired";
    case "approved":
      // `approved` mais non valide à `now` → expirée (fail-closed).
      return "expired";
    default:
      return "none";
  }
}

/**
 * Explique la décision d'admission d'un outil pour un principal donné, SANS exécuter.
 * Délègue toute règle aux primitives du noyau ; produit toujours une trace (ne lève jamais
 * sur un signal d'admission — les dénis sont MISES EN FORME, pas relancés).
 */
export async function explainToolDecision(params: ExplainParams): Promise<DecisionTrace> {
  const correlationId = params.correlationId ?? randomUUID();
  const now = params.now ?? new Date();
  const scopes = params.auth.principal.scopes;
  const tool = params.registry.get(params.tool);

  // 1) existence de l'outil (miroir `execution.ts` étape 1 : outil inconnu → non exécutable).
  if (!tool) {
    return explainDecision({
      tool: params.tool,
      correlationId,
      missionId: params.missionId,
      admission: "denied",
      admissionCode: "ENGINE_NOT_FOUND",
      admissionReason: "Outil inconnu du registre : non exécutable.",
      scopesHeld: scopes,
    });
  }

  // 2) résolution moteur via les MÊMES primitives que `validateToolExecution` (étape 1b).
  //    `findEnginesForTool` + `resolveForExecution` : un outil non rattaché au catalogue n'est
  //    PAS une denial catalogue (l'exécution retombe sur les checks kernel → on poursuit).
  const engines = findEnginesForTool(params.tool);
  let resolved: EngineEntry | null = null;
  let lastErr: EngineResolutionError | null = null;
  for (const e of engines) {
    try {
      resolveForExecution(e.id, e, scopes);
      resolved = e;
      break;
    } catch (err) {
      if (err instanceof EngineResolutionError) {
        lastErr = err;
        continue;
      }
      throw err;
    }
  }

  if (engines.length > 0 && !resolved && lastErr) {
    // Déni catalogue dur : code machine précis + scopes requis pour le moteur fautif.
    const code: AdmissionCode = lastErr.code;
    const scopesRequired =
      lastErr.code === "SCOPE_DENIED"
        ? (engines.find((e) => e.id === lastErr!.engineId)?.permissions ?? [])
        : undefined;
    return explainDecision({
      tool: params.tool,
      correlationId,
      missionId: params.missionId,
      admission: "denied",
      admissionCode: code,
      admissionReason: lastErr.message,
      engineId: lastErr.engineId,
      scopesRequired,
      scopesHeld: scopes,
      risk: tool.risk,
    });
  }

  // 3) scope de dispatch (miroir `requireScope(TOOL_EXECUTE_SCOPE, ...tool.permissions)`, étape 2).
  const required = Array.from(new Set([TOOL_EXECUTE_SCOPE, ...tool.permissions]));
  const missing = required.filter((s) => !scopes.includes(s));
  if (missing.length > 0) {
    return explainDecision({
      tool: params.tool,
      correlationId,
      missionId: params.missionId,
      admission: "denied",
      admissionCode: "SCOPE_DENIED",
      admissionReason: `Permission requise : ${missing.join(", ")}.`,
      engineId: resolved?.id,
      scopesRequired: required,
      scopesHeld: scopes,
      risk: tool.risk,
    });
  }

  // 4) admission OK → palier de risque (#09) + état d'approbation (uniquement si high).
  gateForTool({ id: tool.id, risk: tool.risk, readOnly: tool.readOnly }); // lit le palier (sans effet de bord)
  const approval: ApprovalState =
    tool.risk === "high"
      ? await resolveApprovalState({
          store: params.approvals ?? null,
          auth: params.auth,
          tool: tool.id,
          missionId: params.missionId,
          args: params.args,
          now,
        })
      : "n/a";

  return explainDecision({
    tool: params.tool,
    correlationId,
    missionId: params.missionId,
    admission: "ok",
    engineId: resolved?.id,
    scopesRequired: required,
    scopesHeld: scopes,
    risk: tool.risk,
    approval,
  });
}
