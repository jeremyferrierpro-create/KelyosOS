/**
 * KelyOS kernel — execution contract + minimal execution loop (Phase 3).
 *
 * This is the "real execution engine" the Phase 2 Operator Core explicitly reserved
 * room for: it drives a mission `queued → running → (completed | failed)` by ACTUALLY
 * invoking an authorized, real tool and persisting its genuine result. It never fabricates
 * success — a tool error, a timeout, or a cancellation is recorded as `failed` with a
 * structured, non-sensitive error, and the persisted record is the source of truth.
 *
 * Ordering guarantees (fail-closed + honest state):
 *  - tool existence, authorization, and input validation happen BEFORE the mission is
 *    dispatched, so a bad request never leaves a mission stuck in `running`;
 *  - the dispatch and the terminal write both go through the Operator Core's CAS, so a
 *    concurrent start or a concurrent cancel cannot be silently overwritten.
 */
import { withTimeout } from "./asyncutil";
import { requireScope } from "./auth";
import { KernelError } from "./errors";
import { getMission, startMission, recordTerminal } from "./operator";
import { TOOL_EXECUTE_SCOPE, type ToolDefinition, type ToolRegistry } from "./tools";
import { validateToolExecution } from "./catalogue-bridge";
import {
  approvalTtlMs,
  argsHash,
  approvalScopeForTool,
  riskRequiresApproval,
} from "./approval";
import type { ApprovalRecord, ApprovalStore } from "./approvalstore";
import { isTerminal, type MissionRecord, type MissionState } from "./mission";
import type { MissionStore } from "./missionstore";
import type { AuthContext } from "./types";

/** Validated inbound execution request (the human demand is already on the mission). */
export interface ExecuteInput {
  tool: string;
  args?: unknown;
}

export interface ExecuteDeps {
  store: MissionStore | null;
  registry: ToolRegistry;
  auth: AuthContext;
  correlationId: string;
  missionId: string;
  input: ExecuteInput;
  /** Read-only filesystem boundary handed to tools (server repo root). */
  root: string;
  /**
   * Feature 039 (C-118) — ancre mission → projet, **pour la liaison d'approbation**
   * (FR-009) uniquement. `undefined` = pas de scope (rétro-compatibilité preuves 008/055).
   * Présent, l'empreinte d'un `file.write` porte le `projectId` : une approbation d'un
   * AUTRE projet, ou SANS projet, ne la rejoue jamais (garde non franchie → nouvelle demande).
   */
  projectId?: string;
  /** Optional external abort (e.g. request signal). */
  signal?: AbortSignal;
  /**
   * Feature 008 (#09) — magasin des approbations (garde d'écriture par palier).
   * Requis pour un outil high-risk : absent (`null`), la garde échoue fail-closed
   * `unavailable` (jamais d'exécution high-risk sans persistance d'approbation).
   */
  approvals?: ApprovalStore | null;
}

export interface ExecutionOutcome {
  mission: MissionRecord;
  outcome: MissionState;
  /** vrai quand l'exécution est bloquée derrière une approbation humaine (high-risk). */
  approvalRequired?: boolean;
  /** vue ASSAINIE de la demande (aucun élargissement, aucun contenu d'args exposé). */
  approval?: {
    id: string;
    tool: string;
    risk: string;
    status: string;
    requestedAt: string;
    expiresAt: string;
  };
}

/** Projette une approbation en une vue client sûre (identifiants/empreinte non exposés). */
function sanitizeApproval(a: ApprovalRecord): NonNullable<ExecutionOutcome["approval"]> {
  return { id: a.id, tool: a.tool, risk: a.risk, status: a.status, requestedAt: a.requestedAt, expiresAt: a.expiresAt };
}

/** Maps any thrown value to a structured, client-safe mission error (never leaks internals). */
function toPublicError(err: unknown): { code: string; message: string } {
  if (err instanceof KernelError) return { code: err.code, message: err.publicMessage };
  return { code: "tool_error", message: "L'exécution de l'outil a échoué." };
}

/** Validates tool args against the tool's own schema; fail-closed invalid_input (400). */
function validateArgs(tool: ToolDefinition, rawArgs: unknown): unknown {
  const parsed = tool.inputSchema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const details: Record<string, unknown> = {};
    for (const issue of parsed.error.issues) details[issue.path.join(".") || "_"] = issue.message;
    throw KernelError.invalidInput("Arguments d'outil invalides.", details);
  }
  return parsed.data;
}

/**
 * Runs one mission to a real terminal state. Pre-dispatch issues (unknown tool, missing
 * permission, invalid args, illegal dispatch) THROW so no partial state is written. Once
 * the mission is `running`, the outcome is always persisted and returned (not thrown).
 */
export async function executeMission(deps: ExecuteDeps): Promise<ExecutionOutcome> {
    const { store, registry, auth, correlationId, missionId, input, root, signal, approvals } = deps;

  // Tenant-scoped read + existence (throws not_found / unavailable) BEFORE any change.
  await getMission(store, auth, missionId);

  // Outils Mail/Crm : le tenant vient de l'authentification vérifiée, jamais des arguments.
  // Sans cela, une mission hébergerait un tenantId contrefait dans ses pas.

  // 1) tool must exist (a bad tool name is a rejected request, not a failed execution).
  const tool = registry.get(input.tool);
  if (!tool) throw KernelError.invalidInput(`Outil inconnu : ${input.tool}.`);

  // 1b) LOT 3 — catalogue-governed dispatch: if the tool maps to a catalogue engine,
  // validate the engine is executable and the principal's scopes cover its permissions.
  // Tools not in the catalogue (kernel-internal, test-only) pass through without engine
  // validation — backward compatibility is preserved.
  const catalogueCheck = validateToolExecution(input.tool, auth);
  if ("error" in catalogueCheck) {
    // A blocked/deprecated engine is a hard denial (503/400). An unknown-to-catalogue
    // tool is NOT an error; validateToolExecution returns an error only if the tool IS
    // in a catalogue entry that resolves to BLOCKED/DEPRECATED/SCOPE_DENIED.
    // If the tool simply has no engine, the error is invalid_input (400) — we allow
    // fallback to kernel-only checks for non-catalogue tools.
    if (catalogueCheck.error.code !== "invalid_input") {
      throw catalogueCheck.error;
    }
  }

  // 2) authorization: tool:execute plus any tool-specific scope, else 403 (pre-dispatch).
  requireScope(auth.principal, TOOL_EXECUTE_SCOPE, ...tool.permissions);

  // 3) input contract validated against the tool schema (pre-dispatch).
  // Outils CRM (051, patron mail.* R-1) : le tenant vient de la session, jamais des args.
  const rawArgs = validateArgs(tool, input.args);
  const args = tool.id.startsWith("mail.") || tool.id.startsWith("crm.")
    ? { ...(rawArgs as Record<string, unknown>), tenantId: auth.tenant.id, createdBy: auth.principal.id }
    : rawArgs;

  // 3b) Feature 008 (#09) — GARDE D'ÉCRITURE PAR PALIER DE RISQUE (ADR-0005).
  // Un outil high-risk (écriture réelle, ex. `file.write`) ne peut être dispatché
  // sans approbation humaine VALIDE pour CETTE invocation exacte (empreinte
  // outil+args). Sans approbation : la demande `pending` est persistée, la mission
  // passe `queued → awaiting_approval`, l'outil n'est JAMAIS appelé, et on renvoie
  // un résultat NON terminal `awaiting_approval` (jamais un faux succès). Low/medium
  // : chemin actuel inchangé (non-régression). La reprise est TOUJOURS humaine :
  // après approbation, un NOUVEL appel à `executeMission` trouve l'approbation valide
  // et poursuit (CAS `awaiting_approval → running` dans `startMission`).
  if (riskRequiresApproval(tool.risk)) {
    const current = await getMission(store, auth, missionId);
    // Une mission DÉJÀ terminale (ex. `failed` après un refus) ne relance jamais la
    // garde : on laisse le chemin normal `startMission` signaler le conflit d'état
    // illégal, SANS créer de nouvelle demande d'approbation.
    if (!isTerminal(current.state)) {
      const scope = approvalScopeForTool(tool.id, deps.projectId);
      const hash = argsHash(tool.id, args, scope);
      const now = new Date();
      const valid =
        (await approvals?.findValidApproved(auth.tenant.id, missionId, tool.id, hash, now)) ?? null;
      if (!valid) {
        // Fail-closed : un high-risk exige une persistance d'approbation.
        if (!approvals) {
          throw KernelError.unavailable(
            "Persistance des approbations indisponible : exécution à risque élevé bloquée.",
          );
        }
        const rec = await approvals.ensurePendingRequest({
          tenantId: auth.tenant.id,
          missionId,
          correlationId,
          tool: tool.id,
          argsHash: hash,
          risk: tool.risk,
          requestedBy: auth.principal.id,
          expiresAt: new Date(now.getTime() + approvalTtlMs()),
        });
        // Mettre la mission en attente UNIQUEMENT si elle est encore `queued`
        // (re-appel pendant l'attente → idempotent, aucune transition en double).
        let mission = current;
        if (current.state === "queued") {
          const moved = await store!.casState({
            id: missionId,
            tenantId: auth.tenant.id,
            fromState: "queued",
            toState: "awaiting_approval",
          });
          if (moved) {
            await store!.addEvent({
              missionId,
              type: "approval_required",
              fromState: "queued",
              toState: "awaiting_approval",
              correlationId,
            });
            mission = moved;
          }
        }
        return {
          mission,
          outcome: "awaiting_approval",
          approvalRequired: true,
          approval: sanitizeApproval(rec),
        };
      }
      // Approbation valide : poursuite vers le dispatch réel (l'empreinte est contrôlée
      // ci-dessus — jamais un simple « approuvé pour cette mission »).
    }
  }

  // 4) dispatch queued → running (CAS + `started` event; illegal state → 409, never runs).
  await startMission(store, auth, correlationId, missionId);

  // 5) run the REAL tool under deadline + cancellation, then record an honest terminal.
  const t0 = Date.now();
  let terminal:
    | { state: "completed"; result: unknown }
    | { state: "failed"; error: { code: string; message: string } };
  try {
    const output = await withTimeout((sig) => tool.run(args, { signal: sig, root, ...(tool.id.startsWith("mail.") || tool.id.startsWith("crm.") ? { tenantId: auth.tenant.id, createdBy: auth.principal.id } : {}) }), {
      ms: tool.timeoutMs,
      signal,
    });
    terminal = {
      state: "completed",
      result: {
        audit: {
          tool: tool.id,
          risk: tool.risk,
          readOnly: tool.readOnly,
          real: tool.real,
          args,
          durationMs: Date.now() - t0,
          correlationId,
        },
        output,
      },
    };
  } catch (err) {
    terminal = { state: "failed", error: toPublicError(err) };
  }

  try {
    const finished = await recordTerminal(store, auth, correlationId, missionId, terminal);
    return { mission: finished, outcome: finished.state };
  } catch (err) {
    // A concurrent terminal transition (e.g. cancel) won the CAS: do NOT clobber it —
    // return the actual persisted state instead of overwriting.
    if (err instanceof KernelError && err.code === "conflict") {
      const actual = await getMission(store, auth, missionId);
      return { mission: actual, outcome: actual.state };
    }
    throw err;
  }
}
