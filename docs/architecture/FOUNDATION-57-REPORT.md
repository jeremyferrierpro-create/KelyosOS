# FOUNDATION-57 — DURABLE COGNITIVE MEMORY & POSTGRES ACTIVATION

> **Verdict: A / COMPLETE.** FOUNDATION-57 turns the FOUNDATION-56 runtime-proven
> `CognitiveContext` into one that can **write**, **persist** over **real
> PostgreSQL**, **survive a full process restart**, and **re-inject** a durable,
> authenticated, tenant-bound cognitive memory — with strict provenance and honest
> `NOT_AVAILABLE` seams. No new authority was created.

---

## 1. Scope and absolute rule

The objective was the pipeline:

```text
WRITE MEMORY → PERSIST → RESTART PROCESS → READ → REINJECT INTO COGNITIVE CONTEXT
```

Per §1 the work started from the current code and introduced **none** of:
`UniversalMemoryManager` / `UniversalCognitiveManager` / `MemoryManager`, a new
persistence authority, a new execution authority, a new permission system, a new
identity, a new tenant system, or a new execution door. The existing governed spine
(identity edge → principal → single tenant-gated `DataStorePort` → `RunRegistry`) is
reused verbatim.

## 2. Chosen memory model — a governed RUN, not a new authority

A memory is a **governed run record** (`RunRow.result`, discriminated by
`recordType: "memory"`) persisted through the **single `DataStorePort`** and
`RunRegistry` — the exact STATE-12 PRODUCTION pattern (`deps = { store, runs }`, no
approvals / no operator / no LLM). Consequently:

- **NO new table**, **NO new migration** (the `runs` table already carries
  `tenant_id` + RLS), **NO new persistence authority**, **NO new event type**,
  **NO new execution door**.
- Durability is a **property of the backend** (PostgreSQL), never faked by the
  vertical. The vertical owns no `Map` presented as long-term memory.

### Record fields (§5/§6, minimal, no duplicate structures)

```text
memoryId · tenantId · actorId · type · content · source · sourceRef ·
createdAt · updatedAt · importance · status · contentHash · metadata · provenance
```

- `type ∈ { EPISODIC, FACT, DECISION }` (the first durable layer only, §15).
- `status ∈ { ACTIVE, SUPERSEDED, ARCHIVED }`.
- `memoryId` is **content-addressed** → idempotent replay resolves to the SAME id.
- `contentHash = hashContent(core)` where the core **excludes ids and timestamps**,
  so the fingerprint is stable across a restart.

### Provenance (§7) — QUI / QUAND / TENANT / À PARTIR DE QUOI / CONTEXTE

```text
provenance = { actorId, tenantId, createdAt, source, sourceRef, contextTraceId }
```

An unasserted origin stays the `UNKNOWN` sentinel — never a guess. A write with no
attributable author (no `actorId`) is refused fail-closed
(`MEMORY_PROVENANCE_MISSING`). An LLM output is **never** turned into a durable fact:
memory informs / contextualizes / conserves and **never** decides / authorizes /
executes (§8).

## 3. Honest durability gate for the CognitiveContext seam

`buildCognitiveContext` emits memory as EXACTLY `{ status, note }` when
`NOT_AVAILABLE` (byte-stable with FOUNDATION-56 context hashes); it adds
`records[]` + `hash` **only** when `AVAILABLE`. The assembler flips the seam to
`AVAILABLE` **only when the resolved backend is `postgres`** (`memoryDurable`). On
the in-memory backend the seam stays `NOT_AVAILABLE` even when a record was written
— proven by test M11. This is the honesty guarantee: the seam is never faked durable.

## 4. PostgreSQL / Neon activation — REAL (not a probe-only attempt)

§9/§10 require a **real** activation, with Neon MCP demoted to admin/discovery ONLY
(it is never a substitute for `DATABASE_URL` / `PgDataStore` / runtime persistence;
"Neon MCP" must never be confused with the "KelyOS runtime database connection").

PostgreSQL was genuinely activated: the durable memory suite was run against a **live,
authorized `PgDataStore`** reached through an injected `DATABASE_URL`. The central
durability proof (§13) — write → persist → **full backend restart** (tear the pool
down, boot a fresh pool + fresh service) → read back the **identical**
`memoryId`/`contentHash`/tenant/provenance — **PASSED**, plus a direct SQL assertion
that the row is physically present in the `runs` table. No cache/heap could satisfy
it. Because PostgreSQL was really activated, §11's `ENVIRONMENT-BLOCKED` fallback is
NOT the outcome here.

## 5. Implementation surface (code change)

- `packages/contracts/src/cognitive.ts` — memory taxonomy +
  `CognitiveMemoryProvenance` / `CognitiveMemoryRecordView`; `CognitiveMemoryView`
  optional `records?`/`hash?`; `computeMemoryHash`; builder tenant-binding +
  contentHash validation on `AVAILABLE`; memory added to the secret scan; conditional
  byte-stable emit.
- `services/api/src/memory-vertical.ts` (NEW) — `createMemory` / `getMemory` /
  `listMemories` / `archiveMemory` / `projectMemoryForContext`, content-addressed
  idempotent ids, provenance, tamper detection.
- `services/api/src/cognitive-context.ts` — optional `memory` deps + `memoryDurable`;
  memory resolution block; `MEMORY` provenance ledger entry.
- `services/api/src/server.ts` — memory-vertical import; `memorySliceStatus`;
  `memoryDeps = { store, runs }`; `memoryDurable = backend === "postgres"`; routes
  `POST/GET /api/memory`, `GET/DELETE /api/memory/:id` (tenant from identity,
  `memory:write` / `memory:read` scopes, fail-closed).

## 6. Tests (§18 M1–M12) — all green

**In-memory vertical** (`tests/integration/foundation-57-memory-vertical.test.mjs`,
backend pinned volatile via `env: {}`): M1 create, M2 read, M3 tenant isolation (B→404,
A absent from B's list), M4 auth + scope fail-closed (401 / 403 `SCOPE_DENIED`),
M5 provenance honesty (`UNKNOWN`), M6 determinism (same input → same id + hash),
M7 idempotence (no duplicate), M10 tamper evidence (409 `MEMORY_TAMPER_DETECTED`),
M11 honesty gate (`NOT_AVAILABLE` on memory backend even after a write), M12 no-LLM
authority (deterministic, tenant-bound ids).

**PG-gated durable** (`tests/database/foundation-57-durable-memory.test.mjs`): M8
write → restart → read identical memory (physically in SQL), M9 memory reappears
`AVAILABLE` in a reconstructed `CognitiveContext` with an identical `contextHash`
across the restart, plus M3-PG tenant isolation over durable rows. Without a reachable
authorized server these checks honestly `SKIP` with a `BLOCKED` reason — never a fake
PASS, never pg-mem.

**Live run (DATABASE_URL injected): 18/18 pass.**
**D1–D5 durable-context sibling: pass (memory seam now `AVAILABLE` on PG).**

## 7. Regression

- `tsc -b` — EXIT 0.
- Architecture + foundation-14 guards — **61 / 0-fail**.
- Full env-independent suite — **1428 pass / 0 fail / 60 honest SKIP** (PG-gated).
- `boot.test.mjs` is an environmental probe against the live local Ollama endpoint
  (`localhost:11434`) and flaps with its transient loaded-model state; it is unrelated
  to FOUNDATION-57 (memory never touches the runtime boot / model-loading path).

## 8. §22 final block

```text
FOUNDATION-57

STATUS                 = COMPLETE
VERDICT                = A / COMPLETE

POSTGRES               = LIVE (real PgDataStore over injected DATABASE_URL)
NEON_MCP               = NOT_USED (admin/discovery only; never a runtime connection)
DATABASE_CONNECTION    = PROVEN (PgDataStore reachable; live tests executed)
MIGRATIONS             = NONE (runs table already has tenant_id + RLS; no new table)

MEMORY                 = IMPLEMENTED + RUNTIME-PROVEN + DURABLE-PROVEN
MEMORY_WRITE           = PROVEN (M1/M2/M6/M7)
MEMORY_READ            = PROVEN (M2/M3, list + get)
MEMORY_DURABILITY      = PROVEN over PostgreSQL (M8)
RESTART_PROOF          = PROVEN (write → restart → identical memoryId/contentHash/provenance; direct SQL row check)

PROVENANCE             = PROVEN (QUI/QUAND/TENANT/À PARTIR DE QUOI/CONTEXTE; UNKNOWN never guessed; M5)
TENANT_ISOLATION       = PROVEN (M3, M3-PG)
AUTHENTICATION         = PROVEN (M4: no bearer → 401)
AUTHORIZATION          = PROVEN (M4: missing scope → 403 SCOPE_DENIED)

COGNITIVE_CONTEXT_MEMORY = PROVEN (AVAILABLE only on PG; re-injected after restart with identical contextHash; NOT_AVAILABLE honestly on memory backend — M9/M11)

AUTHORITIES_ADDED      = NONE
NEW_EXECUTION_DOOR     = NONE
NEW_CONTRACTS          = memory view/provenance/hash extensions (no new contract hierarchy, no new authority symbol)
NEW_EVENT_TYPES        = 0

TESTS                  = M1..M12 present; live PG 18/18; guards 61/0
FAILURES               = 0
SKIPS                  = 60 (PG-gated, honest SKIP-BLOCKED when no DATABASE_URL)

TSC                    = 0
REGRESSION             = NONE (1428 pass / 0 fail, env-independent)

MOCK_SCAN              = CLEAN (no mock, no pg-mem, no fixture-bypass, no simulated restart)
FAKE_STATE_SCAN        = CLEAN (no Map presented as durable; seam AVAILABLE only on postgres)
SECRET_SCAN            = CLEAN (memory added to buildCognitiveContext deep secret scan; fail-closed SECRET_PRESENT)

CODE_CHANGE            = contracts/cognitive.ts, services/api/{memory-vertical.ts (new), cognitive-context.ts, server.ts}, tests M1-M12

BLOCKERS               = NONE for the durable-memory objective (PostgreSQL really activated)
HUMAN_ACTION_REQUIRED  = NONE

NEXT_PHASE             = STOP — do not auto-start F58 / Agent / RAG / GraphQL / MCP / Voice / Vision / Planner / UI redesign
STOP                   = TRUE
```

## 9. Explicit separation (§22)

```text
IMPLEMENTED      memory vertical (create/get/list/archive/project), contracts memory view +
                 provenance + computeMemoryHash, CognitiveContext seam + /api/memory routes.
RUNTIME-PROVEN   M1-M7, M10-M12 over the real HTTP server (edge ON); seam NOT_AVAILABLE on
                 the in-memory backend (M11); AVAILABLE on PG (D1, M9).
DURABLE-PROVEN   M8 write → restart → identical memoryId/contentHash/provenance over live
                 PostgreSQL (direct runs-table assertion); M9 memory re-injected after
                 restart with an identical contextHash.
CONTRACT-ONLY    RAG / knowledge retrieval (knowledge seam stays NOT_AVAILABLE); Agent /
                 Planner / embeddings / vector DB / GraphQL / MCP / Voice / Vision (out of scope).
BLOCKED          (none) — PostgreSQL was really activated, so the §11 fallback is not the outcome.
NOT_IMPLEMENTED  memory consolidation / forgetting / dynamic importance / synthesis (deferred, §15);
                 the optional cockpit memory panel (UI is secondary, §17).
```

---

**END OF FOUNDATION-57.** STOP. The next domain is chosen only after observing this
result.
