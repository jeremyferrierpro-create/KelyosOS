# FOUNDATION-28 — LOCAL MODEL & INFRASTRUCTURE CERTIFICATION

**Mode:** STRICT / FORENSIC / EVIDENCE-FIRST
**Hierarchy of truth:** real code > real tests > real guards > *measured* infrastructure > reports > hypotheses.
**Verdict:** **A — CERTIFIÉ** — awarded for the precise F28 claim: on THIS real machine, with THIS measured VRAM, a real local model (`qwen3:1.7b`) was installed, loaded, run through the EXISTING governed path (`Governor → AIGateway → OllamaProvider → model`), produced genuine measured inference, and released cleanly, with zero parallel authority and a clean regression.
**The single question F28 answers:** *"On this real machine, with this real VRAM, which local model can KelyOS actually run through its governed path, and with what objective evidence?"* → **qwen3:1.7b, evidenced below.**
**STOP:** `true` — **FOUNDATION-29 = NOT STARTED.**

---

## 1. État initial (baseline)

`tsc -b --force` **EXIT 0**; suite **1023 tests / 468 suites / 1006 pass / 0 fail / 17 skipped** (re-measured identical to the F27 final BEFORE any F28 edit). Legacy `OS2/.env` SHA256 `C7EEAF…5CF5C`. Ollama reachable with **0 installed models** at F27 close.

## 2. Audit (forensic, before modification)

Read the real path end-to-end: `services/api/src/inference-engine.ts` (`runControlledInference` gates: **Gate 0** shape/identity → **Gate 1** `isCertified` + `isLocalAllowed` (registry) → **Gate 2** durable idempotence → **Gate 3** `gateway.modelAvailability` (real `/api/tags`) → **Gate 4** reservation → load → `gateway.request` → release); `packages/governor/src/{governor,admission,registry,gateway,config,providers/ollama}.ts`; the F26 compositor; the F27 bridge; F27 tests; architecture guards 14a/14n/14o/14p. **Finding:** the only thing between the working governed path and a real inference was (a) a certified, budget-fitting registry entry and (b) an actually installed model.

## 3. Matériel (measured, not assumed)

GPU **Quadro P2000**, `nvidia-smi`: total **5120 MiB**, idle used **1067 MiB**, free **3943 MiB**. Driver **582.78**. CUDA compute capability **6.1** (Maxwell). The spec's "~3.90 Go réellement disponibles" hypothesis is **MEASURED true** (3943 MiB free). Capacity was read from the live tool, never inferred from the card name.

## 4–5. GPU / VRAM

Single device (0). No other compute app held VRAM. Ollama **version 0.35.1**. Initial `ollama list` = **empty**; `ollama ps` = **empty** (nothing loaded, nothing resident — zero-model-at-boot honoured).

## 6. Ollama

`/api/tags` → 200 `{models:[]}`; `/api/ps` → 200 `{models:[]}` before install. The **real** `OllamaProvider` (localhost:11434) is the SOLE authorized backend IO; the gateway is the SOLE frontier.

## 7. Modèle candidat

**Candidate A = `qwen3:1.7b`** (Ollama library, Q4_K_M, ~1.4 GB, 2.03B params). It was the first and only candidate tested; **Candidate B (`gemma3:1b`) was NOT needed** because A passed every certification measure.

## 8. Justification du candidat

A is small enough to load fully on-GPU within the measured ~3943 MiB free with a real safety margin (below), speaks the chat task the governed path issues, and stays strictly under the 3584 MiB local admission budget. Selection was driven by measurement, not preference.

## 9. Installation (controlled infra operation)

`ollama pull qwen3:1.7b` — a **host infrastructure operation, NOT performed or automated inside KelyOS code**. Installed: `qwen3:1.7b`, digest id `8f68893c685c`, size **1.4 GB**. KelyOS never pulls/downloads (provider `load()` only loads an already-installed model).

## 10. Chargement

`/api/generate` first touch cold-loaded the model to GPU: `load_duration ≈ 12.87 s` (first ever load), subsequent loads `≈ 3–8 ms` (resident). The governed path reproduced this via `gateway.loadModel`.

## 11. Mesures VRAM (V0–V5)

| Stage | GPU used | GPU free |
|-------|----------|----------|
| V0 idle | 1067 | 3943 |
| V1 installed, not loaded | 1067 | 3943 |
| V2/V3 loaded + inference (2048 ctx probe) | 2582 | 2428 |
| V4 peak — 3 sequential | 2578 | ~2430 |
| V4' peak — **governed** path, default ctx | **2784** | **2226** |
| V5 after release | 1075 | 3935 |

Resident model footprint ≈ **1708 MiB** (governed-path peak − idle baseline). `ollama ps` empty again after release.

## 12. Inférence réelle (through the KelyOS governed path)

`runControlledInference` with `qwen3:1.7b` (real `OllamaProvider`, no stub) returned **status OK**, `provider: "ollama"`, `aiGateway: "CALLED"`, real non-empty output (e.g. *"The answer to 2 + 2 is 4."* / *"2 + 2 equals 4."*), **measured** usage (prompt≈24 / completion≈109 / total≈133 tokens), `durationMs ≈ 2.1–2.4 s`, reused `ExecutionProof.finalized = true`. **No mock, no fixture, no simulation.**

## 13. Chemin Governor → Gateway → Provider → Model

Exactly **ONE** `gateway.request` per pass (`gateway.calls === 1`); admission 100% delegated to the single Governor; the Ollama frontier reached only through the gateway. **§13 Test E:** a second concurrent decide returns **DEFER** (`MAX_LOCAL_AI_CONCURRENCY = 1`), never a second load. Fail-closed matrix verified: absent model → `BLOCKED / MODEL_NOT_INSTALLED` (infer NOT called); unreachable backend → `BLOCKED / OLLAMA_UNAVAILABLE`; non-certified model → `DENIED / MODEL_NOT_CERTIFIED` (gateway untouched); provider error → `BLOCKED` with guaranteed release (`activeCount === 0`).

## 14. Development Loop réel (with the certified model)

The F27 bridge `runGovernedDevelopmentLoop` driven with the real model composed the FULL chain: **INPUT → CONTEXT → AI_REQUEST → AI_RESULT → IR → ARTIFACT → RENDERED → OBSERVATION → PROOF**, every stage `EXECUTED` (AI_RESULT is now a real result, not `NOT_PROVIDED`). Honesty preserved: the loop `nature` stays `CONTRACT_EXECUTED` and the bridge `realLocalModelInference` / `realInferenceProven` stay literal **false** — a real model producing output does not, by F28 §16, make every business capability real.

## 15. STOP / CANCEL

Unchanged from F27: STOP is normal bounded termination (PROOF EXECUTED); CANCEL aborts composition (artifact null, downstream SKIPPED, distinct loopId) and is never converted into a fake success. Verified by F28-09.

## 16. Stabilité

Three sequential real inferences: no crash, no OOM, VRAM stable (2578 → 2558 → 2553 MiB, no upward drift → no leak), coherent answers ("42", "red"). Defined-before-test count = 3 sequential + the 2 governed passes.

## 17. Performance mesurée (descriptive only)

Cold load ≈ 12.87 s; warm inference ≈ 2.1–2.4 s for ~110–360 generated tokens at temp 0.1 / 2048 ctx; `ollama` reports `eval_duration`/`load_duration`/`eval_count`/`prompt_eval_count`, surfaced as measured `usage` + `durationMs`. No "performant" claim is made — no acceptance criterion was set for throughput.

## 18. Provenance

Reuses the single F16 `Provenance` / `ExecutionProof` — no new provenance authority. Real identity recorded where measured (provider `ollama`, model `qwen3:1.7b`); fields the infrastructure did not supply (model version/digest at the contract, exact timestamp) stay `UNKNOWN`, never invented.

## 19. Tests

`tests/unit/foundation-28.test.mjs` — **F28-01..F28-13**, 17 tests / 17 pass / 0 fail (deterministic, seam-based, no real infra required). `tests/integration/foundation-28-runtime.test.mjs` — **F28-RT-01..03**, 3 tests / 3 pass; runs the REAL `OllamaProvider` against the installed model and **skips honestly** (never a fake PASS via fallback) if the backend is down or the model is absent. No artificial tests were added to inflate counts.

## 20. Guards

**No new architecture guard was warranted** (F28 §23: "Ne pas ajouter un guard simplement pour augmenter le nombre de guards") — F28 introduced **no new surface**: the only source change is a registry DATA entry. The existing boundary guards (14a endpoint, 14n network frontier, 14o gateway-only inference, 14p single Ollama boundary) already enforce that the certified model is reached ONLY through Governor → Gateway → the single provider. Architecture suite stays **30/30/0**. (One transient self-inflicted failure — the certification comment tripped 14m/14p token scans because those scans do not strip comments — was fixed by rewording the comment, never by loosening a guard.)

## 21. Régression

`tsc -b --force` **EXIT 0**. Final suite **1043 tests / 484 suites / 1026 pass / 0 fail / 17 skipped**. Delta vs F27: **+20 tests** (17 unit + 3 runtime), **+16 suites**, **+20 pass**, fail unchanged at **0**, skipped unchanged at **17**. No test removed, disabled or weakened.

## 22. Limitations

- Certification is of ONE model on ONE machine (Quadro P2000, Maxwell cc 6.1, ~3.9 GiB free). It does not generalize to other hardware.
- `measuredVramMiB()` in the registry still reports `UNKNOWN` for the runtime VRAM probe — the measurement is recorded in the report/registry planning value, not turned into a fabricated live sampler inside the product.
- The loop bridge deliberately keeps `realLocalModelInference:false`; F28 certifies the INFERENCE layer's real OK, it does not relabel the loop's contract nature.

## 23. Classification (honesty)

```
Ollama reachable                     = MEASURED
qwen3:1.7b installed                 = MEASURED / PROVEN
Model loaded on GPU (no OOM)         = MEASURED
Real inference through governed path = RUNTIME-PROVEN (status OK, provider ollama, real output, measured usage)
Governor admission (ALLOW/DEFER)     = RUNTIME-PROVEN
Single-slot release (activeCount 0)  = RUNTIME-PROVEN
Fail-closed (absent/unknown/down)    = PROVEN (unit seam + F27 runtime)
VRAM peak 2784 MiB / free 2226 MiB   = MEASURED
Development Loop with real result    = RUNTIME-INTEGRATED (all stages EXECUTED) at CONTRACT nature
Loop realLocalModelInference         = false (never promoted, §15)
Vision Engine                        = NOT_PROVEN
Voice / STT / TTS                     = NOT_PROVEN
Figma / Mermaid / HTML export         = NOT_PROVEN
CRM / ERP / Production runtime        = NOT_PROVEN
```

## 24. Verdict

**A — CERTIFIÉ** for the precise, measured claim: a real local model runs through KelyOS's EXISTING governed path on this real hardware within measured VRAM, with fail-closed behavior and a clean regression, and NO unproven capability declared real. This is **not** a global "production-ready" nor a claim that Vision/Voice/Figma/CRM are operational.

## 25. STOP

```
FOUNDATION-28 = COMPLETE
STOP = TRUE
FOUNDATION-29 = NOT STARTED
```

Une infrastructure. Un modèle candidat à la fois. Une preuve réelle. Puis STOP.
