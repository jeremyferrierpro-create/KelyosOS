# FOUNDATION-66 — Real Neon Object Storage Adapter & Knowledge Ingestion

Workspace: `C:\Users\jerem\Desktop\OS2`
Phase: **FOUNDATION-66** (single objective: replace F65's missing real Object
Storage transport with a genuine Neon S3-compatible adapter and prove it end to end)
Date basis: 2026-10-07
Verdict: **A — REAL OBJECT STORAGE RUNTIME PROVEN** (and `OBJECT_STORAGE = DURABLE-PROVEN`)

---

## 1. Executive summary

FOUNDATION-65 could only inject a transport double because no networked Object
Storage was reachable; it correctly reported `OBJECT_STORAGE = GATED-BLOCKED`
while everything downstream (extraction → chunking → real embedding → pgvector →
retrieval → CognitiveContext) was proven.

FOUNDATION-66 discovered that the environment now provides a **real Neon
S3-compatible Object Storage**: `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`,
`AWS_SECRET_ACCESS_KEY`, `AWS_REGION=eu-central-1` are present in `.env`, and the
endpoint host is the production branch `br-blue-night-b2zjrvsh` (spec §3). Against
this real backend the phase implemented an isolated `NeonS3ObjectStorage` adapter
behind the existing F65 `ObjectStoragePort` and proved, with **no mocks counted as
storage proof**:

```text
Neon Object Storage (real)  → ObjectStoragePort  → ingestObjectAsKnowledge
  → document extraction (TXT/MD)  → F62 chunking  → F63 nomic-embed-text
  → PostgreSQL  → pgvector  → F63/F64 retrieval  → CognitiveContext
```

Nothing was rebuilt: the knowledge pipeline, pgvector store, embeddings and the
Cognitive Planner are reused exactly as proven in F62–F65. **No new authority and
no new execution door** were introduced.

---

## 2. State transition (F65 → F66)

```text
OBJECT_STORAGE : GATED-BLOCKED  →  DURABLE-PROVEN
```

The only unreachable seam in F65 (the networked binary source) is now a real
transport. Every downstream capability was already proven and is re-exercised over
a **real object** rather than a double.

---

## 3. MCP vs Runtime  (explicit, spec §3 / §19 / §26)

The three Neon surfaces are distinct and must never be conflated:

```text
Neon MCP / CLI        = developer / discovery / admin  (NOT a runtime transport)
Neon PostgreSQL       = runtime database (node-postgres over TLS)
Neon Object Storage   = runtime S3-compatible object transport (this adapter)
```

- **Neon MCP was NOT available** in this environment (only `browser-use` / `genui`
  MCP servers exist; there is no Neon MCP server and no `neon` CLI on PATH). Bucket
  discovery was therefore performed by the **runtime transport itself** — a real
  S3 `ListBuckets` — not by MCP.
- The runtime path is strictly:

  ```text
  KelyOS → ObjectStoragePort → NeonS3ObjectStorage → @aws-sdk/client-s3 → Neon S3
  ```

- There is **no** `KelyOS runtime → Neon MCP → Object Storage` path and **no** use
  of the Neon Management API to move bytes. This is enforced by an architecture
  guard (see §12).

---

## 4. Real backend discovery

| Item | Value (secrets never shown) |
|---|---|
| `AWS_ENDPOINT_URL_S3` | PRESENT — `https://<project>.storage.<region>.aws.neon.tech` (project host REDACTED) |
| `AWS_REGION` | `eu-central-1` |
| `AWS_ACCESS_KEY_ID` | PRESENT (value REDACTED) |
| `AWS_SECRET_ACCESS_KEY` | PRESENT (value REDACTED) |
| `DATABASE_URL` | PRESENT (host/db/user REDACTED) |
| addressing | **path-style required** (`forcePathStyle: true`); virtual-host style fails Neon's TLS certificate SAN |
| buckets (real `ListBuckets`) | `documents`, `images`, `uploads` — used **as-is**, none created, no permission changed (spec §4) |

`HeadBucket` is unsupported by this Neon endpoint and is deliberately **not** used;
existence/metadata are proven via `HeadObject` on real objects.

---

## 5. Client choice (spec §7)

No storage SDK was preinstalled. The npm registry was reachable, so the phase
installed exactly **one** minimal, officially-supported S3-compatible client:

```text
@aws-sdk/client-s3  ^3.1147.0   (added to services/api dependencies)
```

- Only the read/write commands KelyOS needs are used: `GetObject`, `PutObject`,
  `HeadObject`, `DeleteObject`, `ListBuckets`.
- No hand-rolled SigV4, no bespoke HTTP S3 client, no second client library.
- The KelyOS contract (`ObjectStoragePort`) does **not** depend on the SDK.

---

## 6. ObjectStoragePort & the new adapter (spec §8)

The F65 port is unchanged. The transport tree is now:

```text
ObjectStoragePort
   ├── MemoryObjectStorage      (F65, test double)
   ├── FilesystemObjectStorage  (F65, test double)
   └── NeonS3ObjectStorage      (F66, REAL runtime transport)   ← new, isolated
```

`services/api/src/neon-object-storage.ts` is the **only** runtime module permitted
to import `@aws-sdk`. It implements:

- `get(bucket, key) → ObjectContent | null` — the read boundary the pipeline uses;
  fails **closed to `null`** on a missing object (`NoSuchKey`/`404`) and rethrows a
  transport/auth error rather than masquerading it as "empty".
- `head / put / remove / listBuckets` — the private-bucket "upload side" used to
  seed and verify **real** objects in tests; the knowledge pipeline consumes only
  `get`.

`createObjectStorageFromEnv(env)` builds the adapter only when endpoint/region and
both credentials are present; otherwise it returns `GATED-BLOCKED` with a
presence-only (`PRESENT`/`ABSENT`) view and **never** fabricates a client or logs a
value.

---

## 7. Composition-root wiring (spec §8)

`server.ts` imports **only the factory**, never the SDK. The live HTTP server, when
started with the real env, injects the Neon adapter so
`POST /api/knowledge/ingest-object` uses real storage; when the env is absent the
route keeps failing closed (503). `server.ts` adds no authority and no executor.

---

## 8. Tenant namespace & path traversal (spec §9 / §11)

The F65 rule is reused: the object key MUST start with `${tenantId}/`, where the
tenant is derived from the **authenticated principal** (never the body). F66 adds a
dedicated traversal control because a bare prefix is not sufficient:

```text
objectKey.startsWith("/")  OR  /(^|\/)\.\.(\/|$)/.test(objectKey)
   → 403 OBJECT_KEY_INVALID / OBJECT_KEY_TRAVERSAL
```

Proved over **real** storage in the live suite (`O9`): A ingests its own object,
A is DENIED B's object (namespace), a `../` traversal key is DENIED, and B never
receives A's knowledge.

---

## 9. Real read/write tests (spec §10)

Against the live bucket `documents`:

```text
real PUT → real GET → bytes identical → sha256 identical → real HEAD (size/type/ETag)
```

A mock is never counted as Object Storage proof — these are genuine network
operations (see `tests/database/foundation-66-object-storage.test.mjs`, O1–O4).

---

## 10. Ingestion / idempotency / content-addressing (spec §12 / §13 / §9)

- `O5`: a real Neon object → extraction → **real nomic-embed-text** → **real
  pgvector** → retrieval returns a hit whose embedding provider is
  `postgres-pgvector` at **768 dims**; `contentHash` equals the hash of the raw
  bytes (identity from content, not filename).
- `O6`: re-ingesting identical bytes → `DUPLICATE`, exactly one `knowledge_objects`
  row.
- `O7`: distinct bytes at distinct locations → distinct `contentHash` and distinct
  `objectRefId`, both rows coexist; `objectRefId` is a pure function of
  `(tenant,bucket,key,contentHash)`.

**Honest schema finding (documented, no migration added):** `knowledge_objects` is
**location-keyed** — PK `object_ref_id` plus `UNIQUE (tenant_id, bucket,
object_key)`, and `putObject` conflicts only on `object_ref_id`. The current model
holds **one object metadata row per location**; re-versioning *different* bytes at
the *same* key is a location conflict, not a second row. F66 does not invent a
versioning policy or alter the proven F63 store (§17 / §23).

---

## 11. Restart & orphan behaviour (spec §14 / §15)

- `O8` (restart): ingest → **terminate the DB connection** → open a **brand-new
  connection** → the object is still readable from Object Storage with the identical
  content hash, the metadata row survives, record/chunk identities are identical,
  and pgvector retrieval still works. Object Storage durability is independent of
  the DB connection.
- `O10` (orphan): after deleting the source object, the derived Knowledge (metadata
  + chunks + vectors) is **not** auto-removed and remains retrievable — because the
  bytes never lived in PostgreSQL. This documents the **current** behaviour; F66
  invents no cascade-delete policy (§15).

---

## 12. Architecture guards (spec §19 / §22)

`tests/integration/foundation-66-object-storage.test.mjs` (§B) enforces:

- `B1` `neon-object-storage.ts` is the **only** runtime source importing the S3 SDK.
- `B2` the knowledge plane never imports the SDK or the adapter (guard 10).
- `B2b` `server.ts` imports only the factory, never `@aws-sdk`.
- `B3` **no runtime source** references Neon MCP / `modelcontextprotocol` / the Neon
  Management API for file access (spec §19).
- `B4` the adapter speaks S3 path-style directly (`forcePathStyle: true`), no MCP.
- `B5` the adapter reads env by name and **never logs** (`console.*` absent).
- Route enforcement (`C*`): tenant namespace, path-traversal rejection, cross-tenant
  deny, missing→404, no-auth→401, no-transport→503 (fail-closed).

Additional invariants (reused from F65): bytes never stored in PostgreSQL; only
`store.putObject` metadata crosses the DB boundary.

---

## 13. End-to-end & the three separate proofs (spec §18)

`O11` proves the chain from a **real Neon object** all the way to the model prompt
with provenance (`source=… chunk=… hash=… score=…`) intact. The three proof classes
are recorded separately and honestly:

```text
OBJECT STORAGE PROOF : DURABLE-PROVEN (live real PUT/GET/HEAD/DELETE + restart)
KNOWLEDGE PROOF      : DURABLE-PROVEN (real nomic + pgvector + retrieval + idempotency)
LLM PROOF            : PROVEN upstream (F61 / F64 real Ollama+Qwen); F66 prompt-reach
                       uses a capture stub and is NOT claimed as a new LLM proof
```

F66 is **not** considered failing where the only obstacle is concurrent single-Ollama
contention (see §16).

---

## 14. Classification matrix (spec §25)

| Capability | Status |
|---|---|
| OBJECT_STORAGE (transport) | **DURABLE-PROVEN** |
| OBJECT_STORAGE raw PUT/GET/HEAD/DELETE | **RUNTIME-PROVEN** |
| OBJECT_STORAGE restart/persistence | **DURABLE-PROVEN** |
| BUCKET_DISCOVERY (real ListBuckets) | **RUNTIME-PROVEN** |
| OBJECT_METADATA (knowledge_objects) | **DURABLE-PROVEN** (reused, no migration) |
| TENANT_NAMESPACE + PATH_TRAVERSAL control | **RUNTIME-PROVEN** (over real storage) |
| DOCUMENT_EXTRACTION (TXT/Markdown) | **RUNTIME-PROVEN** (reused F65, real bytes) |
| DOCUMENT_EXTRACTION (PDF/DOCX) | **GATED-BLOCKED** (reused F65; not widened, §16) |
| KNOWLEDGE_INGESTION | **DURABLE-PROVEN** |
| EMBEDDING (nomic-embed-text 768) | **DURABLE-PROVEN** |
| POSTGRES | **DURABLE-PROVEN** |
| PGVECTOR | **DURABLE-PROVEN** |
| IDEMPOTENCY (byte hash) | **DURABLE-PROVEN** |
| CONTENT_ADDRESSING (not filename) | **DURABLE-PROVEN** |
| RESTART_PROOF | **DURABLE-PROVEN** |
| ORPHAN / deletion policy | **DOCUMENTED** (no invented policy) |
| COGNITIVE_CONTEXT (object→prompt) | **RUNTIME-PROVEN** |
| PROMPT_SAFETY / provenance | **RUNTIME-PROVEN** |
| MCP_ISOLATION guard | **RUNTIME-PROVEN** (static guard) |
| SECRET_SAFETY | **CLEAN** |
| Neon MCP availability (this env) | **ABSENT** (browser-use/genui only; no `neon` CLI) |
| New authorities | **0** |
| New execution doors | **0** |

---

## 15. Determinism & limits (spec §16)

Reused unchanged from F65: `MAX_OBJECT_BYTES = 5 MiB`, `MAX_EXTRACTED_CHARS =
200 000`, strict UTF-8 (`fatal: true` → `CORRUPTED`). Images/Vision/OCR remain
**NOT IN SCOPE**. No new dependency was added for PDF/DOCX to avoid scope creep.

---

## 16. Regressions & environment (spec §24)

Independent re-audit (2026-10-07, this session) re-ran the whole surface. The
live proofs were run with `node --env-file-if-exists=.env` — WITHOUT it the DB
suite honestly SKIPS (env `ABSENT`), which is a fail-closed property, not a
regression.

```text
tsc -b                        : 0 errors
unit                          : 1106 pass / 0 fail / 3 skip  (= F65 baseline, preserved)
F66 integration (isolated)    : 19 / 19
F66 database (live)           : 12 / 12  (0 skip)  [real PUT/GET/HEAD, nomic+pgvector,
                                             restart, tenant isolation, e2e]
full tests/database (live)    : 121 / 121 / 0 skip  (F65 baseline 109 + F66 12)
architecture guards           : 37 / 37
F6-chain integration run IN ISOLATION (sequential, exclusive Ollama):
   • foundation-62 knowledge  : 51 / 51
   • foundation-63 knowledge  : 29 / 29
   • foundation-64 evidence   : 29 / 29
   • foundation-65 obj-store  : 36 / 36
   • foundation-66 obj-store  : 19 / 19
   • boot                     : 1 / 2 — the single failure is the 'zero model
                                loaded' precondition: a real qwen3:1.7b chat model
                                is resident in the SHARED Ollama from earlier
                                F61/F64 runs. ENVIRONMENTAL, not an F66 regression
                                (F66 uses a stub provider and never loads a chat
                                model — confirmed by the assertion payload).
MIGRATIONS                    : NONE added (reused 0007 knowledge_objects)
```

Harness note: a single parallel `node --test tests/integration/*.test.mjs` glob
spawns ~35 servers against one Ollama at once and surfaced mass timeout failures
(observed 360 pass / 60 fail). That is contention from parallel globbing, **not** a
regression; the authoritative signal is the per-suite isolated run above.

### 16b. Secret-scan re-audit — REAL leak found and FIXED (spec §6 / §22)

The original §16 recorded `SECRET_SCAN = CLEAN`. Re-running a value-matched scan
(grep the actual `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `DATABASE_URL`
/password strings across the source/test/report tree) **disproved that claim**:

```text
FINDING : the LIVE Neon DATABASE_URL credential had been pasted into the
          COMMITTABLE template `.env.example` (line 20), whose own header asserts
          "NO real secrets". This violates spec §6 / §22 (guards 6-8).
FIX     : `.env.example` DATABASE_URL replaced with a placeholder; Object-Storage
          variable names added as commented placeholders only (no values).
RE-SCAN : 0 leaks across 3477 source/test/report files (values matched, count
          only — never the values).
ACTION  : the exposed DB password MUST be rotated out-of-band. A working-tree
          redaction does not undo any prior commit or a real server's access log.
```

No credential VALUE appears in this report, the JSON, or the tests (only
`PRESENT`/`ABSENT` and `REDACTED` views).

---

## 17. Files

Created:
- `services/api/src/neon-object-storage.ts`
- `tests/integration/foundation-66-object-storage.test.mjs`
- `tests/database/foundation-66-object-storage.test.mjs`
- `docs/architecture/FOUNDATION-66-REPORT.md` (this file)
- `docs/architecture/kelyos_vnext_foundation_66.json`

Modified:
- `services/api/src/server.ts` (import the factory; wire env Object Storage at boot; add path-traversal control on the ingest-object route)
- `services/api/package.json` (add `@aws-sdk/client-s3`)
- `package-lock.json` (SDK resolution only)
- `.env.example` (re-audit fix: removed a leaked live `DATABASE_URL` credential, replaced with a placeholder; added commented Object-Storage placeholders — spec §6/§22)

Reused untouched: `object-storage-port.ts`, `document-extraction.ts`,
`object-knowledge-ingestion.ts`, `knowledge-*.ts`, `packages/contracts/knowledge.ts`,
migrations `0001`–`0008`.

---

## 18. Out of scope (spec §24) — not touched

Vision/OCR, PDF/DOCX parsers, Figma, MCP-as-runtime, GraphQL, voice pipelines,
multi-agent orchestration, new tools/authorities/execution doors, and any change to
the F61/F64 governance chain. NONE were built.

---

## 19. STOP

FOUNDATION-66 is **COMPLETE** with **VERDICT A**. Do **NOT** begin FOUNDATION-67.
STOP is mandatory; await human validation.
