# KelyOS vNext — Aria Forensic Audit (KELYOS-ARIA-FORENSIC)

> Target: `D:\ALL_JARVIS\aria\` (aria 1.0.0). Mode: READ-ONLY forensic.
> No Aria code was copied into KelyOS vNext. Gemini claims treated as
> hypotheses; every row below was verified against the repository directly.
> Verdict scale: KEEP_CONCEPT / ADAPT_CONCEPT / REBUILD_CONCEPT / REJECT /
> UNKNOWN / LICENSE_BLOCKED.

## 1. Identity (OBSERVED)

| Fact | Source |
|---|---|
| name `aria`, version `1.0.0`, `private: false`, license `Apache-2.0` | `package.json:1-6` |
| "AI operating system in your browser", Next.js 16 + React 19 + TS5 + Tailwind 4 | `package.json`, `README.md:1-58` |
| Copyright 2026 Sumanth, Apache-2.0 full text | `LICENSE:1-179` |
| 45 source files under `src/`; only 2 test files | `src/**/*.test.ts` glob |
| ADRs: 0001 brain-agnostic runtime, 0002 real effects in simulated mode | `docs/adr/` |

## 2. Capability forensic matrix

| CAPABILITY | SOURCE FILE | FUNCTION / CLASS | ACTUAL BEHAVIOR | DEPENDENCY | SECURITY IMPLICATION | KELYOS RELEVANCE | VERDICT |
|---|---|---|---|---|---|---|---|
| deterministic routing | `src/lib/simEngine.ts` (`isMission`, `INTENTS`) | `planMission()`, `isMission()` | Regex keyword match → agent assignment; chatter otherwise | `nanoid` only | none (pure) | KelyOS router already stricter (L0-L4 + taskClass + confidence) | REJECT (ours superset) |
| LLM routing (local) | `src/lib/runtime/localBrain.ts` | `loadLocalModel()`, `localComplete()` | REAL lazy WebLLM (`CreateMLCEngine`), Llama-3.2-1B / Qwen2.5-0.5B/1.5B, requires `navigator.gpu` | `@mlc-ai/web-llm` | model weights from CDN cache; GPU fingerprinting | Local-model idea noted; WebGPU phase explicitly out of scope for FOUNDATION-02 | REJECT (phase K; CONCEPT ONLY) |
| LLM routing (remote) | `src/app/api/chat/route.ts`, `src/lib/realEngine.ts` | `POST /api/chat`, `callReal()` | BYO-key proxy to Anthropic (`claude-3-5-haiku-latest`) / OpenAI (`gpt-4o-mini`), history sliced to 10, `max_tokens 1024` | user-supplied key, per-request | key in request body; no server-side persistence (comment claim) | KelyOS L3 requires opt-in + redaction + dataClass gate; Aria has none of that | REJECT (weaker privacy) |
| model gateway | — | NOT_FOUND | No single frontier: `localBrain`, `/api/chat`, `/api/search`, `/api/image`, direct Wikipedia/Pollinations calls coexist | — | N/A | Confirms KelyOS gateway invariant is an improvement, not a copy | REBUILD_CONCEPT (ours already) |
| model governance | — | NOT_FOUND | No VRAM/slot/queue/TTL logic anywhere | — | OOM / parallel-load risk in browser | KelyOS ResourceGovernor has no Aria equivalent | REJECT (nothing to adopt) |
| zero-LLM boot | `src/store/useOS.ts`, `src/store/useAria.ts` | `brain: "simulated"` default | OBSERVED: default brain is the template engine; no model at boot | none | none | Same invariant, weaker proof (no gateway counter, no `/api/ps` check) | ADAPT_CONCEPT (our BootProof counter is the stronger form) |
| simulated engine | `src/lib/simEngine.ts` | `simulateOutput()`, `synthesize()`, `smallTalk()` | Template strings + `pick()` randomness + keyword extraction; explicitly "believable output" | none | user may mistake template for reasoning | Anti-pattern for KelyOS: deterministic tools must be truthful, never "believable" | REJECT (deception risk) |
| tool registry | `src/lib/runtime/tools.ts:121-124` | `TOOLS = { web_search, image_gen }` | Only 2 registered tools; `run_python`/`run_js`/`write_file` exist as UI strings + ad-hoc calls, NOT in registry | — | registry does not reflect actual capabilities → audit gap | KelyOS ToolRegistry (explicit register + allowlist + schema) is the fix | REBUILD_CONCEPT (ours already) |
| tool execution (JS) | `src/lib/runtime/exec.ts:20-80` | `runJs()` via Blob-Worker + `new Function(userCode)`, 5s timeout | REAL execution, no approval gate, no permission model | browser Worker | arbitrary user code runs without consent step; `new Function` string compilation | KelyOS defers code exec to a specialized phase WITH gates | REJECT (no-gate exec) |
| tool execution (Python) | `src/lib/runtime/exec.ts:89-169` | `runPython()` via Pyodide CDN + `runPythonAsync` | REAL CPython/WASM, lazy `<script>` inject from `cdn.jsdelivr.net` | Pyodide (MPL-2.0), CDN availability | third-party script injection; CDN pinning risk; MPL-2.0 file-level copyleft on Pyodide itself | No KelyOS relevance before sandbox phase | REJECT + LICENSE note |
| agent registry | `src/lib/agents.ts` | `AGENTS: Record<AgentId, Agent>` (atlas/sage/forge/quill/iris/ledger/echo) | Static in-memory map with name/role/system-prompt; no DB, no permissions | none | `agentId ≠ permission` not enforced anywhere | Static roster shape is sane; KelyOS needs authority separation | ADAPT_CONCEPT (shape only) |
| task graph | `src/lib/types.ts` (`Subtask.deps`), `src/store/useAria.ts:475-487` | 3-phase `atlas await → Promise.all(core) → echo await` | Fixed 3-phase fan-out, NOT a generic DAG (no topo sort, no cycle detection) | none | none | KelyOS Operator (phases post-F02) can do better | REJECT (too weak) |
| event bus | `src/lib/runtime/types.ts:65-67`, `src/store/useAria.ts` | `RuntimeEvent`, `bus: AgentMessage[]` (capped 200) | Type exists but orchestrator posts bespoke chat messages; no dispatch/subscription | none | trace loss (cap, no persistence) | KelyOS EventStore (typed, append-only, per-run) is the fix | REBUILD_CONCEPT (ours already) |
| run registry | — | NOT_FOUND | `missions[]` in zustand + localStorage; no states, no transitions, no STOP/CANCEL distinction | `localStorage` | state loss, no audit | Nothing to adopt | REJECT |
| approvals | — | NOT_FOUND (grep `permission/approval/allowlist/policy/confirm`: no hits) | Code execution + network calls proceed without human gate | — | L4 actions ungated | KelyOS ApprovalStore is novel vs Aria | REJECT (gap in Aria) |
| security policy | — | NOT_FOUND | No SOC, no RLS, no audit hash, no secret redaction | — | — | Nothing to adopt | REJECT |
| filesystem | — | NOT_FOUND (`node:fs`, OPFS, file pickers: no hits) | Virtual `FileDoc[]` in store only | — | — | KelyOS defers real FS to gated phase (same caution, stronger) | REJECT |
| code execution gate | — | NOT_FOUND | see tool execution rows | — | — | — | REJECT |
| web search | `src/lib/runtime/tools.ts:26-49`, `src/app/api/search/route.ts` | `searchWeb()` → `/api/search` → Tavily + DuckDuckGo + Wikipedia (parallel) | REAL live search; static build falls back to direct Wikipedia | Tavily key (server), public APIs | third-party data untrusted (no provenance tags in Aria) | KelyOS will need provenance + tenant tags when search arrives | ADAPT_CONCEPT (parallel fan-in; add provenance) |
| memory/persistence | `src/store/useOS.ts:239`, `src/store/useAria.ts:525` | zustand `persist` → `localStorage` (`aria-os`, `aria-data`) | Client-only, no server DB, no sqlite/postgres/prisma | browser storage | XSS → full state theft; no tenant isolation | KelyOS Postgres + RLS is the opposite trade-off | REJECT (browser-local) |
| streaming | `src/store/useAria.ts:71-84` | `typeStream()` (5 chars / 14 ms) | FAKE streaming (typewriter over complete text) | none | misrepresents latency/progress | KelyOS must stream real tokens or not claim streaming | REJECT (deceptive) |
| cancellation | `src/lib/runtime/exec.ts:59`, `src/lib/voice.ts:54` | `worker.terminate()` on timeout; `speechSynthesis.cancel()` | Timeout kill + TTS cancel only; no AbortController, no user cancel of missions | — | runaway missions un-cancellable | KelyOS CANCEL_REQUESTED→CANCELLED covers this | REBUILD_CONCEPT (ours already) |
| multi-agent | `src/store/useAria.ts:479-483` | `Promise.all(core.map(runTask))` | Parallel fan-out of template outputs; no isolation, no per-agent budget | — | — | Shape only | ADAPT_CONCEPT (shape only) |
| observability | — | NOT_FOUND (otel/pino/logger: no hits) | No metrics, no traces | — | undebuggable in production | KelyOS DecisionRecord + event log already ahead | REJECT |
| UI (web desktop) | `src/components/os/*`, `src/components/apps/*` | WindowManager, Dock, Desktop, Assistant, Agents, Code, Terminal… | Full macOS-style desktop; presentation + authority MIXED (store writes from UI) | `framer-motion`, `zustand` | UI is authority (writes state directly) | KelyOS UI rule (presentation-only) is the correction | ADAPT_CONCEPT (visual identity only, post-F02) |
| voice | `src/lib/voice.ts`, `VoiceOrb.tsx` | `speak()` / TTS cancel | Browser speech synthesis wrapper | Web Speech API | none notable | Channel-only design (KelyOS plan §11) unaffected | UNKNOWN (not deep-audited) |
| vision | `generateImageUrl()` → Pollinations | external image URL, no validation | Keyless third-party generation, proxied or direct | `image.pollinations.ai` | prompt + IP leak to third party; no validator | KelyOS vision requires IR+validators; incompatible | REJECT |
| tests | `src/lib/simEngine.test.ts`, `src/lib/runtime/tools.test.ts` | ~17 `it`s on templates + markdown format | No tests for brains, exec, stores, routes, components | `vitest` | untested exec path ships to users | KelyOS 1-test-1-property rule stands | REJECT (weaker suite) |

## 3. License matrix (verified from the repo, not the README)

| COMPONENT | LICENSE | COPY_ALLOWED | CONCEPT_ALLOWED | ATTRIBUTION_REQUIRED | KELYOS_ACTION |
|---|---|---|---|---|---|
| Aria project code (`src/`, `app/`) | Apache-2.0 (`LICENSE`, Copyright 2026 Sumanth; `package.json:6`) | YES (with license copy + change notices + attribution retention) | YES | YES if redistributed | NO COPY (nothing improves KelyOS; decision recorded) |
| `@mlc-ai/web-llm ^0.2.84` | Apache-2.0 (upstream) | YES | YES | n/a (not vendored) | NOT INTEGRATED (WebGPU phase out of scope) |
| `zustand`, `nanoid`, `next`, `react` | MIT | YES | YES | n/a (not vendored) | NOT INTEGRATED (no frontend in F02) |
| Pyodide (CDN runtime, not vendored) | MPL-2.0 (upstream project) | n/a (loaded at runtime) | YES | n/a | REJECT (CDN script injection incompatible with KelyOS security posture) |
| Pollinations image API | Proprietary / keyless third-party service | NO (service, not code) | NO (external AI without governance) | n/a | REJECT |
| Tavily / DuckDuckGo / Wikipedia APIs | Third-party services | NO | YES (parallel fan-in pattern) | per ToS | CONCEPT ONLY (fan-in; no key added, no call added) |
| OpenAI / Anthropic APIs (BYO-key proxy) | Proprietary | NO | NO (no-governance proxy) | n/a | REJECT |

## 4. Comparison: Aria (real) vs KelyOS vNext (FOUNDATION-01 + 02)

| CAPABILITY | ARIA (observed) | KELYOS FOUNDATION (01+02) | DECISION |
|---|---|---|---|
| deterministic routing | regex intents → agents | L0-L4 + taskClass + AI_REQUIRED + CLARIFY/REFUSE | KEEP (KelyOS ahead) |
| LLM routing | 3-brain fallback (sim → api → local) | Router → AI Gateway → Governor (ALLOW/DENY/DEFER/FALLBACK_EXTERNAL) | KEEP (governed; Aria fallback order sim-first normalizes fake output — we refuse this) |
| model gateway | none (5+ call sites) | `packages/governor/src/gateway.ts` sole frontier | KEEP |
| model governance | none | 1-slot, swap exclusif, queue 20, TTL unload | KEEP |
| zero-LLM boot | default sim brain (weak proof) | BootProof + gateway counter + `/api/ps` check | KEEP (stronger) |
| tool registry | 2 entries, ad-hoc shadow tools | 7 declared tools, schema validation, tenant allowlist | KEEP |
| tool execution | ungated Worker/Pyodide | policy → risk → approval → run lifecycle → events | KEEP |
| agent registry | static 7-agent map | not built yet (post-F02) | CONCEPT ONLY (static roster shape) |
| task graph | fixed 3-phase fan-out | not built yet (post-F02) | CONCEPT ONLY (fan-out shape; generic DAG still required) |
| event bus | capped chat array | append-only typed EventStore | KEEP |
| run registry | none | 7 states, validated transitions, STOP≠CANCEL | KEEP |
| approvals | none | PENDING→APPROVED/REJECTED/EXPIRED, TTL→DENY | KEEP (novel vs Aria) |
| security policy | none | tenant gate, RLS DDL, audit hash, secret redaction, import lint | KEEP |
| browser automation | screenshot scripts (`scripts/shots_*.mjs`, puppeteer-core dev) | none (specialized phase) | REJECT |
| filesystem | virtual only | deferred to gated phase | KEEP course |
| code execution | ungated | deferred to gated phase | KEEP course |
| web search | live, no provenance | deferred (provenance required when built) | CONCEPT ONLY (parallel fan-in) |
| memory/persistence | localStorage | DataStore + Postgres DDL + RLS | KEEP |
| streaming | fake typewriter | none claimed (honest) | KEEP course |
| cancellation | timeout kill only | CANCEL_REQUESTED→CANCELLED | KEEP |
| multi-agent | template fan-out | deferred | CONCEPT ONLY |
| UI | full web desktop | deferred (§16 plan) | CONCEPT ONLY (visual identity later) |
| voice | speech-synthesis wrapper | deferred (channel design stands) | UNKNOWN (not deep-audited) |
| vision | external keyless gen | deferred (IR+validators required) | REJECT current form |
| local model execution | real WebLLM lazy | deferred (governor ready) | CONCEPT ONLY (lazy-load pattern; model IDs differ) |
| external AI fallback | BYO-key proxy, no redaction | opt-in + redacted + dataClass gate, provider not configured = explicit DENY | KEEP (stricter) |

## 5. Per-proposal decisions

| ARIA COMPONENT | WHY | EVIDENCE | LICENSE | KELYOS CONTRACT AFFECTED | SECURITY IMPACT | HARDWARE IMPACT | DECISION |
|---|---|---|---|---|---|---|---|
| `Brain` interface (simulated\|api\|local) | single interface, orchestrator decoupled | `runtime/types.ts`, ADR-0001 | Apache-2.0, attribution if copied | none (already covered by `LocalModelProvider`/`ExternalAIProvider`) | neutral | none | CONCEPT ONLY (already satisfied; no code taken) |
| ADR-0002 "real effects in sim mode" (intelligence vs capability split) | matches KELYOS LLM-invariant | `docs/adr/0002-*`, `useAria.ts` Forge/Sage paths | Apache-2.0 | none (already enforced: tools run without LLM) | positive if kept gated | none | ADAPT_CONCEPT (principle adopted; our gates stricter) |
| parallel search fan-in (`Promise.all([ddg, wiki])`) | latency | `app/api/search/route.ts:106` | service ToS | future search tool contract (provenance fields required) | untrusted-data tagging required | none | CONCEPT ONLY (deferred) |
| static agent roster shape | clarity | `lib/agents.ts` | Apache-2.0 | future agent registry (authority split required) | must add `agentId ≠ permission` | none | CONCEPT ONLY (deferred) |
| WebLLM lazy-load pattern | VRAM caution | `localBrain.ts` (dynamic import + singleton) | Apache-2.0 | future provider (governor already mandates lazy + unload) | weights provenance TBD | P2000 untested for these IDs | CONCEPT ONLY (deferred to hardware phase) |
| everything else (proxy, exec, storage, streaming, templates) | — | see §2 | mixed | — | negative or neutral | — | REJECT |

Net: **zero lines of Aria code integrated, zero Aria dependencies added.**
Two principles reinforced (capability/intelligence split; lazy local models),
both already present in the KelyOS plan — the audit upgrades them from
INFERRED to OBSERVED-elsewhere. That is an acceptable outcome per mission §20.
