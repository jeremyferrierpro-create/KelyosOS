/**
 * KelyOS kernel — public surface (Phase 1 + LOT 2 integration).
 *
 * The governed runtime foundation: unified error contract, correlated envelopes,
 * bearer → principal/tenant edge, contract validation, timeout/cancel.
 * This is the single authority boundary the cockpit and future engines build on.
 *
 * LOT 2: catalogue (engine/skill registry) is re-exported here so the runtime
 * and all consumers resolve through one canonical path.
 */
export * from "./config";
export * from "./correlation";
export * from "./errors";
export * from "./envelope";
export * from "./contracts";
export * from "./types";
export * from "./token";
export * from "./store";
export * from "./auth";
export * from "./asyncutil";
export * from "./mission";
export * from "./missionstore";
export * from "./operator";
export * from "./tools";
export * from "./execution";

/* LOT 2 — Catalogue as runtime authority */
export {
  ENGINES,
  ENGINE_MAP,
  getEngine,
  SKILLS,
  SKILL_MAP,
  getSkill,
  resolveEngine,
  resolveForExecution,
  resolveDependencies,
  validateCatalogue,
  generateCoverageReport,
} from "../catalogue";

/* LOT 3 — Catalogue-governed dispatch bridge */
export {
  findEngineForTool,
  findEnginesForTool,
  validateToolExecution,
  getEngineSummaries,
  type EngineStatusSummary,
} from "./catalogue-bridge";

/* LOT 4 — Development tools (code.execute, test.run, file.write) */
export {
  DEV_TOOLS,
  registerDevTools,
} from "./tools-dev";

/* LOT 5 — Specialized tools (skill.load, doc.query, image.analyze, code.analyze) */
export {
  SPECIALIZED_TOOLS,
  registerSpecializedTools,
} from "./tools-specialized";

/* LOT 6 — Multi-step governed orchestrator */
export {
  type MissionDef,
  type MissionStepDef,
  type StepState,
  type StepResult,
  type MissionReport,
  type OrchestratorDeps,
  MissionValidationError,
  validateMission,
  orchestrateMission,
} from "./orchestrator";

/* LOT 7 — Orchestrated mission persistence + service */
export {
  type OrchMissionState,
  type CancellationMetrics,
  MAX_DECLARATION_SIZE,
  storageMode,
  requestCancellation,
  isInflight,
  recordCancelRequested,
  isCancellationRequested,
  getCancellationMetrics,
  createOrchestratedMission,
  updateMissionState,
  getOrchestratedMission,
  listOrchestratedMissions,
  executeOrchestratedMission,
  submitOrchestratedMission,
  runOrchestratedMission,
  reconcileStaleMissions,
  /* LOT 17 — conservative mission/journal reconciliation + late-write metric */
  reconcileIncoherentMissions,
  getLateWritesRejected,
  EXECUTOR_ID,
} from "./orchestrated-store";

/* LOT 15 — Step-level execution journal */
export {
  type StepJournalState,
  type StepJournalView,
  initJournal,
  claimStep,
  completeStep,
  blockPendingSteps,
  getStepJournal,
  listStepJournal,
  reconcileStaleSteps,
  /* LOT 16 — external read view */
  sanitizeStepError,
  buildStepJournalView,
  /* LOT 17 — pure mission↔journal inconsistency detector */
  detectMissionJournalInconsistencies,
} from "./step-journal";

/* LOT 17 — Centralized state-machine authority (single source of transition rules).
 * OrchMissionState / StepJournalState are re-exported via orchestrated-store /
 * step-journal above to avoid duplicate exports; the terminal sub-state and the
 * verdict mapping are exposed here. */
export {
  type StepTerminalJournalState,
  type EngineStepState,
  type DispatchOutcome,
  MISSION_TERMINAL_STATES,
  MISSION_VALID_TRANSITIONS,
  MISSION_VALID_SOURCES,
  STEP_TERMINAL_STATES,
  STEP_VALID_TRANSITIONS,
  verdictToJournalState,
  isMissionTerminal,
  isStepTerminal,
  canTransitionMission,
  canTransitionStep,
  reportCoversAllDeclaredSteps,
} from "./state-machine";
