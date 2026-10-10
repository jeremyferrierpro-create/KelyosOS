# FOUNDATION-50 — SECOND GOVERNED VERTICAL SLICE RUNTIME PROOF

## 1. Executive Summary

FOUNDATION-50 lands and proves a genuine **second governed vertical capability** —
`DOCUMENT` — running **end-to-end on the EXISTING generic authorities**, fully
**independent of PROJECT**, with **no new authority** and **no PROJECT leakage**
into the generic plane.

The DOCUMENT slice drives real PDF bytes through: input → DOCUMENT IR (the F19
deterministic `extractDocument`) → the single `validateIr`/`validateDocumentIr` →
Governor/Risk → a real human `ApprovalStore` gate → the single F22 `buildArtifact`
→ the single F23 `renderArtifact`/`validateRenderedArtifact` → served rendered
output → the reused `ExecutionProof`. Every link is executed over the **real HTTP
backend on the memory store**; nothing is mocked. Deterministic: **no LLM** on this
path.

Result: **VERDICT A — SECOND VERTICAL RUNTIME PROVEN.** tsc PASS, guards **33/33**
(32 evolved/strengthened + 1 new), S1–S7 **7/7**, full suite **1283 / 0 fail / 47
skip** (0 regressions vs F49). `POSTGRES = BLOCKED` (unchanged). **STOP = TRUE.**

## 2. Central Question

> Is a second governed KelyOS capability genuinely runtime-proven end-to-end,
> independently of PROJECT, using the existing generic authorities, with no second
> authority and no PROJECT leakage?

## 3. Central Answer

**YES — SECOND VERTICAL RUNTIME PROVEN.** DOCUMENT traverses the entire governed
chain on the reused authorities; a separate slice module consumes them without
forking any authority, references no PROJECT symbol, and its output is served and
proofed with a coherent lineage. Proven by real execution + real tests, not asserted.

## 4. Scope

IN scope: one minimal, real DOCUMENT vertical slice (create → validate → render →
serve → proof) reusing existing authorities; its HTTP routes; the guard evolution;
mandatory S1–S7 tests; regression vs F49.

OUT of scope (untouched): a second authority, CRM/ERP, LLM, React/Vite, a browser
UI (unnecessary for backend proof), PostgreSQL durability (F42), a generic
vertical-slice abstraction.

## 5. Previous Foundation Audit (F40→F49)

- F16/F17: single `KelyosIr` root + `validateIr` (additive payloads per irType).
- F18: single `hashContent` authority.
- F19: real deterministic `extractDocument` (bytes → DOCUMENT IR), `validateDocumentIr`.
- F22/F23: single `buildArtifact` / `renderArtifact`+`validateRenderedArtifact`;
  `ARTIFACT_SOURCE_IR_TYPES` already includes `DOCUMENT`.
- F41/F46: PROJECT vertical slice = the FIRST sanctioned runtime consumer of the
  artifact/renderer planes; renderer wired load-bearing (F46).
- F44/F45: real browser proof pattern + governed LLM proposal (not needed here).
- F48/F49: reuse-boundary audit → **SECOND-SLICE READY = YES** (generic, PROJECT-free).

Verified against source, not report claims: `extractDocument` returns an
`UNVALIDATED` DOCUMENT IR with a content-derived `doc_<hash16>` id; the PROJECT
slice is the sole artifact/renderer consumer; `sanitizeForLog` redacts `*Hash`.

## 6. Capability Selection

`DOCUMENT` (preferred by §4). It is a REAL capability, not a disguised PROJECT: it
carries its own payload semantics (pages → blocks → TEXT elements, `sourceFormat`,
`sourceHash`, `pageCount`) and its own deterministic extractor (F19). The slice
renders a DOCUMENT-shaped projection (per-page text), never the PROJECT spec
serializer. No artificial business semantics were invented → no BLOCKED condition.

## 7. Architecture

```
PDF bytes (base64) → extractAndFinalize(extractDocument + validateDocumentIr→VALIDATED)
  → createDocument: governed draft run (RunRegistry, L4_HUMAN_APPROVAL) + PENDING
    approval (ApprovalStore) → VALIDATION_REQUIRED
  → validateDocument(APPROVED): approvals.resolve → operator.execute(document.materialize)
    → buildDocumentArtifact: validateDocumentIr → buildArtifact(F22, DOCUMENT, sourceIrType DOCUMENT)
      → renderArtifact(F23) → validateRenderedArtifact → MaterializedDocument (rendered_<hash>)
    → run.result → runs.complete → proofFrom (run + events → ExecutionProof)
  → getDocumentArtifact: serves F23-bound markdown/html behind a `rendered_` gate
```

## 8. Existing Authorities Reused (no new authority)

| Authority | Reused via | New parallel? |
|---|---|---|
| IR root / validator | `validateIr` (composed by `validateDocumentIr`) | NO |
| Document extractor | `@kelyos/core extractDocument` | NO |
| Hash | `hashContent` (via artifact/renderer) | NO |
| Governance | `RiskLevel`/`classifyRisk`/Governor | NO |
| Approval | `ApprovalStore` request/resolve/status | NO |
| Tool plane | `ToolRegistry.register` + `ToolPlaneOperator` | NO |
| Artifact F22 | `buildArtifact` | NO |
| Renderer F23 | `renderArtifact`/`validateRenderedArtifact` | NO |
| Persistence | `DataStorePort` (memory backend) | NO |
| Proof | reused `ExecutionProof` type | NO |
| HTTP | existing `server.ts` (added routes) | NO |

Guard **14ag** asserts this mechanically (no `new <Authority>`, no re-declared
validator/builder/renderer/root, single registry/executor/operator/server).

## 9. New Code

- `services/api/src/document-vertical.ts` (new) — the second vertical slice.
- `services/api/src/server.ts` — imports, `registerDocumentTool(registry)`,
  `documentDeps`, 4 `/api/documents` routes, `documentSliceStatus`.
- `services/api/tsconfig.json` — added `packages/core` project reference (wiring so
  the API can import `extractDocument`; not an authority).
- `tests/unit/architecture.test.mjs` — evolved 14v/14y/14z; added 14ag.
- `tests/integration/foundation-50-second-vertical.test.mjs` — S1–S7.

Abstraction discipline (§19): `proofFrom` is **kept module-private and duplicated**
in the DOCUMENT slice (not extracted) — a second consumer does not by itself justify
a generic proof/serving abstraction; the same holds for the DOCUMENT markdown/HTML
serializer (DOCUMENT-shaped, kept local, not shared with PROJECT).

## 10. Governance

`document.materialize` is a `SENSITIVE`, `requiresApproval:true`, `deterministic`
tool registered on the existing registry; execution goes ONLY through the injected
`ToolPlaneOperator`. No permission logic bypasses the Governor. Classification:
**IMPLEMENTED / PROVEN** (guard 14ag + S1 show the gate).

## 11. Approval

Real human-in-the-loop: create → `PENDING` (`VALIDATION_REQUIRED`); APPROVED →
resolve + materialize; DENIED → resolve REJECTED + `runs.fail`. S1 (approve) and
S3 (reject) prove both branches. No terminal state is fabricated client-side.
Classification: **PROVEN**.

## 12. Artifact (F22)

Produced ONLY through `buildArtifact` (artifactType `DOCUMENT`). Verified:
`artifact.sourceIrId === ir.irId` and `artifact.sourceIrType === "DOCUMENT"` (S2).
No `DocumentArtifactBuilder`/`CapabilityArtifact` exists (guard 14ag). **PROVEN**.

## 13. Renderer (F23) — load-bearing

`renderArtifact` + `validateRenderedArtifact` bind the served representation. Serving
fails closed unless a real `rendered_` id is present. S4 proves the dependency: the
builder emits `rendered_<hash>` via F23, and serving is unlocked ONLY after a real
render. No `documentRenderer`. **PROVEN**.

## 14. Serving

Routes added to the existing server (no second server). Serves the actual
`Artifact → Renderer → rendered output` with MIME `text/markdown` / `text/html`,
`x-content-type-options: nosniff`, `cache-control: no-store`. Identity/provenance
checked via the `rendered_` gate; XSS escaped; tenant-gated by `DataStorePort`.
**PROVEN** (S1/S4/S6).

## 15. ExecutionProof

Generated by the reused read-model from `RunRegistry` + `EventStore`. Demonstrated:
`proof.runId === executionRunId` and `proof.status === "COMPLETED"`, `proof.toolId
=== "document.materialize"`, `proof.result.renderedArtifactId` (`rendered_…`),
`proof.result.sourceIrId`, `proof.result.sourceIrType === "DOCUMENT"`,
`proof.result.rendererId/version` (S1/S2). Full hashes are redacted by the HTTP
boundary and verified directly at the builder (S2). **PROVEN**.

## 16. Security

- XSS: script-bearing extracted text is HTML-escaped (`&lt;script&gt;`), never raw (S6).
- Traversal/unknown id: fail-closed 404 (S6).
- Tenant isolation: cross-tenant read/serve/validate denied (S6).
- Unauthorized validation: actor required (403); invalid IR → 400 (S6).
**TESTED**.

## 17. Browser Proof

NOT created — the capability is fully proven over the real HTTP backend (F50 §13:
"Si le browser n'est pas nécessaire ... ne pas créer de UI inutile"). Classification:
**NOT IN SCOPE**.

## 18. Persistence Boundary

Memory backend only; reconstruction is verified on persisted runtime data (S5).
**POSTGRES = BLOCKED** (F42 not resolved). A memory proof is NOT labeled durable.

## 19. PROJECT Isolation

`document-vertical.ts` references **no** PROJECT symbol in code (only comments state
the independence). Guard 14ag + S7 enforce it. The generic contracts remain
PROJECT-free (F48/F49). Classification: **PROVEN**.

## 20. Tests

`tests/integration/foundation-50-second-vertical.test.mjs`: S1 positive E2E, S2
lineage (+ rendered-hash binding), S3 rejection, S4 renderer dependency, S5
reload/reconstruction, S6 security, S7 PROJECT isolation → **7/7 pass**, real server,
no mock/fake/waitForTimeout/page.route.

## 21. Regression (vs F49)

| Metric | F49 baseline | F50 | Δ |
|---|---|---|---|
| tests | 1275 | 1283 | +8 (7 S + 1 guard 14ag) |
| suites | 542 | 543 | +1 (new F50 file) |
| pass | 1228 | 1236 | +8 |
| fail | 0 | 0 | 0 |
| skip | 47 | 47 | 0 (none fabricated) |

tsc PASS. Guards 33/33. 0 regressions, 0 failures, 0 newly-fabricated skips.

## 22. Evidence Matrix

| Property | Status | Evidence |
|---|---|---|
| second capability exists | PROVEN | document-vertical.ts + S1–S7 |
| single IR root | PROVEN | validateDocumentIr composes validateIr; guard 14v/14ag |
| validateIr | PROVEN | S1 IR passes; no second validator (14ag) |
| governance | PROVEN | SENSITIVE tool via Operator; guard 14ag |
| approval | PROVEN | S1 approve / S3 reject real transitions |
| artifact F22 | PROVEN | S2 sourceIrType DOCUMENT via buildArtifact |
| renderer F23 | PROVEN | S4 rendered_ gate; renderArtifact reused |
| rendered output | PROVEN | S2 rendered_<hash> bound to hash |
| serving | PROVEN | S1/S4/S6 real HTTP served + MIME |
| ExecutionProof | PROVEN | S1/S2 runId===executionRunId + result fields |
| lineage | PROVEN | S2 IR→Artifact→Rendered→Proof conserved |
| rejection | PROVEN | S3 no artifact/render/proof, serve 409 |
| security | TESTED | S6 XSS/traversal/tenant/actor |
| PROJECT isolation | PROVEN | guard 14ag + S7 |
| browser runtime | NOT IN SCOPE | backend proof sufficient (F50 §13) |
| persistence | PROVEN (memory) | S5 reload reconstruct |
| PostgreSQL | BLOCKED | F42 unresolved |

## 23. Guard Evolution (§18, justified)

- **14v** document plane: `consumers == []` → exactly `[document-vertical.ts]` +
  must reuse `validateDocumentIr` + `extractDocument`, no second authority. This is
  the "future phase explicitly introduces it" its own comment anticipated.
- **14y** artifact plane: single consumer → **closed two-consumer allowlist**
  `[document-vertical.ts, project-vertical.ts]`; a third consumer still fails.
- **14z** renderer plane: same two-consumer allowlist; EVERY consumer must reuse the
  single F23 `renderArtifact`+`validateRenderedArtifact` and not re-declare it.
- **14af** PROJECT plane: UNCHANGED — still `[project-vertical.ts]` (DOCUMENT adds no
  PROJECT consumer: direct isolation proof).
- **14ag** NEW: DOCUMENT slice purity + PROJECT isolation + reuse + single server.
No guard was widened to "anything"; each stays a closed allowlist.

## 24. Final Verdict

**VERDICT A — SECOND VERTICAL RUNTIME PROVEN.** A real, PROJECT-independent
DOCUMENT capability runs end-to-end on the existing authorities with no second
authority, no PROJECT leakage, coherent lineage + proof, honest rejection, a
load-bearing renderer, secure serving, and reload reconstruction — all tests green,
zero regressions. `POSTGRES = BLOCKED` is the single honest boundary and does not
void the memory-runtime proof.

## 25. STOP

**STOP = TRUE.** FOUNDATION-51 is NOT started. No CRM/ERP/Voice/Agents/Figma/React/
PC-control/self-evolution/PostgreSQL introduced.
