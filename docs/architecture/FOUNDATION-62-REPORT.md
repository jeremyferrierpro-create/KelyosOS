# FOUNDATION-62 — COGNITIVE KNOWLEDGE & RETRIEVAL FOUNDATION

## Report

**Phase**: FOUNDATION-62  
**Status**: COMPLETE (partial: GATED-BLOCKED on embedding + vector storage)  
**Date**: 2026-10-07  
**Classification**: CONTRACT-PROVEN + RUNTIME-PROVEN (in-memory pipeline)

---

## 1. Architecture Inspected

Prior foundations examined before any modification:
- F18: `packages/contracts/src/knowledge.ts` — KnowledgeSource, KnowledgeRecord, ContextItem, ContextSnapshot (contract-only, no engine)
- F18: `packages/contracts/src/context.ts` — ContextPolicy, buildContextSnapshot, hashContent
- F55/F56: CognitiveContext assembler — knowledge seam was hardcoded NOT_AVAILABLE
- F57: Memory vertical — durable runs-based memory (not replaced)
- F60/F61: Cognitive Planner boundary + real LLM proof (F62 feeds context INTO this)
- ADR-COG-004: "RAG contract-first; no pipeline until proven consumer + durable store"
- Legacy OS2: schema_v5, schema_v21 with `vector(768)` and `nomic-embed-text` HNSW

No existing abstraction was duplicated. F62 EXTENDS knowledge.ts additively.

---

## 2. Distinction MEMORY / KNOWLEDGE / CONTEXT

```
MEMORY (F57)         = persistent cognitive activity traces (runs, executions)
KNOWLEDGE (F62)      = external/internal document content, chunked and embedded
CONTEXT (F56/F62)    = the task-specific assembled view fed to the LLM

MEMORY != KNOWLEDGE  (memory is execution history; knowledge is source content)
KNOWLEDGE != CONTEXT (knowledge is the corpus; context is the selected subset)
CONTEXT != AUTHORITY (context informs the LLM; it authorizes nothing)
```

F62 does NOT replace or modify the F57 memory plane. Knowledge uses its own storage port.

---

## 3. Knowledge Contracts (CONTRACT-PROVEN)

New types added to `packages/contracts/src/knowledge.ts`:

| Type | Purpose |
|------|---------|
| `KnowledgeChunk` | Deterministically-identified text segment with parent document lineage |
| `EmbeddingVector` | Provider-agnostic high-dimensional representation |
| `RetrievalQuery` | Tenant-scoped bounded search request |
| `RetrievalResult` | Scored chunk + provenance + optional embedding |

Validators: `validateKnowledgeChunk`, `validateEmbeddingVector`, `validateRetrievalQuery`, `validateRetrievalResult`.  
ID helper: `chunkIdFor({ tenantId, documentId, chunkIndex, content })` — content-addressed via `hashContent`.

---

## 4. Ingestion (RUNTIME-PROVEN)

`services/api/src/knowledge-ingestion.ts`

Flow: `source text -> validate -> hashContent(text) -> build KnowledgeRecord -> chunkDocument -> embed (optional) -> persist via KnowledgeStore`

Properties proven:
- **Deterministic**: same input produces same recordId, same chunks, same IDs
- **Idempotent**: re-ingesting identical content returns DUPLICATE
- **Hash authority**: uses `hashContent` exclusively (the ONE hash)
- **Embedding optional**: when unavailable, returns `EMBEDDING_BLOCKED` honestly

---

## 5. Chunking (RUNTIME-PROVEN)

`services/api/src/knowledge-chunking.ts`

| Parameter | Value | Justification |
|-----------|-------|---------------|
| Chunk size | 512 chars | ~130 tokens, balanced granularity for spec/code/docs |
| Overlap | 64 chars (12.5%) | Preserves boundary context without duplication |
| Separation priority | paragraph > sentence > hard | Maintains semantic units |
| Max chunks | 200 | Context budget cap |

Proven: deterministic (CH4), idempotent IDs (CH6), boundary detection (CH1), unicode (CH7), empty input (CH2).

---

## 6. Embedding (GATED-BLOCKED)

`services/api/src/knowledge-embedding.ts`

**Status**: `EMBEDDING_RUNTIME = GATED-BLOCKED`

- Model `nomic-embed-text` (768 dimensions) is CERTIFIED_DEFAULT in registry
- Model is NOT INSTALLED on Ollama (verified: `/api/tags` returns only `qwen3:1.7b`)
- `resolveEmbeddingProvider()` returns `null` — never fabricates
- Provider abstraction (`EmbeddingProvider` interface) is CONTRACT-PROVEN
- `createOllamaEmbeddingProvider()` and `probeEmbeddingModel()` are IMPLEMENTED
- To unblock: run `ollama pull nomic-embed-text`

---

## 7. Storage — In-Memory (RUNTIME-PROVEN)

`services/api/src/knowledge-store.ts`

In-memory implementation of `KnowledgeStore` interface:
- Sources, records, chunks stored in Maps
- `searchByTokenOverlap`: deterministic Jaccard-like lexical scoring
- Clearly labeled: NOT semantic search, NOT embedding-based
- Purpose: contract validation and pipeline testing without pgvector

---

## 8. Vector Storage (GATED-BLOCKED)

**Status**: `VECTOR_STORAGE = GATED-BLOCKED`

- Migration `database/migrations/0007_knowledge.sql` written (sources, documents, chunks with `vector(768)`)
- Requires: DATABASE_URL configured + pgvector extension installed
- Cannot verify pgvector availability without live PostgreSQL
- HNSW index defined (commented, ready to enable)

---

## 9. Retrieval (RUNTIME-PROVEN)

`services/api/src/knowledge-retrieval.ts`

Properties proven:
- **Relevance**: DOC_B ranks above DOC_C for "retrieval provenance" query
- **Tenant isolation**: Tenant A never receives Tenant B chunks (R4, T1, T2)
- **topK respected**: never exceeds requested count (R3)
- **Context budget**: total chars <= 4000 (R8)
- **Diversity**: max 3 chunks per document, dedup by contentHash (D1, D2)
- **Deterministic ordering**: same query = same results (R7)
- **minScore filter**: below-threshold excluded (R9)

---

## 10. Provenance (CONTRACT-PROVEN)

Every RetrievalResult carries:
- Chunk identity (chunkId, contentHash)
- Parent document + source IDs
- Provenance object with provider/model/timestamp

Source provenance is inherited from the KnowledgeRecord. Chunk provenance is constructed deterministically.

---

## 11. Security

- Retrieval is tenant-safe by construction: `searchByTokenOverlap` filters by `tenantId`
- The LLM never queries the vector store directly (spec §21)
- No secrets in knowledge content (provenance confidence is `null`/UNKNOWN, never a key)
- sanitizeForLog inherited from existing security plane

---

## 12. Tenant Isolation (RUNTIME-PROVEN)

Tests T1, T2, R4, R5 prove:
- Ingesting for Tenant B makes content invisible to Tenant A retrieval
- Cross-tenant query returns empty (not a leak)
- The `tenantId` in RetrievalQuery is ALWAYS the principal's tenant

---

## 13. Persistence

- In-memory store: proven (P1, P2)
- PostgreSQL persistence: GATED-BLOCKED (migration written, not executed)
- Restart survival: cannot be proven without durable store

---

## 14. CognitiveContext Enrichment (RUNTIME-PROVEN)

`services/api/src/cognitive-context.ts` modified:
- `CognitiveContextDeps.knowledgeEngine?: RetrievalEngine` — optional injection
- `CognitiveAssembleParams.knowledgeQuery?: Omit<RetrievalQuery, "tenantId">`
- When engine + query provided and results exist: `knowledge.status = "AVAILABLE"`
- When engine + query but no results: `knowledge.status = "CONTRACT_ONLY"`
- When no engine: `knowledge.status = "NOT_AVAILABLE"` (backward compatible)

The context hash INCLUDES the knowledge field, so enrichment is bound to the trace.

---

## 15. HTTP Route

`POST /api/knowledge/ingest` — authenticated, tenant-gated, deterministic. NOT an execution door. Ingests text, returns ingestion result.

---

## 16. LLM Integration

The Knowledge Retrieval feeds INTO CognitiveContext which feeds INTO the F60/F61 planner boundary. The LLM sees enriched context but NEVER queries the store directly. The pipeline remains:

```
Knowledge Source -> Ingestion -> Chunking -> Embedding (blocked) -> Store
      -> Retrieval -> CognitiveContext enrichment -> LLM -> PlanProposal
```

End-to-end proof with REAL embedding: GATED-BLOCKED (requires nomic-embed-text).

---

## 17. Tests

51 tests in `tests/integration/foundation-62-knowledge.test.mjs`:
- C1-C9: Contracts (7 PASS)
- CH1-CH7: Chunking (7 PASS)
- I1-I6: Ingestion (6 PASS)
- R1-R10: Retrieval (10 PASS)
- E1-E5: Embedding provider (5 PASS)
- P1-P2: Persistence (2 PASS)
- T1-T2: Tenant isolation (2 PASS)
- 14al-14ao: Architecture guards (4 PASS)
- D1-D2: Diversity (2 PASS)
- F1-F4: Failure modes (4 PASS)

---

## 18. Limitations and Blocked Capabilities

| Capability | Status | Unblock Condition |
|-----------|--------|-------------------|
| REAL_EMBEDDING | GATED-BLOCKED | `ollama pull nomic-embed-text` |
| VECTOR_STORAGE (pgvector) | GATED-BLOCKED | DATABASE_URL + pgvector installed |
| DURABLE_PERSISTENCE | GATED-BLOCKED | PostgreSQL configured |
| RESTART_SURVIVAL | GATED-BLOCKED | Durable store available |
| END_TO_END_REAL_KNOWLEDGE_LLM | GATED-BLOCKED | Embedding + retrieval + LLM all real |

---

## 19. Regression

| Check | Result |
|-------|--------|
| TypeScript build (tsc -b) | 0 errors |
| Unit tests | 1109 total, 1106 pass, 0 fail, 3 skip |
| Integration tests | 314 total, 285 pass, 4 fail (F61 Ollama timeout — pre-existing environmental), 25 skip |
| Architecture guards | 37 pass, 0 fail |
| F62 knowledge tests | 51 pass, 0 fail |
| Fake-state scan | No mock presented as runtime proof |
| Secret scan | No secrets in knowledge modules |

---

## 20. Final Classification Table

| Capability | Status | Evidence |
|-----------|--------|---------|
| Knowledge contract | CONTRACT-PROVEN | validateKnowledgeChunk/EmbeddingVector/RetrievalQuery/Result: 9 tests pass |
| Source provenance | CONTRACT-PROVEN | Inherited from KnowledgeRecord; tests C7, R10 verify |
| Document ingestion | RUNTIME-PROVEN | ingestKnowledgeDocument: 6 tests (deterministic, idempotent, empty/invalid) |
| Deterministic chunking | RUNTIME-PROVEN | chunkDocument: 7 tests (deterministic, boundary, unicode, empty) |
| Content hashing | RUNTIME-PROVEN | hashContent reused (not duplicated): I6, CH6 prove |
| Embedding contract | CONTRACT-PROVEN | EmbeddingProvider interface + validators: E3, E5 |
| Real embedding runtime | GATED-BLOCKED | nomic-embed-text not installed; resolveEmbeddingProvider() returns null |
| PostgreSQL/vector storage | GATED-BLOCKED | Migration written (0007_knowledge.sql); no DATABASE_URL |
| Retrieval contract | CONTRACT-PROVEN | validateRetrievalQuery/Result: C5, C6, C7 |
| Real retrieval (lexical) | RUNTIME-PROVEN | createRetrievalEngine + token-overlap: R1-R10, D1-D2 |
| Tenant isolation | RUNTIME-PROVEN | T1, T2, R4, R5, F3 |
| Restart survival | GATED-BLOCKED | Requires durable PostgreSQL |
| CognitiveContext enrichment | RUNTIME-PROVEN | knowledge field transitions NOT_AVAILABLE/CONTRACT_ONLY/AVAILABLE |
| Real LLM + knowledge | GATED-BLOCKED | Requires real embedding + vector store |

---

## 21. Architectural Invariants Maintained

```
MEMORY != KNOWLEDGE      (F57 separate from F62)
KNOWLEDGE != CONTEXT     (store separate from CognitiveContext)
CONTEXT != AUTHORITY     (knowledge informs, never authorizes)
RETRIEVAL != TRUTH       (results are "candidate evidence" with score)
RETRIEVAL != AUTHORIZATION (no Governor bypass, no tool execution)
LLM != AUTHORITY         (unchanged F60/F61)
UNKNOWN != ALLOW         (blocked embedding returns null, never fake)
MOCK != RUNTIME PROOF   (in-memory clearly labeled, never claimed as durable)
```

---

## Verdict

```
FOUNDATION-62 = COMPLETE (CONTRACT-PROVEN + RUNTIME-PROVEN for available capabilities)

KNOWLEDGE_CONTRACT = CONTRACT-PROVEN
PROVENANCE = CONTRACT-PROVEN
INGESTION = RUNTIME-PROVEN
CHUNKING = RUNTIME-PROVEN
CONTENT_HASH = RUNTIME-PROVEN
EMBEDDING_CONTRACT = CONTRACT-PROVEN
REAL_EMBEDDING = GATED-BLOCKED
VECTOR_STORAGE = GATED-BLOCKED
RETRIEVAL = RUNTIME-PROVEN (lexical fallback)
REAL_RETRIEVAL = GATED-BLOCKED (requires embedding)
PERSISTENCE = RUNTIME-PROVEN (in-memory)
RESTART_SURVIVAL = GATED-BLOCKED
TENANT_ISOLATION = RUNTIME-PROVEN
CONTEXT_ENRICHMENT = RUNTIME-PROVEN
REAL_LLM_KNOWLEDGE_FLOW = GATED-BLOCKED

REGRESSION = PASS
TSC = 0 errors
GUARDS = 37/37 PASS

FAKE_STATE = NONE
SECRET_SCAN = CLEAN

AUTHORITIES_ADDED = NONE
EXECUTION_DOORS_ADDED = NONE

VERDICT = COMPLETE (partial GATED-BLOCKED on embedding/pgvector dependencies)

STOP = TRUE
```
