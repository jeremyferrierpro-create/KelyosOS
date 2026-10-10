# FOUNDATION-26 — FULL DEVELOPMENT LOOP INTEGRATION

Mode: STRICT / FORENSIC / EVIDENCE-FIRST
Date: 2026-10-03

---

## 1. Verdict

**A** — awarded for the precise claim of §33 **only**.

The FOUNDATION contracts built from F16 to F25 **compose**, through one deterministic
compositor named `runDevelopmentLoop`, into a single coherent, governed, traceable,
validated development chain at the **CONTRACT** level, WITHOUT any parallel authority and
WITHOUT falsifying which external capability actually ran.

This is **not** an A for real end-to-end capability. Real AI inference, Figma, STT, TTS,
Vision and business persistence remain `BLOCKED` / `NOT_PROVEN` (§27/§31). Tests PASS and
real infrastructure is NOT_PROVEN — this report preserves that distinction explicitly.

## 2. STOP

```text
STOP = TRUE
FOUNDATION-27 = NOT STARTED
```

No following phase was begun. No opportunistic feature was added. No previous foundation
was refactored "while we were at it". No external infrastructure was installed. Figma,
Vision, STT/TTS and real production were **not** implemented under the pretext that the
loop now exists.

## 3. Objectif

Établir le premier **Full Development Loop** déterministe, au niveau contrat, qui COMPOSE
les autorités F16..F25 dans **une seule** chaîne traçable :

```text
INPUT -> CONTEXT -> AI_REQUEST -> AI_RESULT -> SPECIALIZED IR -> VALIDATE IR
      -> ARTIFACT -> VALIDATE ARTIFACT -> RENDERED -> OBSERVATION -> PROOF
```

sans second orchestrateur / Governor / Gateway / Validator / racine IR / autorité Context
ou Artifact, sans contourner l'AIGateway ou les permissions, et sans exécuter un seul
modèle / provider / Figma / STT / TTS / Vision réel. Le loop est un **COMPOSITOR**, jamais
une source de vérité.

## 4. Audit initial

Hierarchy of truth applied: **real code > real tests > real guards > reports > hypotheses**.

Reused authorities confirmed in real source:

| level | authority | module | phase |
|-------|-----------|--------|-------|
| Context | `buildContextSnapshot`, `hashContent`, `canonicalize` | `context.ts` | F18 |
| AI result | `validateAiResult`, `UNKNOWN`, single `Provenance` | `intelligence.ts` | F16 |
| IR root | `validateIr`, `KelyosIr`, `IR_TYPES` | `validator.ts` | F17 |
| Artifact | `buildArtifact`, `validateArtifact`, `ARTIFACT_TYPES` | `artifact.ts` | F22 |
| Renderer | `renderArtifact`, `validateRenderedArtifact`, `RenderedArtifact` | `renderer.ts` | F23 |
| Orchestration | STOP/CANCEL, STEP_STATES, ExecutionProof vocabulary | `index.ts` | F10 |
| Feeders | Voice builders / Business builders | `voice.ts` / `business.ts` | F24 / F25 |

No pre-existing `runDevelopmentLoop` / `DevelopmentLoop` / `LOOP_*` compositor existed
anywhere. The F10 orchestration is a runtime STEP/Plan/PlanStep **machine**, structurally
distinct from this contract-level compositor.

## 5. État avant F26

```text
tsc -b --force : EXIT 0
tests 926 / suites 383 / pass 909 / fail 0 / skipped 17
OS2/.env SHA256 C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C
```

Re-measured identical to the F25 final **before** any F26 edit. No drift.

## 6. Architecture réellement trouvée

`packages/contracts/src` holds twelve modules (intelligence, validator, knowledge, context,
document, design, graph, artifact, renderer, voice, business, index). The runtime packages
(governor, tools, data, routing, runtime, security, core) and `services/api` are separate.
Every F16..F25 single authority is real, deterministic, IO-free and reusable in-process —
but **nothing previously composed them into an ordered, traceable chain**. That is exactly
the gap F26 fills.

## 7. Modifications

**Created**
- `packages/contracts/src/loop.ts` (458 lines — the F26 compositor)
- `tests/unit/foundation-26.test.mjs` (52 tests / 46 suites)
- `docs/architecture/FOUNDATION-26-REPORT.md`
- `docs/architecture/kelyos_vnext_foundation_26.json`

**Modified (additive)**
- `packages/contracts/src/index.ts` — `+ export * from "./loop.js"` with a FOUNDATION-26
  comment block; no other export altered.
- `tests/unit/architecture.test.mjs` — `+ guard 14ac`; 14a..14ab unchanged.
- `tests/unit/foundation-17.test.mjs` — the `validator.ts` importer allow-list extended to
  include `loop.ts` (documented in §12; **not** a weakening).

## 8. Chaîne du Development Loop

Ordered stages: `INPUT, CONTEXT, AI_REQUEST, AI_RESULT, IR, ARTIFACT, RENDERED, OBSERVATION, PROOF`.
Per-stage status: `EXECUTED, NOT_PROVIDED, REFUSED, SKIPPED`.

- **INPUT** validates control + correlation tokens + tenant + `artifactType`.
- **CONTEXT** built THROUGH `buildContextSnapshot` (F18), with a tenant cross-check.
- **AI_REQUEST** correlated only (same tenant + requestId) — never re-validated, never re-admitted.
- **AI_RESULT** accepted THROUGH `validateAiResult` (F16) — a present result is a contract, never real inference.
- **IR** gated by the single `validateIr` (F17) root.
- **ARTIFACT** via `buildArtifact` (F22), trace re-checked via `validateArtifact(artifact, ir)`.
- **RENDERED** via `renderArtifact` then `validateRenderedArtifact` (F23) — a representation, never rendered bytes.
- **OBSERVATION / PROOF** a loop-local envelope (`proof_<hash16>`), no parallel proof engine.

Fail-closed: every stage runs THROUGH its authority and halts the chain on failure
(`ok:false`) with no downstream execution and no silent repair. `CANCEL` (distinct from
`STOP`) aborts composition, marks downstream stages `SKIPPED`, produces no artifact, and is
still `ok:true` — an honest outcome.

## 9. Autorités réutilisées

`buildContextSnapshot` + `hashContent` (F18), `validateAiResult` + `UNKNOWN` + `Provenance`
(F16), `validateIr` (F17), `buildArtifact` + `validateArtifact` + `ARTIFACT_TYPES` (F22),
`renderArtifact` + `validateRenderedArtifact` + `RenderedArtifact` (F23), the existing
`tenantId` convention, and the STOP/CANCEL + ExecutionProof vocabulary (F10).

`loop.ts` imports **exactly** the five deterministic single-authority modules
`{context.js, intelligence.js, validator.js, artifact.js, renderer.js}` and nothing else —
not the runtime-bearing barrel `index.js` (its `validateAIRequest` uses `randomUUID`), not
`knowledge.js`.

## 10. Nouvelles autorités — idéalement aucune

**Zero.** `loop.ts` adds only the compositor's own vocabulary: `LOOP_VALIDATOR_VERSION`
`"f26.1"`, the inert `LOOP_ENGINE_ID` `"kelyos-contract-loop"`, `LOOP_SCHEMA_VERSION`,
`LOOP_STAGES`, `LOOP_STAGE_STATUS`, `LOOP_CONTROL_ACTIONS`, `LOOP_EXECUTION_NATURES`,
`LOOP_ERROR_CODES` (14 codes), the `DevelopmentLoopInput` / `LoopStageRecord` /
`DevelopmentLoopResult` / `LoopIssue` interfaces, and the single pure function
`runDevelopmentLoop`.

No second orchestrator/Governor/Gateway/Validator/IR-root/Context/Artifact/Provenance/hash/
AIRequest/AiResult/BusinessIR/EventStore/ToolRegistry. No re-declared `KelyosIr`/`Provenance`/
`AiResult`/`AIRequest`/`Artifact`/`RenderedArtifact`/`ContextSnapshot`/`IR_TYPES`. No
`*Validator` class. No `loopHash`/`developmentHash`/`hashContent` redefinition. No
scheduler/worker/queue.

## 11. Tests

`tests/unit/foundation-26.test.mjs` — F26-01..F26-46 (§23 asks F26-01..F26-45; one extra
integrity group added, none removed). **52 tests / 46 suites / 52 pass / 0 fail.** Tests
were never reduced to force a PASS. Dynamic proofs include: three IR branches under one
root, traceability read from the validated IR, idempotence (identical `loopId`, byte-identical
result), mid-chain fail-closed (`LOOP_TENANT_MISMATCH` halts before ARTIFACT), STOP vs CANCEL
distinct, fixture honesty (`realInferenceProven`/`external.*` false), poisoned clock/random/fetch
inert, deep-frozen output, and zero runtime consumers.

## 12. Architecture guards

**Added — guard `14ac`**: Development-Loop-compositor purity. Forbids network/fs/env/clock/
random/code-exec/provider/UI/scheduler in `loop.ts`; forbids re-declared authorities, a
`*Validator` class, `loopHash`/`developmentHash`/`hashContent`, `BusinessIR`, `IR_TYPES` and a
parallel runtime; REQUIRES the specific reuse imports; forbids `./index.js`; enforces the
exact import whitelist `[artifact.js, context.js, intelligence.js, renderer.js, validator.js]`;
asserts `realInferenceProven:false` and `nature:"CONTRACT_EXECUTED"`; scans for zero runtime
consumers; verifies the barrel re-export. Architecture suite **28 → 29**.

**Allow-list adjustment (documented, not a weakening)** — fichier → import → raison → invariant:
- **fichier** : `tests/unit/foundation-17.test.mjs` ("validator.ts is reachable ONLY through
  the contracts barrel").
- **import** : `loop.ts` → `./validator.js` (`validateIr`).
- **raison** : the loop is a compositor that must gate the IR stage through the single
  `validateIr` root; the same barrel-only invariant already permits the F19/F20/F21/F22
  composition layers (document/design/graph/artifact) to import `validator.js` — `loop.ts` is
  the F26 composition layer, structurally identical.
- **invariant** : `validator.ts` remains reachable ONLY through the contracts barrel
  externally; the added entry is a same-package sibling composition layer, not a new package
  and not a bypass. The guard's strength is unchanged; only its exact expected set grew by one
  documented member.

## 13. Régression

```text
tsc -b --force : EXIT 0
tests 979 / suites 429 / pass 962 / fail 0 / skipped 17
```

Delta vs F25: **+53 tests** (52 in the F26 file + 1 guard 14ac), **+46 suites**, **+53 pass**,
fail **0** unchanged, skipped **17** unchanged. Zero tests removed, disabled or weakened.

One transient failure during the regression was resolved **correctly**: `foundation-17`'s
`validator.ts` importer allow-list initially rejected the new `loop.ts` consumer; it was fixed
by documenting `loop.ts` in the allow-list (§12), never by weakening the guard.

## 14. Déterminisme

PROVEN. Pure CPU over plain data. Ids derived from `hashContent` of deterministic cores. No
`Date`/`Math.random`/`crypto.randomUUID`/env/hidden state. Poisoned `Date.now`,
`performance.now`, `Math.random` and `fetch` leave the loop byte-identical.

## 15. Idempotence

PROVEN. Same input + same contract versions → identical `loopId` and deep-equal result. The
envelope is rebuilt via `structuredClone` + `deepFreeze`, so repeated calls are stable and
non-aliasing. `loopId = loop_<hashContent(core)[0..16]>` is derived from the stage core, which
excludes nothing non-deterministic.

## 16. Provenance

The single F16 `Provenance` is conserved through every stage that carries one
(IR → Artifact → Rendered → Proof). `createdAt` stays `UNKNOWN` unless the caller supplied it;
provider/model are never invented; the clock is never read. Per-stage provenance is recorded
in `LoopStageRecord` and conserved across artifact→rendered.

## 17. Sécurité

- **no network** — exact import whitelist has no net; poisoned `fetch` inert.
- **no fs/db/env** — no `fs`/`path`/`os`/`env`/`require`/`pg` reference in `loop.ts`.
- **no clock/random** — no `Date`/`random`/`performance`; poisoned globals leave output unchanged.
- **no code-exec** — no `new Function`/`eval`/`child_process`.
- **no provider/gateway bypass** — no `ollama`/`openai`/`11434`/`api_key`/URL; the AI request
  is only correlated, never re-admitted or executed.
- **no new authority** — every reused, none re-declared.
- **no runtime wiring** — zero consumers across governor/runtime/routing/tools/core/services-api/data/security.

## 18. Fail-closed

PROVEN. Each reused authority's refusal is surfaced with a distinct `LOOP_*` code at the
correct path and the chain returns immediately with `artifact:null`/`rendered:null` for that
failure position. No silent progression after a validation failure. The 14 codes:
`LOOP_INPUT_INVALID, LOOP_CORRELATION_MISSING, LOOP_TENANT_MISSING, LOOP_TARGET_TYPE_UNSUPPORTED,
LOOP_CONTROL_INVALID, LOOP_CONTEXT_INVALID, LOOP_TENANT_MISMATCH, LOOP_AI_REQUEST_MISMATCH,
LOOP_AI_RESULT_INVALID, LOOP_IR_INVALID, LOOP_ARTIFACT_INVALID, LOOP_ARTIFACT_TRACE_INCOHERENT,
LOOP_RENDERED_INVALID, LOOP_NOT_SERIALIZABLE`.

## 19. Infrastructure réellement mesurée

**None executed.** F26 exercises only the deterministic in-process composition of contracts.
No provider/model/Figma/STT/TTS/Vision/filesystem/network was invoked; no external measurement
was taken.

## 20. BLOCKED

Real AI inference (a genuine `AiResult` produced by a real model behind the AIGateway/Governor)
is out of F26 scope and remains **BLOCKED**. Nothing BLOCKED was converted to PASS.

## 21. NOT_PROVEN

Real Figma / renderer output bytes · real STT/TTS audio · real Vision · real business
persistence (CRM/ERP/Production writes) · real end-to-end governed execution driving provider
+ tools + observation.

## 22. UNKNOWN

Fixture `provider`/`model`/`createdAt`/`confidence` stay `UNKNOWN`/`null` — never invented.
The CONTEXT / AI_REQUEST / AI_RESULT stages are `NOT_PROVIDED` when the caller supplies none
(honest absence, never a fabricated run).

## 23. Legacy integrity

`OS2/OS2` untouched. The legacy `OS2/.env` SHA256 was re-measured **after** all F26 edits:

```text
C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C
```

Identical to the pre-F26 baseline.

## 24. Fichiers modifiés / créés

Created: `loop.ts`, `foundation-26.test.mjs`, this report, the JSON.
Modified: `index.ts` (barrel), `architecture.test.mjs` (guard 14ac), `foundation-17.test.mjs`
(validator importer allow-list).
Untouched: `OS2/OS2`, all runtime packages, `services/api`, and every prior authority module
(intelligence, validator, context, knowledge, document, design, graph, artifact, renderer,
voice, business).

## 25. Dépendances

**Zero** new npm dependency. `loop.ts` imports only the five sibling contracts modules;
`node:crypto` is reached transitively through the reused `context.ts` `hashContent`, never
directly by `loop.ts`.

## 26. Limites

The loop is a compositor at the CONTRACT level only. It correlates an AI request but does not
validate/admit/execute it; it consumes a fixture `AiResult` without proving inference; it
produces a reference `RenderedArtifact`, not real Figma/HTML/SVG/Mermaid output. A concrete
honest note: `buildArtifact` does **not** restrict `sourceIrType` to
`ARTIFACT_SOURCE_IR_TYPES`, so a valid-IR/valid-type chain will not fail at ARTIFACT — the
reliable mid-chain fail-closed demonstration is a cross-tenant CONTEXT (`LOOP_TENANT_MISMATCH`),
which F26-39 uses honestly.

## 27. Risques résiduels

- A future phase could be tempted to promote a `CONTRACT_EXECUTED` fixture into a claimed
  `REAL_EXTERNAL_EXECUTION` — mitigated by the compile-time literal `false` fields and guard 14ac.
- The loop correlates but does not authorize: real permission/governor gating remains the
  runtime's job and is NOT_PROVEN here.
- The `validator.ts` importer allow-list grows with each composition layer — acceptable and
  documented, still barrel-only externally.

## 28. Conclusion

FOUNDATION-26 proves the precise §33 claim: the F16..F25 foundations **compose**, through one
deterministic compositor named `runDevelopmentLoop`, into a coherent, governed, traceable,
validated development chain at the CONTRACT level, WITHOUT any parallel authority and WITHOUT
falsifying real infrastructure capability. The barrel, the architecture guards, the full
regression and the legacy hash all confirm it.

## 29. STOP

```text
STOP = TRUE
FOUNDATION-27 = NOT STARTED
```

Aucune FOUNDATION-27 ne doit être commencée.
