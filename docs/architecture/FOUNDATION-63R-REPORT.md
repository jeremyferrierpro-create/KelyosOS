# FOUNDATION-63R — Durable Knowledge Activation & Proof

KelyOS vNext — **validation & activation** of FOUNDATION-63. This phase adds no
new cognitive architecture. It takes FOUNDATION-63 exactly as built and, now that
`DATABASE_URL` is configured and migrations `0001 → 0008` are applied to the live
Neon PostgreSQL, determines by **real execution** which capabilities that were
previously `GATED-BLOCKED` can be promoted to `RUNTIME-PROVEN` / `DURABLE-PROVEN`.

Absolute rule observed throughout: nothing is assumed because a table or a column
"exists". Every classification below is earned by an executed operation against
the real server, or it stays honestly BLOCKED. No simulation, no mock-as-proof,
no fabricated durable data. **`DATABASE_URL` is never displayed** — only a
fully-masked PRESENT/ABSENT signal is recorded.

---

## 1. Scope
Promote FOUNDATION-63's knowledge persistence + vector-retrieval plane from an
in-memory / honesty-gated-skipped substrate to a **real PostgreSQL + pgvector +
embedding-backed durable substrate**, and prove it (connectivity, migrations,
pgvector, embedding, durable write/retrieval, idempotency, tenant isolation,
restart, CognitiveContext, security) against live Neon.

## 2. Previous F63 verdict
`VERDICT = B — RUNTIME PROVEN / DURABILITY PARTIAL`, because `DATABASE_URL` was
absent for the entire F63 phase: connectivity, pgvector durability, durable write,
restart proof and tenant isolation were all honesty-gated-SKIPPED (6 skipped in
the durable test, 42 skipped across the database suite), never faked.

## 3. Environment change
A secure `.env` mechanism was introduced (gitignored `.env`, committable
`.env.example`, `scripts/db-migrate.mjs`, `node --env-file-if-exists`). The
migration chain `0001 → 0008` was applied to Neon. F63R then executed the real
proofs against that server.

## 4. DATABASE_URL availability
`DATABASE_URL = PRESENT`. Verified only through the existing abstraction
(`packages/data` `isDatabaseConfigured`). The value, and even the redacted
host/database/user, are deliberately **not** written to this report, the JSON,
the logs, or git. The runtime view used by the tooling is `describeDatabaseTarget`
(password always stripped); this document masks host/db/user as well.

## 5. Neon connectivity
Real connection opened through `postgres.connectDataPlane({ env })` over the
DDL-capable **owner** role (the RLS-restricted application role correctly lacks
`CREATE` privileges — insufficient-privilege `42501`, which is the expected
governance behavior, not a code defect; the specific role names are masked). `SELECT 1` health and schema
introspection succeeded. Classification: **DATABASE = RUNTIME-PROVEN**.

## 6. Migration status
Migrations `0001 → 0008` are recorded in `schema_migrations`. `scripts/db-migrate.mjs`
is and stays the sole migration authority (this phase added no DDL, issued only
read-only introspection + data writes). Re-running the migration applied
`applied: []` with `alreadyApplied` = all eight → **idempotency PROVEN live**.
Classification: **MIGRATIONS = DURABLE-PROVEN**.

## 7. PostgreSQL proof
Live introspection (read-only) confirmed, directly from the server catalog:
- `pg_extension` contains `vector` (R1),
- `knowledge_chunks.embedding` is physically `vector(768)` (R2),
- an HNSW index with `vector_cosine_ops` exists (R3),
- RLS is enabled (`relrowsecurity = true`) with a `tenant_isolation` policy on
  `knowledge_sources`, `knowledge_documents`, `knowledge_chunks` (R4),
- the cosine operator `<=>` executes against the server (identical vectors → 1.0,
  orthogonal → 0.0) (R5).

## 8. pgvector proof
`nomic-embed-text` dimension was **verified at runtime**, not assumed: the real
provider reported and produced **768**-dimension vectors (E1), and a chunk written
through `PgKnowledgeStore` was read back from `knowledge_chunks` with a stored
vector whose parsed literal has exactly 768 components (W1). Classification:
**PGVECTOR = RUNTIME-PROVEN** (persistence is covered under knowledge durability).

## 9. Embedding proof
The real Ollama `nomic-embed-text` provider was reachable and produced a non-empty,
all-finite, 768-dim vector (E1). Those vectors were persisted as pgvector and served
back through `searchByVector` (X1). Classification: **EMBEDDING = RUNTIME-PROVEN**.

## 10. Durable write
`ingestKnowledgeDocument` over `PgKnowledgeStore` wrote real `knowledge_sources` /
`knowledge_documents` / `knowledge_chunks` rows (W1); a direct single-statement
`SELECT count(*) FROM knowledge_chunks WHERE tenant_id = $1` confirmed the rows are
physically in PostgreSQL, with content hash, provenance, tenant binding, embedding
model and dimension metadata. **REAL-DB precondition discovered & honored:** the
knowledge tables FK to `tenants`, so a tenant must be provisioned first — done
through the existing `DataStorePort` authority (`store.ensureTenant`), the same path
`runs.ts` / `approvals.ts` already use (no bypass, no second connection, no new
authority). Classification: **KNOWLEDGE_PERSISTENCE = DURABLE-PROVEN**.

## 11. Durable retrieval
A real semantic query embedded the question, issued `embedding <=> $vec::vector`
over the persisted vectors, and returned tenant-scoped hits whose embedding
metadata reports `provider = "postgres-pgvector"` at 768 dims (X1, T2). This is
**not** the lexical fallback: `searchByVector` (the pgvector path) is exercised and
returns durable rows. Classification: **VECTOR_RETRIEVAL = DURABLE-PROVEN**.

## 12. Idempotency
A second, byte-identical ingestion returned `status = "DUPLICATE"` with the same
content-addressed `recordId`, and per-tenant row counts were unchanged (I1) — the
`ON CONFLICT DO NOTHING` persistence plus the record-existence check dedupe correctly.
Classification: **IDEMPOTENCY = DURABLE-PROVEN**.

## 13. Tenant isolation
With real writes for two distinct tenants: A cannot read B's durable row and B
cannot read A's (T1); a `TEN_A` vector query returns only `TEN_A` hits (T2); an
ingestion for an **unprovisioned** tenant fails closed on the FK precondition
(`assert.rejects`, T3). Independently, the broader database suite's
`STATE-06-LIVE L4` demonstrated **live RLS cross-tenant DENY enforced by PostgreSQL
itself** (not just the query-level `WHERE`). Classification: **TENANT_ISOLATION =
DURABLE-PROVEN**.

## 14. Restart proof (central)
The F63 durable test `D1` ingested, **tore down the whole backend connection**
(`plane.shutdown()`), opened a **fresh** `connectDataPlane` with a **new**
`PgKnowledgeStore` instance, and read back identical recordId, contentHash,
chunk IDs/hashes, tenant binding, provenance and counts. The `STATE-06-LIVE L3`
test does the same fresh-pool restart for the document vertical. The data cannot
be satisfied from process heap — it is physically durable. Classification:
**RESTART_PROOF = DURABLE-PROVEN**.

## 15. Object Storage status
Inspected the real surface: vNext has **no** object-storage client (no S3, no
presign, no bucket creation; `production-vertical.ts` explicitly states "NOT a
file store / DAM / S3"). Only the `KnowledgeObjectRef` **contract** and its durable
**metadata** exist — `putObject` stores bucket/key/hash/mime/size in
`knowledge_objects` and the roundtrip is durable over PostgreSQL (P2). Binary bytes
are intentionally out of scope (they belong to Object Storage, spec §11).
Classification: **OBJECT_STORAGE = CONTRACT-PROVEN** (durable metadata); the real
binary-bucket integration remains **NOT IN SCOPE / GATED-BLOCKED** and is **not**
claimed as runtime-proven merely because the metadata table exists.

## 16. End-to-end knowledge proof
The durable chain source → normalization → chunking → real embedding → PostgreSQL →
pgvector → retrieval → CognitiveContext is proven over the real server and real
HTTP wiring: the F63 integration `W0` performs an HTTP ingest and then reads
`/cognitive/context`, where the **knowledge seam becomes `AVAILABLE`** and the
provenance ledger records the retrieved-chunk count (F63 integration now 29/29,
0 skipped). The additional `CognitiveContext → Cognitive Planner → real LLM →
validated PlanProposal` stage is **F61's** governed-proposal surface; it was **not**
re-proven here because it depends on the shared local model frontier (see §19). The
LLM never becomes authority; the pipeline order is unchanged.

## 17. Security
Fail-closed cases proven (S1–S3, no DB needed): absent `DATABASE_URL` → not
configured + `readDatabaseConfig` throws `DATABASE_NOT_CONFIGURED`; a non-postgres
URL → `INVALID_CONFIG`; `describeDatabaseTarget` **strips the password** from any
log-safe view. With the DB: an unprovisioned tenant write fails closed on the FK
(T3); `db-migrate.mjs` degrades to `BLOCKED` (never a fake PASS) when the URL is
absent or the server is unreachable. No secret appears in logs, HTTP responses,
tests, this report, the JSON, or git.

## 18. Tests (executed in this phase)
| Suite | Result | vs F63 baseline |
|---|---|---|
| `tsc -b` | 0 errors | unchanged |
| Full unit `tests/unit/*` | 1106 pass / 0 fail / 3 skip | unchanged |
| Architecture + F18 guards | 77 pass / 0 fail | unchanged |
| F62 knowledge integration | 51 pass / 0 fail | baseline restored |
| F63 knowledge integration | **29 pass / 0 skip** | was 27 pass / 2 skip → now fully live |
| F63 durable knowledge (database) | **6 pass / 0 skip** | was 6 skipped → now live |
| F63R durable activation + security | **16 pass / 0 fail** | new |
| Full database `tests/database/*` | **96 pass / 0 fail / 0 skip** | was 41 pass / 42 skip → all live |

The previously-honesty-gated durable proofs (`foundation-63-durable-knowledge.test.mjs`,
F63 integration SECTION 5 P1/P2) **un-skipped and ran green** against real Neon — the
core signal that durability capabilities are now genuinely earned.

## 19. Environmental note (documented, not hidden)
The full `tests/integration/*` glob (which mixes the knowledge tests with the
LLM-heavy F61/F62-E4/boot frontiers against a single shared Ollama) exceeded a 240 s
wall-clock budget under parallel model contention — the same shared-model limitation
characterized in F63. This is an **environmental constraint, not a defect**: the
F63/F62-relevant integration files pass in isolation (29/29, 51/51) and every durable
claim in this phase is carried by the `tests/database` suite (96/96), which does not
depend on the LLM frontier.

## 20. Architecture guards
All F63 guards retained (63a–63h) and passing. No new guard was required: this phase
added no new consumer that reads `process.env` or imports `pg`, no new authority, no
new execution door. The single server.ts edit (ingest route calls the existing
`store.ensureTenant`) uses the sanctioned DataStorePort authority and keeps guard 14u
/ F18-17 satisfied (verified: 77/77).

## 21. Secret scan
`git status` — no repository at the vNext root; `.gitignore` is the forward guard
and ignores `.env` / `.env.*` (allowing `.env.example`). A repository-wide scan for
the real Neon endpoint / role / credential matched **nothing** in any source, test,
script, report or JSON; the only `.neon.tech` strings are the **public Neon MCP docs
URL** in pre-existing F55 files and the fake placeholder in `.env.example`. Real
credentials exist **only** in the gitignored `.env`. Result: **CLEAN**.

## 22. Regression
tsc 0; unit 1106/0-fail/3-skip; guards 77/77; F62 51/51; F63 integration 29/29 (0
skip); F63 durable 6/6 (0 skip); database 96/96 (0 skip); F63R 16/16. No prior test
regressed; the only deltas are strictly upward (skips → real passes) plus a new F63R
suite.

## 23. Files changed (this phase)
- `services/api/src/server.ts` — ingest route now provisions the authenticated
  tenant via the existing `DataStorePort.ensureTenant` before durable writes
  (minimal, idempotent activation; no new authority/door).
- `tests/integration/foundation-63-knowledge.test.mjs` — SECTION 5 P1/P2 provision
  the tenant (and the FK source row) via existing authorities before durable writes.
- `tests/database/foundation-63-durable-knowledge.test.mjs` — setup provisions the
  durable tenants via `store.ensureTenant` (the FK precondition the skip-only F63
  runs never exercised).
- `tests/database/foundation-63r-durable-activation.test.mjs` — **new**: §6/§7
  introspection, §8 embedding, §9 durable write, §11 idempotency, §12 tenant
  isolation + fail-closed, §10 honest pgvector retrieval, §17 security.
- `docs/architecture/FOUNDATION-63R-REPORT.md`, `docs/architecture/kelyos_vnext_foundation_63r.json` — deliverables.
- (from the `.env` setup task) `.gitignore`, `.env.example`, `scripts/db-migrate.mjs`, `package.json`.

## 24. Database changes
No schema/DDL change in this phase (0001→0008 already applied). Runtime data written:
test tenants provisioned via `ensureTenant` and durable knowledge rows (sources /
documents / chunks, with real 768-dim embeddings) ingested under uniquely-suffixed,
tenant-isolated identifiers. All additive; nothing destructive.

## 25. Final classification
| Capability | Classification | Earned by |
|---|---|---|
| DATABASE | RUNTIME-PROVEN | §5 live connect + health + introspection |
| PGVECTOR | RUNTIME-PROVEN | §7/§8 extension, vector(768), HNSW, `<=>` executed, 768 verified |
| EMBEDDING | RUNTIME-PROVEN | §8/§9 real nomic-embed-text 768 produced + persisted |
| KNOWLEDGE_PERSISTENCE | DURABLE-PROVEN | §10 + §14 rows survive connection restart |
| VECTOR_RETRIEVAL | DURABLE-PROVEN | §11 cosine over persisted vectors, tenant-scoped |
| IDEMPOTENCY | DURABLE-PROVEN | §12 DUPLICATE, no row duplication |
| TENANT_ISOLATION | DURABLE-PROVEN | §13 cross-read null + scoped + live RLS DENY + FK fail-closed |
| RESTART_PROOF | DURABLE-PROVEN | §14 fresh process/connection + new store instance |
| COGNITIVE_CONTEXT | RUNTIME-PROVEN | §16 knowledge seam AVAILABLE over durable store (HTTP) |
| OBJECT_STORAGE | CONTRACT-PROVEN | §15 durable metadata only; binary integration out of scope |
| END_TO_END (knowledge) | DURABLE-PROVEN | §16 source→…→CognitiveContext over real server |
| SECURITY | RUNTIME-PROVEN | §17 fail-closed absent/malformed/redaction/FK |

## 26. Final verdict
**FOUNDATION-63R = COMPLETE.** Every critical durability proof that F63 could only
gate-skip is now earned against a live, authorized Neon PostgreSQL + pgvector, with
no new authority, no execution door added, no bypass, and no secret exposure. The
knowledge plane's persistence, retrieval, idempotency, tenant isolation and restart
survival are **DURABLE-PROVEN**; database/pgvector/embedding are **RUNTIME-PROVEN**.
Object Storage remains **CONTRACT-PROVEN** by design (its runtime integration was
never in F63/F63R scope) and does not gate the durability verdict.

**VERDICT = A — RUNTIME + DURABILITY PROVEN.**

## 27. STOP
```
FOUNDATION-63R      = COMPLETE
VERDICT             = A — RUNTIME + DURABILITY PROVEN
DATABASE            = RUNTIME-PROVEN
PGVECTOR            = RUNTIME-PROVEN
EMBEDDING           = RUNTIME-PROVEN
KNOWLEDGE_PERSISTENCE = DURABLE-PROVEN
VECTOR_RETRIEVAL    = DURABLE-PROVEN
IDEMPOTENCY         = DURABLE-PROVEN
TENANT_ISOLATION    = DURABLE-PROVEN
RESTART_PROOF       = DURABLE-PROVEN
COGNITIVE_CONTEXT   = RUNTIME-PROVEN
OBJECT_STORAGE      = CONTRACT-PROVEN
END_TO_END          = DURABLE-PROVEN (knowledge chain) / F61 LLM stage not re-proven (shared model)
TSC                 = PASS (0 errors)
TESTS               = PASS (unit 1106/0/3; F62 51/51; F63 int 29/29; F63 dur 6/6; F63R 16/16; database 96/96)
GUARDS              = PASS (77/77; no new consumer/authority/door)
SECRET_SCAN         = CLEAN
MIGRATIONS          = DURABLE-PROVEN (0001→0008 applied; rerun applied=[])
NEW_AUTHORITIES     = 0
NEW_EXECUTION_DOORS = 0
STOP                = TRUE (F63R complete; F64 NOT begun)
```
Stop. Do **not** begin FOUNDATION-64. This phase exists only to close FOUNDATION-63's
missing proofs. Await human validation.
