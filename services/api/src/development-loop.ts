// services/api/development-loop — FOUNDATION-27 GOVERNED DEVELOPMENT LOOP
// RUNTIME INTEGRATION (the single bridge).
//
// THE SINGLE OBJECTIVE (§3): connect the F26 CONTRACT development loop
// (runDevelopmentLoop) to the EXISTING governed runtime WITHOUT creating any
// parallel authority. Real work goes, in order:
//
//   F26 CONTRACT LOOP
//     -> runControlledInference   (the ONE controlled-inference runtime, F08)
//        -> ResourceGovernor       (the ONE admission door — never re-entered)
//        -> AIGateway              (the ONE frontier — the ONLY provider caller)
//        -> provider backend       (never touched from here; the gateway is the
//        only caller of provider.infer)
//        -> InferenceResult + ExecutionProof (the ONE proof, reused)
//     -> AiResult                  (the ONE F16 model-result contract)
//     -> runDevelopmentLoop        (CONTEXT -> AI_REQUEST -> AI_RESULT -> IR
//        -> ARTIFACT -> RENDERED -> OBSERVATION -> PROOF, every authority reused)
//
// NO PARALLEL AUTHORITY (§3/§6/§22): this file performs NO network IO (no
// fetch), NEVER constructs a Governor/Gateway/Provider/ModelRegistry/Ledger/
// EventStore/RunRegistry/DataStore, NEVER calls provider.infer, NEVER re-declares
// the AIRequest / AiResult / KelyosIr / Provenance / ExecutionProof / Observation
// authorities, and NEVER re-implements admission/certification/reservation. It
// only WIRES the existing authorities and CLASSIFIES the outcome honestly.
//
// INFRASTRUCTURE HONESTY (§10/§15/§23): a run through an injected test-seam
// provider is NOT a real inference and is NEVER labelled RUNTIME_EXECUTED. The
// loop's own `realInferenceProven` stays its literal `false`; this bridge does
// not promote it. When no certified local model is installed the governed path
// fail-closes to BLOCKED BEFORE provider.infer is reached (see F08 gate 3) and
// that BLOCKED state is reported as-is, never converted to a PASS.
//
// CONTEXT MAPPING (§7): a ContextSnapshot is mapped onto the existing F16
// `AIRequest.context` seam as REFERENCES ONLY (source ids, never raw payload),
// carried transiently like the prompt — the snapshot hash, tenant and
// provenance are preserved and nothing sensitive is newly persisted.

import type {
  AiResult,
  ArtifactType,
  ContextBuildInput,
  DataClass,
  AITask,
  InferenceResult,
  LoopControlAction,
  Provenance,
  RenderArtifactOptions,
} from "@kelyos/contracts";
import {
  buildContextSnapshot,
  makeProvenance,
  runDevelopmentLoop,
  LOOP_STAGES,
  type DevelopmentLoopResultShape,
} from "@kelyos/contracts";
import { runControlledInference, type InferenceDeps } from "./inference-engine.js";

/* ------------------------------- constants ------------------------------- */

/** FOUNDATION-36: the HUD read model needs the development-loop stage vocabulary
 *  to paint the pipeline (§9). This file is ALREADY the single sanctioned runtime
 *  consumer of the loop contract (architecture guards 14ac / F26-45 / F27-33), so
 *  re-exposing the constant HERE adds NO second consumer. The HUD reads stages
 *  THROUGH this bridge (`developmentLoopStages()`), never by importing the loop
 *  contract itself — keeping the invariant that the loop is wired in exactly one
 *  place. It is a read-only accessor: it performs no IO and mutates nothing. */
export function developmentLoopStages(): readonly string[] {
  return LOOP_STAGES;
}

/** Which integration validator produced this bridge result. Stable string. */
export const GOVERNED_LOOP_INTEGRATION_VERSION = "f27.1" as const;

/** Honest, closed vocabulary for what the AI plane actually did. This is NOT a
 *  re-declaration of the loop's CONTRACT_EXECUTED / REAL_EXTERNAL_EXECUTION
 *  nature — it classifies only the RUNTIME inference segment of the bridge, and
 *  can never claim a real model ran without a real installed model (§15/§23).
 *   - "RUNTIME-OBSERVED" : the governed path (Governor -> Gateway -> frontier ->
 *     release -> Observation/Proof) was traversed live through the injected
 *     single authorities. This is true for BOTH a test-seam and a real provider;
 *     it says nothing about whether a REAL MODEL produced the output.
 *   - "BLOCKED" / "DENIED" / "DEFERRED" : the governed inference fail-closed and
 *     provider.infer was NOT reached (F08 gates). */
export const GOVERNED_AI_PLANE_NATURES = [
  "RUNTIME-OBSERVED",
  "BLOCKED",
  "DENIED",
  "DEFERRED",
] as const;
export type GovernedAiPlaneNature = (typeof GOVERNED_AI_PLANE_NATURES)[number];

/** Structured, machine-readable bridge codes (never inferred from prose). */
export const GOVERNED_LOOP_ERROR_CODES = [
  "BRIDGE_REQUEST_INVALID",
  "BRIDGE_TENANT_MISMATCH",
] as const;
export type GovernedLoopErrorCode = (typeof GOVERNED_LOOP_ERROR_CODES)[number];

/* -------------------------------- contracts ------------------------------ */

/** The single request the bridge turns into one governed runtime pass. Every
 *  field is either a correlation token the caller already carries or a contract
 *  the bridge forwards to an existing authority — the bridge invents none. */
export interface GovernedDevelopmentLoopRequest {
  /** requestId correlates loop <-> inference <-> AI request (== inferenceId). */
  requestId: string;
  tenantId: string;
  runId: string;
  traceId: string;
  modelId: string;
  prompt: string;
  task?: AITask;
  dataClass?: DataClass;
  idempotencyKey?: string;
  /** Optional knowledge selection. Its snapshot is mapped to AIRequest.context
   *  (§7) AND forwarded to the loop, which rebuilds it THROUGH the single F18
   *  builder. Absent => no context references, loop CONTEXT NOT_PROVIDED. */
  context?: ContextBuildInput;
  /** Candidate specialized IR handed to the loop's single validateIr root. The
   *  bridge never validates or mutates it — that is the loop/validator's job. */
  ir: unknown;
  /** REQUIRED destination discriminant (reuses the single F22 artifact types). */
  artifactType: ArtifactType;
  /** Optional render options forwarded to the single F23 renderer (via the loop). */
  render?: RenderArtifactOptions;
  /** STOP (default) runs the chain; CANCEL aborts loop composition (§14). */
  control?: LoopControlAction;
}

/** The honest, per-plane classification of one bridge pass (§23). */
export interface GovernedDevelopmentLoopClassification {
  /** What the governed INFERENCE segment actually did (never a PASS claim). */
  aiPlane: GovernedAiPlaneNature;
  /** A real certified LOCAL MODEL produced output — only true when the frontier
   *  was CALLED against a backend with the model installed. Never promoted by
   *  a test-seam (§15): stays false unless a real installed model is proven. */
  realLocalModelInference: false;
  /** The loop COMPOSED the F16..F25 contracts (always contract-level). */
  loopComposition: "CONTRACT-PROVEN";
  /** Forward of the loop's own literal — the bridge can never set it true. */
  realInferenceProven: false;
}

/** The full bridge result: the reused InferenceResult (with its ExecutionProof),
 *  the reused DevelopmentLoop result, and the honest classification. */
export interface GovernedDevelopmentLoopResult {
  ok: boolean;
  schemaVersion: string;
  validatorVersion: typeof GOVERNED_LOOP_INTEGRATION_VERSION;
  classification: GovernedDevelopmentLoopClassification;
  inference: InferenceResult;
  loop: DevelopmentLoopResultShape;
  issues: readonly { code: GovernedLoopErrorCode; path: string; message: string }[];
}

/* --------------------------------- helpers ------------------------------- */

function isNonEmpty(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

/** Map a ContextSnapshot's items onto the single F16 AIRequest.context seam:
 *  REFERENCES ONLY (sourceId), never raw content (§7). Deterministic, order
 *  preserved by the builder (recordId asc). Returns [] when absent/invalid. */
function snapshotToAiContext(
  context: ContextBuildInput | undefined,
): { sourceId: string }[] {
  if (!context) return [];
  const built = buildContextSnapshot(context);
  if (!built.ok || !built.snapshot) return [];
  return built.snapshot.items.map((item) => ({ sourceId: item.sourceId }));
}

/** Project a governed InferenceResult onto the single F16 AiResult contract.
 *  `modelVersion`/`confidence` are UNKNOWN sentinels (never invented); the
 *  provenance is built with `createdAt: null` so the loop stays deterministic
 *  (a clock here would contaminate the loop's byte-identical guarantee §16). */
function toAiResult(inf: InferenceResult, provenance: Provenance): AiResult {
  return {
    requestId: inf.inferenceId,
    traceId: inf.traceId,
    runId: inf.runId ?? "UNKNOWN",
    provider: inf.provider ?? "UNKNOWN",
    model: inf.modelId,
    modelVersion: "UNKNOWN",
    mode: "LOCAL",
    status: "OK",
    output: inf.output,
    usage: inf.usage,
    latencyMs: inf.durationMs,
    confidence: null,
    warnings: [],
    provenance,
  };
}

/* --------------------------------- the bridge ---------------------------- */

/**
 * THE single governed development-loop integration point (§3/§5). It runs the
 * existing controlled-inference runtime, then feeds the existing contract loop.
 * It creates NO authority, performs NO IO, and CLASSIFIES honestly.
 */
export async function runGovernedDevelopmentLoop(
  deps: InferenceDeps,
  req: GovernedDevelopmentLoopRequest,
): Promise<GovernedDevelopmentLoopResult> {
  const issues: { code: GovernedLoopErrorCode; path: string; message: string }[] = [];

  // Fail-closed shape/identity gate at the bridge edge (the loop + inference
  // engines re-apply their own gates downstream; this only stops an obviously
  // malformed wire-up before any authority is touched).
  if (!isNonEmpty(req.requestId)) issues.push({ code: "BRIDGE_REQUEST_INVALID", path: "requestId", message: "requestId is required" });
  if (!isNonEmpty(req.tenantId)) issues.push({ code: "BRIDGE_REQUEST_INVALID", path: "tenantId", message: "tenantId is required" });
  if (!isNonEmpty(req.runId)) issues.push({ code: "BRIDGE_REQUEST_INVALID", path: "runId", message: "runId is required" });
  if (!isNonEmpty(req.traceId)) issues.push({ code: "BRIDGE_REQUEST_INVALID", path: "traceId", message: "traceId is required" });
  if (req.context && req.context.policy.tenantId !== req.tenantId) {
    issues.push({ code: "BRIDGE_TENANT_MISMATCH", path: "context.policy.tenantId", message: "context tenant must equal the loop tenant (no cross-tenant composition)" });
  }
  if (issues.length > 0) {
    // Refuse the whole pass WITHOUT calling any governed runtime authority: the
    // inference result is a synthetic DENIED and the loop is refused at INPUT.
    const synthetic: InferenceResult = {
      ok: false,
      status: "DENIED",
      inferenceId: req.requestId ?? "UNKNOWN",
      tenantId: req.tenantId ?? "UNKNOWN",
      runId: req.runId ?? null,
      traceId: req.traceId ?? "UNKNOWN",
      modelId: req.modelId ?? "UNKNOWN",
      output: null,
      usage: null,
      provider: null,
      durationMs: null,
      aiGateway: "NOT_CALLED",
      replay: false,
      proof: null,
      error: issues[0].code,
    };
    const refusedLoop = runDevelopmentLoop({
      requestId: req.requestId ?? "UNKNOWN",
      tenantId: req.tenantId ?? "UNKNOWN",
      runId: req.runId ?? "UNKNOWN",
      traceId: req.traceId ?? "UNKNOWN",
      ir: req.ir,
      artifactType: req.artifactType,
      control: req.control,
    });
    return {
      ok: false,
      schemaVersion: "1",
      validatorVersion: GOVERNED_LOOP_INTEGRATION_VERSION,
      classification: {
        aiPlane: "DENIED",
        realLocalModelInference: false,
        loopComposition: "CONTRACT-PROVEN",
        realInferenceProven: false,
      },
      inference: synthetic,
      loop: refusedLoop,
      issues,
    };
  }

  // 1. CONTEXT -> AIRequest.context references (single F18 builder, §7).
  const aiContext = snapshotToAiContext(req.context);

  // 2. TRAVERSE THE EXISTING GOVERNED RUNTIME (never a parallel path). The one
  //    runControlledInference performs every gate: certification, durable
  //    idempotence, provider availability, reservation, gateway inference,
  //    release and the reused ExecutionProof. Fail-closed to BLOCKED/DENIED/
  //    DEFERRED before provider.infer when a precondition is missing (F08).
  const inference = await runControlledInference(deps, {
    inferenceId: req.requestId,
    tenantId: req.tenantId,
    runId: req.runId,
    traceId: req.traceId,
    modelId: req.modelId,
    prompt: req.prompt,
    task: req.task,
    dataClass: req.dataClass,
    idempotencyKey: req.idempotencyKey,
    ...(aiContext.length > 0 ? { context: aiContext } : {}),
  });

  // 3. CLASSIFY the inference segment honestly from what actually happened.
  //    aiPlane reflects the governed path outcome; a gateway CALLED via a
  //    test-seam provider is STILL runtime-observed and NEVER a real-model proof.
  const aiPlane: GovernedAiPlaneNature =
    inference.status === "OK"
      ? "RUNTIME-OBSERVED"
      : inference.status === "DEFERRED"
        ? "DEFERRED"
        : inference.status === "DENIED"
          ? "DENIED"
          : "BLOCKED";

  // 4. FEED THE F26 CONTRACT LOOP. A model result is handed to the loop ONLY
  //    when the governed inference actually produced one; otherwise the loop's
  //    AI_RESULT stage is honestly NOT_PROVIDED (never a fabricated result). The
  //    loop re-uses every downstream authority and keeps claiming CONTRACT level.
  const correlatedAiRequest: {
    tenantId: string;
    traceId: string;
    requestId: string;
    runId: string | null;
    modelId: string;
  } = {
    tenantId: req.tenantId,
    traceId: req.traceId,
    requestId: req.requestId,
    runId: inference.runId ?? req.runId,
    modelId: req.modelId,
  };
  const aiResult =
    inference.status === "OK" && inference.output !== null && inference.output !== undefined
      ? toAiResult(inference, makeProvenance({ source: "kelyos-governed-loop", provider: inference.provider ?? undefined, model: inference.modelId }))
      : undefined;

  const loop = runDevelopmentLoop({
    requestId: req.requestId,
    tenantId: req.tenantId,
    runId: req.runId,
    traceId: req.traceId,
    ...(req.context ? { context: req.context } : {}),
    aiRequest: correlatedAiRequest,
    ...(aiResult ? { aiResult } : {}),
    ir: req.ir,
    artifactType: req.artifactType,
    ...(req.render ? { render: req.render } : {}),
    control: req.control ?? "STOP",
  });

  return {
    ok: inference.status === "OK" && loop.ok,
    schemaVersion: "1",
    validatorVersion: GOVERNED_LOOP_INTEGRATION_VERSION,
    classification: {
      aiPlane,
      // Never promoted: even a gateway CALLED via an injected test-seam is not a
      // real installed model (§15). A future phase may set this ONLY on a real
      // measured proof; here it is a literal false.
      realLocalModelInference: false,
      loopComposition: "CONTRACT-PROVEN",
      realInferenceProven: false,
    },
    inference,
    loop,
    issues: [],
  };
}
