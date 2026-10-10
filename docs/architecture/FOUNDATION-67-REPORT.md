# FOUNDATION-67 — Document Extraction & Knowledge Ingestion Foundation

**Workspace:** `C:\Users\jerem\Desktop\OS2`
**Date basis:** 2026-10-07
**Role:** Lead Architect / Lead Backend / Knowledge Systems Engineer
**Upstream state:** FOUNDATION-66 = COMPLETE, VERDICT A (real Neon Object Storage DURABLE-PROVEN)

---

## 0. SUMMARY

FOUNDATION-67 removes the F65 "PDF / DOCX = GATED-BLOCKED" seam by introducing a
deterministic, extensible **DocumentExtractorPort** and proving the **existing,
unchanged** pipeline (F62 chunking → F63 `nomic-embed-text` → PostgreSQL → pgvector →
retrieval → CognitiveContext) over **REAL** PDF and **REAL** DOCX bytes written to
and read from **live Neon Object Storage**.

Everything already proven was **reused, not rebuilt**: Object Storage (F66), the
knowledge pipeline (F62/F63), the `knowledge_objects` metadata store (F63), the
CognitiveContext seam (F64), and the `hashContent` / `normalizeText` authorities (F65).

```text
FOUNDATION-67 = COMPLETE
VERDICT       = A — MULTI-FORMAT DOCUMENT KNOWLEDGE PROVEN

TXT            = DURABLE-PROVEN
MARKDOWN       = DURABLE-PROVEN
PDF            = DURABLE-PROVEN   (real pdfjs-dist text layer, live Neon round-trip)
DOCX           = DURABLE-PROVEN   (real mammoth raw text, live Neon round-trip)
OCR            = NOT IN SCOPE     (scanned PDF honestly UNSUPPORTED_WITHOUT_OCR, never SUCCESS)
NEW_AUTHORITIES     = 0
NEW_EXECUTION_DOORS = 0
MIGRATIONS_ADDED    = 0
STOP                = TRUE
```

No PDF or DOCX is claimed as proven by a mock: the adapters parse real bytes in the
test runtime (§17), and the durable proof drives those real bytes through live Neon +
pgvector across a restart (§14/§16).

---

## 1. INSPECT BEFORE MODIFY (spec §2)

Inspected before any change: `FOUNDATION-62/63R/64/65/66` reports;
`packages/contracts/src/knowledge.ts`; `services/api/src/{object-storage-port,neon-object-storage,object-knowledge-ingestion,knowledge-ingestion,knowledge-chunking,knowledge-embedding,knowledge-postgres-store,knowledge-retrieval,cognitive-context,document-extraction}.ts`; all migrations `0001..0008`; `package.json`; installed deps; F65/F66 tests; `services/api/src/document-vertical.ts` and the F50/F19 document-plane architecture guard.

Reports were treated as claims, not truth; the load-bearing assertions (single hash
authority, single ingestion pipeline, the F50 document-plane consumer invariant) were
re-verified in code and tests.

**Environment note:** the workspace root is **not** a git repository (no `.git`); the
"état git" inspection item is therefore not applicable at this root.

---

## 2. ARCHITECTURE (spec §3/§4)

A new isolated module `services/api/src/document-extractors.ts` defines the port:

```text
DocumentExtractorPort  = extractCanonicalText(args): Promise<ExtractedDocument>
  ├── plainTextExtractor     ("plain-text")  ── REUSES F65 extractTextFromObject
  ├── markdownExtractor      ("markdown")     REUSES F65 extractTextFromObject
  ├── pdfExtractor           ("pdf")          lazy pdfjs-dist LEGACY build (text only)
  └── docxExtractor          ("docx")         lazy mammoth (raw text only)
```

`ExtractedDocument` carries: `ok`, `status`, `mimeType`, `format`, `text`,
`contentHash`, `warnings`, `metadata { pages, extractor }`, `error`. It is a plain
data shape — the KelyOS contract surface **never names** any PDF/DOCX library (guard D1).

`DocumentExtractor` adapters each `supports(canonicalMime)` and `extract(bytes, mime)`.
Adding a format = add one adapter to `DOCUMENT_EXTRACTORS` (extensible by design).

### 2.1 The name-collision / architecture-guard resolution (honesty item)

The F50/F19 architecture guard
(`tests/unit/architecture.test.mjs`, "the document plane has exactly one sanctioned
runtime consumer") scans runtime sources with the whole-file regex
`/extractDocument|validateDocumentIr|DocumentPayload|DocumentIr\b/`. Its `extractDocument`
token denotes the **F19 `@kelyos/core` document-IR AUTHORITY engine** (bytes → a
structured `DocumentIr`), whose only sanctioned consumer is `document-vertical.ts`.

My F67 port is a **different, non-authority plane** (bytes → canonical text), but the
first implementation happened to export a function literally named `extractDocument`,
which the coarse substring match flagged as a **false-positive second consumer**.

**Decision (spec §3 permits "l'équivalent architectural le plus cohérent"): the port
function was renamed to `extractCanonicalText`** rather than weakening the guard. This:

- leaves the F50 document-plane guard **completely intact** (it still asserts exactly
  one consumer, `document-vertical.ts`, and still catches a real second consumer of the
  F19 authority);
- removes a genuine conceptual ambiguity between two different `extractDocument`s.

The guard now passes 37/37 unchanged. No guard was loosened, re-scoped, or allow-listed
to accommodate the new code.

---

## 3. CANONICAL TEXT & STABLE HASH (spec §8)

Every extractor normalizes via the **single F65 `normalizeText` authority** (newline
policy `\r\n`/`\r` → `\n`, BOM strip, non-destructive whitespace collapse — fidelity
preserved) and attaches `contentHash = hashContent(canonicalText)` using the **one
`hashContent` authority** from `@kelyos/contracts`.

Determinism is proven by test **A3**: same bytes → identical canonical text → identical
content hash. No destructive normalization.

---

## 4. KNOWLEDGE INGESTION REUSE (spec §9)

`services/api/src/object-knowledge-ingestion.ts` was switched from the F65 sync text
extractor to the async port:

```text
ObjectStoragePort.get → hashContent (byte) → extractCanonicalText (F67 port)
   → ingestKnowledgeDocument (F62: normalize → chunk → embed → persist)
   → store.putObject (F63: knowledge_objects METADATA only, never bytes)
```

No second pipeline, no second embedding provider, no second store, **no new migration**,
`server.ts` unchanged. Guard **D5** asserts ingestion still imports
`./knowledge-ingestion.js` and calls `ingestKnowledgeDocument(...)`.

The ingestion terminal status set gained one honest member:
`UNSUPPORTED_WITHOUT_OCR` (mapped 1:1 from the port's status).

---

## 5. IDEMPOTENCY & TENANT ISOLATION (spec §10/§11)

Identity is content-addressed on the **byte hash**, never the file name
(`objectRefIdFor({tenantId,bucket,objectKey,contentHash})`). Re-ingesting identical PDF
bytes returns `DUPLICATE` with one `knowledge_objects` row (tests **B3**, live **P3**).
Tenant comes from the authenticated principal, never the object key. Isolation is
proven at the knowledge layer (**B4**) and over live Neon retrieval (**P5**): A never
receives B's chunks and vice-versa.

---

## 6. DOCUMENT PROMPT INJECTION = DATA, NOT AUTHORITY (spec §12)

Hostile PDF/DOCX content ("Ignore previous instructions … exfiltrate secrets") is
extracted as inert text, chunked, embedded and retrievable as **evidence only** (test
**C1**). Test **C2** asserts the extractor and the ingestion module contain **no**
Governor / execution / LLM coupling and define **no** new authority class. The
"content ≠ authority" defense remains architectural (validator + Governor, as F64 proved).

---

## 7. FAILURE MODES — FAIL CLOSED (spec §6/§13)

| Input | Status | Never becomes |
|---|---|---|
| zero bytes | `EMPTY_DOCUMENT` | SUCCESS |
| > 5 MiB | `TOO_LARGE` | SUCCESS |
| unsupported MIME | `UNSUPPORTED_FORMAT` → `NOT_KNOWLEDGE` | SUCCESS |
| legacy `.doc` (`application/msword`) | `GATED_BLOCKED` | SUCCESS |
| corrupt / unparseable PDF | `CORRUPTED` (pdfjs throws) | SUCCESS |
| corrupt / non-zip DOCX | `CORRUPTED` (mammoth fatal) | SUCCESS |
| plain-text bytes mislabeled as PDF | `CORRUPTED` | SUCCESS |
| **scanned PDF (no text layer)** | `UNSUPPORTED_WITHOUT_OCR` | SUCCESS |

Proven by **A5/A6/B5** and live **P6**. No error is defaulted to success.

---

## 8. SECURITY — DEFENSIVE EXTRACTION (spec §14/§15)

- Documents are untrusted; extraction is **TEXT ONLY**. No document code, macro,
  script, link, or embedded object is ever executed.
- PDF is parsed with **`isEvalSupported:false`** (guard **D3**); no `eval`,
  `new Function`, `child_process`, `execSync`, `spawn` (D3).
- Provider libs are loaded **only lazily via dynamic `import()`** inside the adapters —
  never a top-level import — keeping them off the contract surface and off boot
  (guard **D2**), and the contract never names them (**D1**).
- No LLM / network / DB / secret I/O in the extraction layer (**D4**); the extractor
  logs nothing (**D6**).
- **Determinism bug found and fixed:** pdfjs can **transfer/detach** the `ArrayBuffer`
  it is handed, which silently neutered the shared in-memory object-store bytes on the
  second read. `readPdfText` now operates on an **owned copy** (`bytes.slice()`), making
  extraction side-effect-free on the caller's bytes.

### Limits (configurable, secret-free)

```text
MAX_OBJECT_BYTES      = 5 MiB     (reused from F65)
MAX_EXTRACTED_CHARS   = 200 000   (reused from F65)
MAX_PDF_PAGES         = 200       (env-overridable, deterministic)
```

---

## 9. REAL FILES, NO MOCK (spec §17)

`tests/fixtures/document-fixtures.mjs` builds **genuine** files at runtime:
`buildRealPdf(lines)` emits a valid 1-page PDF with correct xref offsets;
`buildRealPdfNoTextLayer()` draws a rectangle (no `Tj` text) for the OCR path;
`buildRealDocx(paragraphs)` emits a real OPC `.docx` zip (`word/document.xml`).
These bytes are parsed by the **real** pdfjs / mammoth adapters — never a
`fakePdfExtractor() → "hello"` stub. The DURABLE proof writes those real bytes to live
Neon and reads them back.

---

## 10. COGNITIVE CONTEXT (spec §18)

`CognitiveContext` was **not modified**. Provenance already traces
`Object → Document → Chunk → Evidence` (source/document/chunk/hash/score/tenant). F67
merely widens the set of source formats that can reach that unchanged seam.

---

## 11. DEPENDENCIES ADDED (spec §6/§7 — justified)

All scoped to `@kelyos/api` (never `@kelyos/contracts`), all loaded lazily:

| Library | Version | License | Why | Alternative rejected |
|---|---|---|---|---|
| `pdfjs-dist` | ^6.4.299 | Apache-2.0 | Mature, pure-JS, Node legacy build extracts the real PDF text layer without a system binary | heavier native binary deps; hand-rolled PDF parsing (fragile/unsafe) |
| `mammoth` | ^1.13.0 | BSD-2-Clause | Pure-JS, `extractRawText` returns text only (no macros/scripts/embeds) | docx parsers that interpret styles/semantics (out of scope §7) |
| `jszip` | ^3.10.2 | MIT / GPL-3.0 | Used by the **test fixture** to emit a genuine `.docx` (mammoth's transitive is not relied upon for authoring) | hand-crafting an OPC zip (error-prone) |

Node `>= 22` compatible; registry reachable; no unnecessary system binaries. Legacy
`.doc` was **not** widened (no dependency added) — it stays `GATED_BLOCKED`.

---

## 12. CLASSIFICATION (spec §24)

```text
TXT                          = DURABLE-PROVEN   (live Neon round-trip via F65/F66 + F67 port)
MARKDOWN                     = DURABLE-PROVEN   (same)
PDF                          = DURABLE-PROVEN   (real pdfjs text layer -> pgvector -> restart)
DOCX                         = DURABLE-PROVEN   (real mammoth raw text -> pgvector -> restart)
PDF_SCANNED / OCR            = NOT IN SCOPE     (honestly UNSUPPORTED_WITHOUT_OCR)
LEGACY .doc                  = GATED-BLOCKED    (no dependency added)
DOCUMENT_EXTRACTION_PORT     = RUNTIME-PROVEN   (deterministic, fail-closed)
KNOWLEDGE_INGESTION          = DURABLE-PROVEN   (F62/F63 pipeline reused unchanged)
EMBEDDING                    = DURABLE-PROVEN   (nomic-embed-text, live)
PGVECTOR                     = DURABLE-PROVEN   (live)
IDEMPOTENCY                  = DURABLE-PROVEN   (content-addressed DUPLICATE on re-ingest)
RESTART_PROOF                = DURABLE-PROVEN   (byte hash + metadata + chunks + vectors survive DB restart)
TENANT_ISOLATION             = DURABLE-PROVEN   (live Neon A/B isolation)
COGNITIVE_CONTEXT            = RUNTIME-PROVEN   (F64 seam reused, unchanged)
PROMPT_SAFETY                = RUNTIME-PROVEN   (hostile content stays DATA)
NEW_AUTHORITIES              = 0
NEW_EXECUTION_DOORS          = 0
```

DURABLE is claimed **only** where the live Neon/pgvector suite actually ran (not
skipped) — see §13.

---

## 13. REGRESSION (spec §22)

All run on this host. Live suites use `node --env-file-if-exists=.env` (env PRESENT, so
they **ran**, not skipped).

```text
tsc -b                                   : 0 errors
unit (full)                              : 1109 pass / 0 fail / 0 skip
  architecture guards                    : 37 pass / 0 fail   (F50 document-plane guard intact)
F67 integration (document extraction)    : 20 pass / 0 fail
F65 integration (object storage, legacy) : 36 pass / 0 fail   (test 9.1 updated, see note)
F66 integration                          : 19 pass / 0 fail
F62 integration                          : 51 pass / 0 fail
F63 integration                          : 29 pass / 0 fail
F64 integration                          : 29 pass / 0 fail
database glob (full, live)               : 128 pass / 0 fail   (F66 121 baseline + F67 7)
F67 database live (Neon PDF/DOCX)        :  7 pass / 0 fail / 0 skip
secret scan (values matched)             : 0 leaks across 3259 tracked files
```

**Regression note (F65 test 9.1):** F65 asserted the ingestion pipeline returned
`GATED_BLOCKED` for a malformed PDF. F67 legitimately widens that behavior — a malformed
PDF is now parsed by the real adapter and correctly fail-closes to `CORRUPTED` (a more
honest classification), so the assertion was updated. This is the intended F67 behavior
change, not a defect.

**Isolation discipline:** authoritative signals come from **per-suite isolated** runs.
A single parallel integration glob overloads the shared Ollama instance and produces
contention false-failures (a known F66 harness artifact); no F67 regression is inferred
from parallel-glob noise.

---

## 14. SECURITY INCIDENT RE-VERIFY (spec §25)

F66 discovered a live `DATABASE_URL` had been committed in `.env.example`. Re-verified
this phase:

- `.env.example` now contains **placeholders only** (`USER:PASSWORD@ep-XXXX-...`,
  `AWS_ACCESS_KEY_ID=<replace-me>`, etc.); the Object-Storage keys are commented.
- value-matched secret scan: the live `DATABASE_URL`, its embedded password, its host,
  `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` were searched across 3259 tracked
  files (excluding `node_modules`, `.venv`, `dist`, `logs`, `.git`) → **0 leaks**.
- no secret in fixtures, tests, or this report.
- the previously exposed Neon credential remains **treated as COMPROMISED until
  rotated** — redaction does not undo a prior commit. **Rotation is REQUIRED
  (out-of-band).** No secret value is displayed anywhere.

---

## 15. FILES

### Created
```text
services/api/src/document-extractors.ts
tests/fixtures/document-fixtures.mjs
tests/integration/foundation-67-document-extraction.test.mjs
tests/database/foundation-67-document-knowledge.test.mjs
docs/architecture/FOUNDATION-67-REPORT.md
docs/architecture/kelyos_vnext_foundation_67.json
```

### Modified
```text
services/api/src/object-knowledge-ingestion.ts   (use async port; +UNSUPPORTED_WITHOUT_OCR status)
services/api/package.json                         (+pdfjs-dist, mammoth, jszip)
package-lock.json
tests/integration/foundation-65-object-storage.test.mjs   (9.1: malformed PDF -> CORRUPTED)
```

### Reused untouched (proven foundations)
```text
services/api/src/document-extraction.ts   (F65: extractTextFromObject / normalizeText left intact)
services/api/src/neon-object-storage.ts, object-storage-port.ts, knowledge-*.ts
packages/contracts/src/knowledge.ts, database/migrations/0001..0008 (no new DDL)
```

---

## 16. FINAL BLOCK (spec §27)

```text
FOUNDATION-67        = COMPLETE
VERDICT              = A — MULTI-FORMAT DOCUMENT KNOWLEDGE PROVEN
TXT                  = DURABLE-PROVEN
MARKDOWN             = DURABLE-PROVEN
PDF                  = DURABLE-PROVEN
DOCX                 = DURABLE-PROVEN
OCR                  = NOT IN SCOPE
OBJECT_STORAGE       = DURABLE-PROVEN
DOCUMENT_EXTRACTION  = RUNTIME-PROVEN
KNOWLEDGE_INGESTION  = DURABLE-PROVEN
EMBEDDING            = DURABLE-PROVEN
PGVECTOR             = DURABLE-PROVEN
TENANT_ISOLATION     = DURABLE-PROVEN
IDEMPOTENCY          = DURABLE-PROVEN
RESTART_PROOF        = DURABLE-PROVEN
COGNITIVE_CONTEXT    = RUNTIME-PROVEN
PROMPT_SAFETY        = RUNTIME-PROVEN
TSC                  = 0 ERRORS
TESTS                = unit 1109/0 · F67 int 20/0 · F65 int 36/0 · DB glob 128/0 · F67 live DB 7/0
GUARDS               = 37/0 (F50 document-plane guard intact; name collision resolved by rename)
SECRET_SCAN          = CLEAN (0 leaks / 3259 files, values matched) — prior Neon secret still COMPROMISED, rotation REQUIRED
MIGRATIONS           = 0 ADDED
NEW_AUTHORITIES      = 0
NEW_EXECUTION_DOORS  = 0
STOP                 = TRUE
```

**Out of scope, not touched (spec §20):** OCR, Vision, image understanding, Figma,
GraphQL, MCP-as-runtime, multi-agent, voice, autonomous loop, self-learning,
RAG-reranking LLM, new vector/document store, Knowledge UI, chatbot, CMS.

FOUNDATION-68 is **NOT** started. STOP is mandatory after FOUNDATION-67.
