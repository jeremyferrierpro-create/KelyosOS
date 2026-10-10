# FOUNDATION-68 — Knowledge Lifecycle, Provenance & Versioning

## 1. STATUS

`COMPLETE — RUNTIME + DURABILITY PROVEN`

The Knowledge version lifecycle, provenance chain and version supersession are
implemented as a **pure, additive extension** over the already-proven F62
ingestion + retrieval pipeline and the F63 durable PostgreSQL/pgvector store. No
document pipeline was rebuilt. Every §24 success criterion is backed by a real
test run recorded below; the central durability proof runs against a **live Neon
PostgreSQL with pgvector** (migration `0009_knowledge_lifecycle` applied by the
automatic `connectDataPlane` chain).

## 2. VERDICT

**A — COMPLETE / RUNTIME + DURABILITY PROVEN.**

The verdict derives strictly from executed evidence (unit 16/0, integration 9/0,
live Neon DB 9/0 non-skipped, tsc 0, architecture guards 37/0, DB glob 137/0,
secret scan clean) — never from the original objective.

## 3. OBJECTIVE

Resolve: *KelyOS must know which source is current, which version is obsolete,
which knowledge came from which source, and must prevent default retrieval from
using explicitly superseded / inactive / deleted knowledge* — by **extending**,
not rebuilding, the document pipeline. The lifecycle must not become a new
execution authority.

## 4. FILES CREATED

| File | Role |
|---|---|
| `database/migrations/0009_knowledge_lifecycle.sql` | Adds `version_number`, `supersedes_record_id`, widens the record status CHECK with `INVALID`/`DELETED`, indexes `(tenant_id, source_id, version_number)`. Transaction-safe, idempotent. |
| `services/api/src/knowledge-lifecycle.ts` | The thin deterministic lifecycle wrapper: `ingestKnowledgeVersion`, `transitionVersion`, `listVersions`, `getActiveVersion`, `describeProvenance`. Composes over the ONE F62 ingestion + the store port. |
| `tests/unit/foundation-68-lifecycle.test.mjs` | 16 deterministic unit checks (machine, validators, in-memory wrapper). |
| `tests/integration/foundation-68-lifecycle.test.mjs` | 9 integration checks incl. real `RetrievalEngine` + CognitiveContext evidence exclusion. |
| `tests/database/foundation-68-durable-lifecycle.test.mjs` | 9 live Neon durability checks (source/version/lifecycle durable, supersede, retrieval filter, restart, idempotency, provenance, tenant isolation). |

## 5. FILES MODIFIED (all additive)

| File | Change |
|---|---|
| `packages/contracts/src/knowledge.ts` | `RECORD_STATUSES` + `INVALID`/`DELETED`; `KnowledgeRecord.versionNumber?`/`supersedes?`; `KnowledgeChunk.version?`/`versionNumber?`; validator checks; appended the FOUNDATION-68 lifecycle block (`VERSION_LIFECYCLE_STATUSES`, `VERSION_TRANSITIONS`, `canTransitionVersion`, `validateVersionTransition`, `KnowledgeProvenanceChain`, `validateKnowledgeProvenanceChain`). `KNOWLEDGE_VALIDATOR_VERSION` → `f68.1`. |
| `services/api/src/knowledge-store.ts` | Optional lifecycle port methods (`findVersionsBySource`, `getActiveVersion`, `maxVersionNumber`, `setVersionStatus`) + in-memory impls + shared `chunkCascadeFor` mapping. |
| `services/api/src/knowledge-postgres-store.ts` | Persists/reads `version_number` + `supersedes_record_id`; `rowToRecord`; implements the four lifecycle methods inside tenant-scoped transactions with chunk cascade. |
| `services/api/src/knowledge-ingestion.ts` | `IngestionArgs` gains optional `versionNumber`/`supersedes` carried onto the record (the ONE pipeline stays the only writer). |
| `tests/unit/architecture.test.mjs` | Guard 14u sanctioned-context-consumer allowlist += `knowledge-lifecycle.ts`. |
| `tests/unit/foundation-18.test.mjs` | F18 context-plane consumer allowlist += `knowledge-lifecycle.ts` (same justification). |
| `tests/database/contract.test.mjs` | Migration planning expectation list += `0009_knowledge_lifecycle` (honest additive re-scope). |

## 6. CONTRACTS

- `VERSION_LIFECYCLE_STATUSES = ["ACTIVE","SUPERSEDED","INVALID","DELETED"]` — the
  minimal machine. `ARCHIVED` stays a `RecordStatus` (content withdrawal) and is
  deliberately **not** a node in the version machine (no unnecessary status).
- `VERSION_TRANSITIONS` (frozen): `ACTIVE→{SUPERSEDED,INVALID,DELETED}`,
  `SUPERSEDED→{INVALID,DELETED}`, `INVALID→{DELETED}`, `DELETED→{}` (terminal).
- `canTransitionVersion(from,to)` — self-transition is an idempotent no-op;
  unknown states rejected. `validateVersionTransition` returns a fail-closed
  `ValidationResult`.
- `KnowledgeProvenanceChain` — read-only projection
  `{tenantId, sourceId, recordId, version, versionNumber, contentHash,
  lifecycleStatus, supersedes, objectRefId}`.
- Classification: **CONTRACT-PROVEN** (unit validators) → **RUNTIME-PROVEN**
  (wrapper over in-memory) → **DURABLE-PROVEN** (live PostgreSQL columns).

## 7. RUNTIME PATH

`Object Storage → Document Source → Extraction → Canonical Text → Knowledge
Chunk → Embedding → pgvector → Retrieval → Knowledge Evidence → CognitiveContext`
is unchanged. The lifecycle composes **over** it: `ingestKnowledgeVersion` calls
`ingestKnowledgeDocument` (the single pipeline), stamps the ordinal + supersession,
then flips the prior ACTIVE version to SUPERSEDED. Superseding cascades the old
version's chunks out of the ACTIVE pool, which is exactly what the existing
retrieval filter (`chunk.status='ACTIVE'`) already excludes.

## 8. DATABASE CHANGES

- `knowledge_documents.status` CHECK widened to
  `('ACTIVE','SUPERSEDED','ARCHIVED','INVALID','DELETED')`.
- New columns `version_number INT` (CHECK null-or-≥1) and
  `supersedes_record_id TEXT` (nullable — legacy rows unaffected).
- Index `idx_kd_source_version (tenant_id, source_id, version_number)`.
- **No binary bytes** are added to PostgreSQL; Object Storage still owns files.
- One-ACTIVE-per-source is enforced in the **write path** (max+1 ordinal + flip
  prior ACTIVE), deliberately **not** via a partial unique index, to avoid failing
  on pre-existing rows in the shared Neon DB.

## 9. MIGRATIONS

`database/migrations/0009_knowledge_lifecycle.sql` — applied automatically by
`connectDataPlane` (checksummed, idempotent, `IF NOT EXISTS`/`DROP CONSTRAINT IF
EXISTS`/`ON CONFLICT DO NOTHING`). Recorded in the live DB proof run; the
`contract.test.mjs` planning assertions were re-scoped to include it.

## 10. SOURCE / VERSION MODEL

- **Source** = existing `knowledge_sources` / `KnowledgeSource` (reused, unchanged).
- **Version** = existing `knowledge_documents` / `KnowledgeRecord`: a
  content-addressed record IS a version. Extended with `versionNumber` (deterministic
  per-source ordinal) and `supersedes` (prior recordId). Identity `recordId =
  "kr_" + hashContent({tenantId, sourceId, version, contentHash})` is unchanged, so
  history is never physically deleted when a version becomes obsolete (§7 rule).

## 11. LIFECYCLE MODEL

State machine in §6. `transitionVersion` validates against `canTransitionVersion`
BEFORE any write; an illegal move returns `TRANSITION_BLOCKED` (`ok:false`) and
mutates nothing — a BLOCKED is never coerced into SUCCESS. Chunk cascade via the
single `chunkCascadeFor`: `SUPERSEDED/INVALID → STALE`, `DELETED/ARCHIVED →
ARCHIVED`, `ACTIVE → no cascade`.

## 12. PROVENANCE MODEL

`describeProvenance(tenantId, recordId, store)` projects persisted rows into a
`KnowledgeProvenanceChain`, linking tenant → source → version → object (via
`knowledge_objects` when the source is object-backed) → chunk content hash. It is
validated fail-closed: an un-versioned legacy record (no ordinal) yields `null`,
never a fabricated chain. The F62 `RetrievalResult` already carries the chunk +
provenance the evidence path consumes.

## 13. RETRIEVAL BEHAVIOR

Default retrieval returns only `ACTIVE`-selectable knowledge. After supersession /
invalidation / deletion the losing version's chunks cascade to STALE/ARCHIVED and
both paths (`searchByTokenOverlap`, `searchByVector`) filter `status='ACTIVE'`. Proven
by the real `RetrievalEngine` returning exactly the active version's chunks
(integration 1.3, live D2/D4) and by `INVALID`-transition exclusion (1.5).

## 14. TENANT ISOLATION

Every lifecycle method runs inside `pool.withTenant` + binds `tenant_id` in every
WHERE clause; RLS enforces `app.tenant_id`. Proven: unit 1.7 (foreign tenant sees
no chain), live D7 (foreign `findRecord`/`listVersions`/`getActiveVersion` return
nothing). No read, search, version-lookup, transition or provenance crosses the
tenant boundary.

## 15. IDEMPOTENCY

Re-ingesting identical content (same source + tenant + version hash) resolves to
the same `recordId` → the ONE pipeline returns `DUPLICATE`; the wrapper adds no
redundant version and does not supersede. Proven: unit "identical content",
integration 1.4, live D5 (identical bytes **across a real connection restart** stay
DUPLICATE, still exactly two versions).

## 16. RESTART PROOF

Live test `foundation-68-durable-lifecycle.test.mjs` D3 tears down the whole
backend pool, re-opens a **fresh** `connectDataPlane`, and re-reads: two versions,
statuses `[SUPERSEDED, ACTIVE]`, ordinals `[1, 2]`, the `supersedes` link and the
provenance chain — all identical, physically durable in Neon (non-skipped 9/9).

## 17. SECURITY TESTS

Covered (§18 of the mission): tenant mismatch / cross-tenant version access (unit
1.7, live D7), forged/absent ordinal rejected by validator (unit), provenance chain
requires tenant + positive ordinal + valid status (unit), illegal lifecycle
transition fail-closed (unit + integration 1.5 DELETED-terminal), status not in the
machine (ARCHIVED) rejected (unit), store-without-lifecycle-capability yields
`LIFECYCLE_UNSUPPORTED` rather than a fake success (unit). Content-hash integrity is
the reused single authority; status/source/version are tenant-gated, never trusted
from a caller.

## 18. TEST COUNTS (actually executed)

| Suite | Result |
|---|---|
| `tsc -b` | exit 0 |
| architecture guards | 37 / 0 |
| full unit (all `tests/unit/*.test.mjs`) | 1125 / 0 |
| F68 unit | 16 / 0 |
| F68 integration | 9 / 0 |
| F68 live Neon DB | 9 / 0, 0 skipped |
| Regression integration F62 / F63 / F64 / F65 / F66 / F67 / F68 | 51 / 29 / 29 / 36 / 19 / 20 / 9 — all 0 fail |
| database glob (`tests/database/*.test.mjs`, live) | 137 / 0 |

## 19. ARCHITECTURE GUARDS

Two sanctioned-context-consumer allowlists (guard 14u in `architecture.test.mjs`
and the F18 twin) were re-scoped **additively** to admit `knowledge-lifecycle.ts`.
Justification: it is a legitimate knowledge-plane consumer that reuses the existing
`KnowledgeRecord`/`KnowledgeSource` contracts and the F62 ingestion; it creates no
parallel authority. The migration-chain guard was honestly re-scoped for `0009`. No
guard was weakened, removed, or loosened beyond the legitimate new consumer.

## 20. SECRET SCAN

Clean. Repo-wide pattern sweep (postgres URLs with password, AWS `AKIA…`, private
keys, `sk-…`, `ghp_…`, Slack tokens) over `packages/services/database/tests/scripts/docs`
returned **only synthetic sentinel fixtures** (`SYNTHETIC_SENTINEL_SECRET`,
`alice:s3cr3t@db.internal`, `sk-abcdef…`) and vendored `node_modules`/legacy `OS2/`
docs — **no real credential, and none in any F68 file**. `.env.example` still carries
only `postgresql://USER:PASSWORD@HOST/DATABASE`. The historically-exposed Neon
credential was **not** re-introduced anywhere.

## 21. AUTHORITIES

`NEW_AUTHORITIES = 0`. The lifecycle is a data/provenance/retrieval capability only.
It reuses the single `hashContent` hash authority, the single ingestion pipeline, the
single store port, and the existing `status='ACTIVE'` retrieval filter. It cannot
execute, approve, bypass the Governor, authorize an AgentRun, or change permissions.

## 22. EXECUTION DOORS

`NEW_EXECUTION_DOORS = 0`. No HTTP route, no tool, no executor and no runtime wiring
was added; the wrapper is invoked only by tests and (future) composition roots through
the existing seams. The F50/F19 document-plane "one sanctioned consumer" guard remains
satisfied (F67 rename preserved).

## 23. OUT-OF-SCOPE (not built, per mission §23)

OCR, Vision, Figma, GraphQL, MCP runtime, Voice, multi-agent / agent-to-agent,
autonomous execution, self-learning, fine-tuning, new embedding model, new vector
database, chatbot UI, new execution/approval authority, accounting, legal
interpretation, workflow redesign. None were touched.

## 24. REMAINING BLOCKERS

None for the scoped capability. Optional live semantic re-ranking depends on the
`nomic-embed-text` provider being reachable; when it is not, the durable rows are
still written and the **lexical** retrieval filter is proven (the embedding column
simply stays NULL — never fabricated). This is a pre-existing, honestly-classified
GATED dependency, not a regression introduced here.

## 25. FINAL VERDICT

**A — COMPLETE / RUNTIME + DURABILITY PROVEN.**

```text
SOURCE_IDENTITY              = PROVEN   (reused KnowledgeSource, live durable)
VERSION_IDENTITY             = PROVEN   (content-addressed record + durable version_number)
PROVENANCE                   = PROVEN   (KnowledgeProvenanceChain, durable, valid)
LIFECYCLE                    = PROVEN   (machine + durable status + cascade)
VERSIONING                   = PROVEN   (ordinal + supersedes, durable)
RETRIEVAL_FILTERING          = PROVEN   (ACTIVE-only via existing filter; live DB)
IDEMPOTENCY                  = PROVEN   (DUPLICATE across restart, live DB)
TENANT_ISOLATION             = PROVEN   (RLS + tenant-gated lifecycle, live DB)
POSTGRES_DURABILITY          = PROVEN   (migration 0009 applied + read back)
RESTART_PROOF                = PROVEN   (fresh pool re-read identical chain)
COGNITIVE_CONTEXT_PROVENANCE = PROVEN   (evidence references only ACTIVE version)
NO_NEW_AUTHORITY             = PROVEN   (guards 37/0)
NO_NEW_EXECUTION_DOOR        = PROVEN   (no route/tool added)
```

STOP = TRUE. FOUNDATION-69 is NOT started.
