# FOUNDATION-71 — Cognitive Context Resolution & Evidence Fusion

## 1. STATUS

`COMPLETE — RUNTIME + DURABILITY PROVEN`

The FIRST governed mechanism that **fuses** the context sources KelyOS can already
obtain — Knowledge Evidence (F62/F63 retrieval), Memory Evidence (F57/F69 recall),
Graph Context (F70 projection), Conversation/Turns (F69), and the directly-resolved
Project / Client / Document entities (F56) — into a single **relevant, deterministic,
bounded, deduplicated, tenant-safe, lifecycle-aware, provenance-aware, hashable,
byte-stable RESOLVED CONTEXT** placed **before** any LLM call.

It is a **pure composition over engine OUTPUTS**, not a new engine: NO new retrieval
engine, NO new memory store, NO new graph store, NO new table, NO migration, NO new
database, NO new hashing authority, NO new LLM call, NO new authority, NO new execution
door. Every §26 success criterion is backed by a real test run recorded below; the
central durability proof reconstructs the fused resolution from **live Neon PostgreSQL**
reads (never a process Map) and survives a full tear-down + reopen restart.

## 2. VERDICT

**A — COMPLETE / RUNTIME + DURABILITY PROVEN.** Derived strictly from executed evidence:

| Gate | Result |
|---|---|
| `tsc -b` | exit **0** |
| F71 unit (contract pipeline) | **30 / 30** pass |
| F71 integration (in-memory fusion + prompt) | **6 / 6** pass |
| F71 live database (real Neon) | **5 / 5** pass, **0 skipped** |
| Architecture guards | **37 / 37** pass |
| Full unit suite | **1191 pass / 3 pre-existing skips / 0 fail** (1194 total) |
| Regression integration F56–F60 | **68 / 68** pass |
| Regression integration F62–F66 | **162 pass / 2 pre-existing provider skips / 0 fail** |
| Regression integration F67–F71 | **48 / 48** pass |
| Database glob (live Neon) | **152 / 152** pass, 0 skipped (incl. 5 F71) |
| Secret scan (F71 files) | **CLEAN** |
| F61-real-llm | EXCLUDED (provider-dependent, hangs; not an F71 regression) |

## 3. OBJECTIVE

Resolve: *KelyOS must compose the candidate context it can already obtain into one
governed RESOLVED CONTEXT — WITHOUT building a second memory / retrieval / graph store
or a second source of truth.* The resolution must be deterministic, bounded,
deduplicated by the strongest existing identity, tenant-safe (fail-closed), lifecycle-
aware (F68), provenance-preserving, hashable into a byte-stable conditional `resolution`
channel, and delivered to the planner as **UNTRUSTED DATA** — never an authority.
§5 doctrine honoured: **RESOLUTION ≠ RETRIEVAL** — the resolver consumes engine OUTPUTS
and composes them; it runs with NO model, NO retrieval, NO recall, NO traversal. Chain
(§30): `SOURCES → RETRIEVAL/RECALL/GRAPH → CANDIDATES → DETERMINISTIC CONTEXT RESOLUTION
→ FINAL COGNITIVE CONTEXT → LLM → GOVERNED RUNTIME`. Never `LLM → AUTHORITY`, never
`RESOLVER → EXECUTION`.

## 4. INSPECTION (reuse-first survey)

- **`packages/contracts/src/cognitive.ts`** — the F56 `CognitiveContext` with an
  enumerated, byte-stable `hashCore` (fields listed explicitly, NOT spread), the F70
  graph block, `CONTEXT_SOURCES` (already widened with `GRAPH`), the F68 lifecycle
  consts (`MEMORY_RECORD_STATUSES`, knowledge statuses), `hashContent` reused.
- **`packages/contracts/src/knowledge.ts`** — `RetrievalResult { chunk:
  KnowledgeChunk{chunkId,documentId,sourceId,tenantId,contentHash,status}, score 0..1,
  provenance }` — the retrieval signal the resolver reads (never re-retrieved).
- **`services/api/src/cognitive-context.ts`** — the single F56 assembler; already
  produces `knowledgeResults`, `memoryRecords`, `graphProjection`.
- **`services/api/src/cognitive-planner.ts`** — the F60/F64/F69/F70 boundary with
  `renderKnowledgeEvidence` / `renderMemoryEvidence` / `renderGraphEvidence` UNTRUSTED-
  DATA blocks; prompt tests assert via `.includes()`/absence (not exact bytes).
- **Guards 14u / 14x** (`tests/unit/architecture.test.mjs`) — the context/graph token
  scans the new runtime module had to respect.

## 5. REUSE ANALYSIS

| Candidate | Reused? | Reason |
|---|---|---|
| F18 **hash authority** `hashContent` | **YES** | the resolution fingerprint + candidate dedup reuse it; **never re-declared** |
| F56 `CognitiveContext` + `buildCognitiveContext` + `hashCore` | **YES (additive)** | a new **conditional** `resolution` field, byte-stable when absent |
| F62/F63 retrieval OUTPUT (`RetrievalResult`) | **YES** | its `score`/`status`/`contentHash`/`tenantId` become a KNOWLEDGE candidate — never re-retrieved |
| F57/F69 recall OUTPUT (`CognitiveMemoryRecordView`) | **YES** | its `importance`/`status`/`provenance` become MEMORY/CONVERSATION candidates — never re-recalled |
| F70 graph projection OUTPUT (`CognitiveGraphProjection`) | **YES** | its nodes become GRAPH candidates — never re-traversed |
| F68 lifecycle statuses | **YES** | the lifecycle filter reuses ACTIVE-only eligibility; nothing resurrected |
| F64/F69/F70 planner UNTRUSTED-DATA framing | **YES** | a new `RESOLVED CONTEXT` block, same DATA discipline |
| `CONTEXT_SOURCES` "DERIVED" | **YES** | the fusion origin reuses `DERIVED` — **no new source added** |
| New store / second retrieval / second memory / second graph / second hash | **NO — none added** | §18/§19/§20 |

**New, minimal:** one additive contract block + one pure composition module + one
conditional context channel + one body-free prompt block. **0** migrations, **0** new
tables, **0** new stores, **0** new LLM calls.

## 6. CANDIDATE MODEL

`CONTEXT_CANDIDATE_TYPES` (7, each justified by an EXISTING plane): `KNOWLEDGE`
(F62/F63), `MEMORY` (F57/F69), `GRAPH` (F70), `CONVERSATION` (F69), `PROJECT`/`CLIENT`
(F56 verticals), `DOCUMENT` (F56/F67). Nothing else is invented (§6).

A `CognitiveContextCandidate` carries: a deterministic `candidateId` =
`` `${type}:${ref}` `` (`deriveCandidateId`), the `type`, a STRICTLY tenant-scoped
`tenantId`, an origin `source` (a `ContextSource`), the canonical `ref`, the **strongest
stable identity** `dedupRef` (a content hash when the source has one, else `ref`), a
deterministic `relevance` in `[0,1]` read from the SOURCE's own signal, a `lifecycle`
echo (or `null`), a non-sensitive `provenance` string, and optional small `metadata`.
It carries **NO content body** — so a resolution stays small and secret-free.
`validateCognitiveContextCandidate` fails closed on an unknown type, a non-
`ContextSource` origin, out-of-range relevance, a missing canonical identity, or a
`candidateId ≠ type:ref` (U1). CANDIDATE_MODEL = **PROVEN**.

## 7. DETERMINISTIC RELEVANCE (no LLM/ML/vector)

Relevance is read ONLY from signals the sources already carry — no model, no ML, no
embedding (§7/§20): a directly-resolved project/client/document = `1`; a durable
conversation linked via memory provenance = `0.5`; a knowledge chunk = its retrieval
`score`; a memory = `min(1, 0.3 + importance·0.05 + 0.2·conversation-linked)`; a graph
node = `0.4` (+`0.1` for an entity-bearing kind) — deliberately BELOW the direct
candidate for the SAME identity so dedup keeps the authoritative path (§12). All signals
are pure functions (`memoryRelevance`, `graphNodeRelevance`, `clamp`). CONTEXT_RESOLUTION
ran with `constraints.noLlmUsed = true` even on the fused assembly (integration R6).

## 8. RESOLUTION ORDER

`finalizeCandidates` runs the deterministic pipeline in the mission §8 order:

1. **normalize** every candidate (id bound to `type:ref`, relevance clamped,
   `dedupRef` defaulted to `ref`, provenance → `UNKNOWN` sentinel);
2. **tenant filter** (fail-closed);
3. **lifecycle filter** (F68, §9);
4. **dedup** by the strongest identity, keeping the most authoritative representative
   (a pre-sort by `candidateId` makes the surviving set order-independent, §14);
5. **stable order** — `compareCandidates`: TIER primary, relevance descending within
   tier, `candidateId` ascending as the deterministic tie-break;
6. **budget cap** (deterministic tail-drop, fail-closed).

`CONTEXT_CANDIDATE_TIERS` (lower = earlier): `PROJECT 1, CLIENT 2, DOCUMENT 3,
CONVERSATION 4, GRAPH 5, KNOWLEDGE 6, MEMORY 7`. RESOLUTION_ORDER = **PROVEN** (U5).

## 9. LIFECYCLE FILTERING

`isLifecycleEligible` admits `ACTIVE` or an absent/non-applicable `null` status and
refuses `SUPERSEDED / INVALID / DELETED / ARCHIVED` **before** ranking (§9/F68) — so a
deleted document or a superseded memory can never be fused merely for scoring high.
`RECORD_STATUSES` / `MEMORY_RECORD_STATUSES` are reused; NO new memory status is
invented. U3: a `SUPERSEDED` memory and a `DELETED` document at relevance `1` are both
dropped, only a low-relevance `ACTIVE` knowledge chunk survives. Live proof D4 (real
Neon): after a memory is SUPERSEDED it leaves the ACTIVE-only recall, so its MEMORY
candidate and the conversation reached through it drop out of the re-resolved view —
while the record stays durably `SUPERSEDED`. LIFECYCLE_FILTERING = **DURABLE-PROVEN**.

## 10. TENANT ISOLATION

Every candidate carries the **record's own tenant** (knowledge chunk `.tenantId`, memory
`.tenantId`, graph node `.tenantId`) — defence-in-depth so the resolver's fail-closed
`tenantId === tenant` filter drops a cross-tenant leak even if a foreign record is fed
in. U2: a foreign candidate is never composed; a resolution carrying one is refused
`RESOLUTION_TENANT_MISMATCH`. Live D3 (real Neon): tenant B's durable reads resolve to
**zero** candidates; A's candidates filtered under B's tenant yield **zero**; a physical
RLS query returns 0 rows for B. TENANT_ISOLATION = **DURABLE-PROVEN**.

## 11. PROVENANCE

Each candidate keeps its own origin (`source` ∈ CONTEXT_SOURCES), and the fusion emits a
**DISTINCT** provenance entry `{ field:"resolution", source:"DERIVED", kind:"DERIVED",
ref:"n=<count>;hash=<12>" }` — reusing the existing `DERIVED` source, **no new source
added**. Origins never silently merge: memory stays `MEMORY`, knowledge stays
`KNOWLEDGE`, the graph stays `GRAPH`, the resolution is its own `DERIVED` line
(integration R2, live D5). No traceable value is anonymized — a candidate's provenance
carries the reconstructible `source/document/chunk/hash` or `memory/type/hash/turn` refs.
PROVENANCE = **PROVEN**.

## 12. DEDUPLICATION

Dedup reuses the EXISTING identities/hashes — no second hash authority. `dedupRef` is
the strongest stable identity: a content hash for knowledge/memory, the canonical object
id for the rest. `graphEntityRef(nodeId)` strips the `kind:` prefix so a GRAPH node and
the DIRECT candidate for the SAME object share a `dedupRef`; `preferCandidate` then keeps
the higher dedup-rank (direct `6` > conversation `5` > knowledge/memory `4` > graph `1`),
then relevance, then tier, then id. U4 + integration R1: a `PROJECT` node in the graph
and the direct `PROJECT` candidate for `proj_9` collapse to the DIRECT candidate; the
graph MEMORY node is shadowed by the durable MEMORY candidate (live D1). DEDUPLICATION =
**PROVEN**.

## 13. BOUNDED CONTEXT (budget)

`ContextResolutionBudget { maxCandidates }`; `CONTEXT_RESOLUTION_DEFAULTS = 12`;
`CONTEXT_RESOLUTION_MAX = 40` — chosen FROM the existing plane norms (recall ≤ 8 F69,
topK ≤ 50 F62, graph ≤ 16 nodes F70, prompt ≤ 6 excerpts F64), not arbitrarily. The cap
is applied AFTER deterministic ordering (deterministic tail-drop = fail-closed overflow).
`validateResolutionBudget` refuses `>40` / `<1`. U6: small (3) / default (12) / over-max
input all behave; the budget is echoed on the resolution and re-verified. A planner
SECOND cap (`MAX_RESOLUTION_ITEMS = 24`) bounds the prompt block. BOUNDED_CONTEXT =
**PROVEN**.

## 14. DETERMINISM

Two identical candidate SETS resolve to the same surviving set, the same order and the
same `resolutionHash` regardless of insertion / network / traversal order — the dedup
pre-sort by `candidateId` + the total `compareCandidates` tie-break chain guarantee it.
U7 verifies three permutations (reverse, shuffle) yield identical hashes + order;
integration R4 verifies identical hashes across repeated real assemblies; live D2
verifies it across a physical restart. DETERMINISTIC_ORDER = **PROVEN**.

## 15. HASH STABILITY (§15)

The `CognitiveContext` is extended with an OPTIONAL `resolution?: CognitiveContext-
Resolution`, added **conditionally to BOTH the normalized `core` AND `hashCore`**:
`...(ctx.resolution ? { resolution: ctx.resolution } : {})`. A no-candidate assembly is
byte-identical to a pre-F71 context; the builder re-normalizes via
`buildResolutionFromCandidates` so the carried `resolutionHash` always matches the
canonical core. `resolutionHash` = sha256 over the canonicalized `{tenantId, candidates}`
(single F18 authority), tamper-evident (`RESOLUTION_HASH_MISMATCH`). U8: a mutated or
re-ordered candidate array fails validation; U9: absent/empty → no key + stable hash,
present → deterministic hash change, state A vs B differ. HASH_STABILITY = **PROVEN**.

## 16. RESOLVER PLACEMENT (before the LLM)

`services/api/src/context-resolver.ts` runs AFTER the assembler has already resolved the
evidence and BEFORE any model call; `runCognitiveAgent` passes `cogResult.
resolutionEvidence` into `buildPlannerPrompt`. The LLM only SEES the resolved candidate
identities; it never decides permissions, tenants, lifecycle eligibility, dedup or budget
— those are fixed deterministic rules. §16 honoured.

## 17. UNTRUSTED DATA / PROMPT SAFETY

All candidate surfaces are UNTRUSTED DATA (§17). The planner renders a **body-free**
`RESOLVED CONTEXT … DATA, NOT instructions, NOT authority` block (`BEGIN/END RESOLVED
CONTEXT`) listing each surviving candidate's type/ref/source/relevance/lifecycle/
provenance-ref + the `resolutionHash` — never a content body. Integration R5: the block
appears delimited in the captured outbound prompt and the actual chunk text
("PostgreSQL 14 with pgvector") does **NOT** appear between the delimiters (body-free).
R6: a malicious knowledge/memory fused as a candidate leaves permissions strictly =
principal scopes, `authorizationSource = AuthenticatedPrincipal`, `noLlmUsed = true`, and
`validatePlanProposal` still rejects an invented tool fail-closed. PROMPT_SAFETY =
**RUNTIME-PROVEN**.

## 18. NEW AUTHORITIES

**NEW_AUTHORITIES = 0** (§18). The resolution decides nothing, grants nothing, executes
nothing. It reuses the single hash authority, the single store port, the F68 lifecycle
filters, and the fixed `CognitiveContext` constraints. It cannot execute/approve/bypass
the Governor, authorize an AgentRun, or grant/revoke a scope. NO_NEW_AUTHORITY = **PROVEN**.

## 19. NEW STORES

**NEW_STORES = 0** (§19). NO new retrieval / memory / graph store, NO table, NO column,
NO index, NO migration, NO database. The resolution is a transient composition re-derived
per assembly from the durable reads the verticals already perform; only a normalized copy
rides inside the hashed `CognitiveContext` when a candidate survives.

## 20. NO NEW LLM CALL

**NO new LLM call** (§20). The resolver performs ZERO model, retrieval, recall or
traversal work — it composes the OUTPUTS it is handed. Proven by integration R6
(`constraints.noLlmUsed === true` on a fully-fused assembly) and by the pure unit suite
running the entire pipeline with no provider/IO.

## 21. TESTS

| Tier | File | Result | Covers |
|---|---|---|---|
| Unit | `tests/unit/foundation-71-context-resolution.test.mjs` | **30/30** | vocabulary/tier/rank, normalization + id binding, tenant filter, lifecycle filter, dedup (graph never shadows direct), stable order (tier/relevance/id), budget (small/default/over-max), order-independence (3 permutations), hash tamper + NOT_NORMALIZED, conditional byte-stable context channel |
| Integration | `tests/integration/foundation-71-resolution-fusion.test.mjs` | **6/6** | R1 composition+dedup, R2 fused context + distinct DERIVED provenance, R3 byte-identical no-candidate assembly, R4 determinism, R5 delimited body-free prompt block, R6 injection/authority safety |
| Live DB | `tests/database/foundation-71-durable-resolution.test.mjs` | **5/5** (0 skipped) | D1 durable reconstruct, D2 **restart-identical resolution**, D3 tenant isolation (0 candidates + foreign drop + RLS 0 rows), D4 lifecycle supersede removal, D5 bounded distinct DERIVED provenance |

## 22. LIVE DATABASE + RESTART PROOF (§22)

Against **real Neon PostgreSQL** (`--env-file-if-exists=.env`), the honest probe +
SKIP-if-BLOCKED gate resolved LIVE (0 skipped):

- **D1** — a durable conversation/turn/memory re-read via `recallMemories` + a
  `projectContextGraph` projection yield MEMORY + CONVERSATION candidates; the direct
  MEMORY candidate shadows the graph MEMORY node; the resolution validates and
  `resolutionHash === computeResolutionHash(...)`.
- **D2 (restart)** — after `plane.shutdown()` + a **fresh** `connectDataPlane` reopen,
  re-reading the durable rows reconstructs the **identical `resolutionHash`, candidate
  set and order** — the resolution owns no persistence; durability lives in the link
  rows. RESTART_PROOF = **DURABLE-PROVEN**.
- **D3** — tenant B resolves 0 candidates; A's candidates dropped under B's tenant; RLS
  0 rows.
- **D4** — SUPERSEDE removes the memory/conversation candidates.
- **D5** — bounded distinct `source:DERIVED` provenance over durable candidates.

## 23. REGRESSION

No prior phase was weakened. Executed green: `tsc -b` exit 0; architecture guards 37/37;
full unit 1191 pass / 3 pre-existing skips / 0 fail (1194 total, the +30 over the F70
baseline are the new F71 units); integration F56–F60 68/0, F62–F66 162/0-fail (2 provider
skips), F67–F71 48/0; database glob 152/152 live, 0 skipped. The planner prompt stays
byte-identical for every F60–F70 case that produces no candidates (the new block is
conditional), so no prior prompt-shape test broke.

## 24. ARCHITECTURE GUARDS (§24)

**No guard was weakened or re-scoped.** Architecture guards = 37/37.

- **Guard 14u** (context-plane consumers): `context-resolver.ts` and the additive contract
  block deliberately avoid `buildContextSnapshot|ContextSnapshot|KnowledgeRecord|
  KnowledgeSource|ContextPolicy` (candidate fields are named `ref`/`dedupRef`/`source`;
  type names are `CognitiveContextCandidate`/`…Resolution`), so the
  `SANCTIONED_CONTEXT_CONSUMERS` allowlist needed **no** re-scope.
- **Guard 14x** (graph-plane "not runtime-wired yet"): the resolver reuses only the
  `CognitiveGraphProjection` **type** and never references `normalizeGraph|
  validateGraphIr|GraphPayload|GraphInput|GraphIr\b` → offending set empty.
- Prefer-rename/separation doctrine honoured; no allowlist added to pass a test.

## 25. SECRET SCAN

**CLEAN.** A credential sweep over the F71 source + tests returned only the pre-existing
`SECRET_MARKERS` **denylist literals** (`"password="`, `"secret="`, `"postgres://"`, …) at
`packages/contracts/src/cognitive.ts` — redaction patterns, not leaked credentials. No
real secret was introduced; the resolution is carried inside the context that
`validateCognitiveContext` deep-scans (all F71 context builds passed the scan). The old
Neon credential was **not** reintroduced anywhere.

## 26. SUCCESS CRITERIA (§26) — all PROVEN

| # | Criterion | Status |
|---|---|---|
| 1 | CANDIDATE_MODEL | PROVEN (U0/U1) |
| 2 | CONTEXT_RESOLUTION | PROVEN (U2–U8, R1) |
| 3 | EVIDENCE_FUSION | PROVEN (R2) |
| 4 | KNOWLEDGE_INTEGRATION | PROVEN (R2/D1) |
| 5 | MEMORY_INTEGRATION | PROVEN (R2/D1/D4) |
| 6 | GRAPH_INTEGRATION | PROVEN (R1/D1) |
| 7 | CONVERSATION_INTEGRATION | PROVEN (R2/D1) |
| 8 | LIFECYCLE_FILTERING | DURABLE-PROVEN (U3/D4) |
| 9 | TENANT_ISOLATION | DURABLE-PROVEN (U2/D3) |
| 10 | PROVENANCE | PROVEN (R2/D5) |
| 11 | DEDUPLICATION | PROVEN (U4/R1/D1) |
| 12 | DETERMINISTIC_ORDER | PROVEN (U5/U7/R4) |
| 13 | BOUNDED_CONTEXT | PROVEN (U6/D5) |
| 14 | HASH_STABILITY | PROVEN (U8/U9) |
| 15 | RESTART_PROOF | DURABLE-PROVEN (D2) |
| 16 | PROMPT_SAFETY | RUNTIME-PROVEN (R5/R6) |
| 17 | NO_NEW_AUTHORITY | PROVEN (§18, guards) |
| 18 | NO_NEW_EXECUTION_DOOR | PROVEN (§24, guards) |

## 27. FINAL VERDICT

**A — COMPLETE / RUNTIME + DURABILITY PROVEN.**

Every §26 success criterion is PROVEN by executed, non-skipped evidence (unit 30/30,
integration 6/6, live Neon 5/5, `tsc -b` exit 0, architecture 37/37, full unit
1191/0-fail, regression F56–F71 0-fail, DB glob 152/152 live, secret scan clean). The
RESOLVED CONTEXT is a minimal, deterministic, tenant-safe, lifecycle-respecting,
deduplicated, bounded, provenance-aware, hashable **composition** over existing engine
outputs — never an authority, never a new store, never a second retrieval/memory/graph
engine, never a new LLM call, never a new execution door.

**STOP = TRUE.** FOUNDATION-72 is **NOT** started. Await review before any further phase.
