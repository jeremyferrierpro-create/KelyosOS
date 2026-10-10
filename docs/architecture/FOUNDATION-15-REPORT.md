# FOUNDATION-15 — INTÉGRATION LIVE DU RESOURCE GOVERNOR

**Mission :** brancher le Resource & Model Governor (FOUNDATION-14) sur le chemin
d'exécution IA réellement utilisé par KelyOS vNext, afin que le Governor devienne la
véritable porte d'admission du runtime IA — sans créer deux autorités concurrentes,
sans contournement (no-bypass), en préservant NO-LLM-FIRST et les limites matérielles.

**Périmètre strict :** Governor → Gateway → Provider → Runtime uniquement.
Aucune brique Voice / Vision / RAG / Agents / CRM / ERP / Production / UI engagée.

**Verdict :** `P15 — B : GOVERNOR LIVE WITH NON-CRITICAL LIMITATIONS`
**STOP :** TRUE — aucune phase ultérieure engagée sans analyse de ce rapport.

---

## CLASSIFICATION DES PREUVES

Chaque affirmation porte un niveau :
`PROVEN` · `RUNTIME-PROVEN` · `CODE-PROVEN` · `OBSERVED` · `INFERRED` · `UNKNOWN` · `NOT-PROVEN`.

---

## PHASE 0 — BASELINE (avant modification)

| Élément | Résultat | Preuve |
|---|---|---|
| `tsc -b` | EXIT 0 | CODE-PROVEN |
| `npm test` baseline F14 | 365 tests / 348 pass / 0 fail / 17 skipped | OBSERVED |
| Portails architecture 14a / 14m / 14n | verts | CODE-PROVEN |
| `.env` legacy (OS2\OS2) SHA256 | `C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C` | OBSERVED |
| Racine vNext `OS2` | non-dépot git (reset/clean/commit/push impossibles) | OBSERVED |

Chemin runtime tracé réellement (non supposé) : voir PHASE 1.

---

## PHASE 1 — CARTOGRAPHIE DU CHEMIN VIVANT

Le chemin d'exécution IA réel, tracé de l'entrée HTTP jusqu'au `fetch` réseau :

| # | Étape | Fichier | Fonction | Preuve |
|---|---|---|---|---|
| 1 | Entrée requête contrôlée | `services/api/src/inference-engine.ts` | `runControlledInference` | CODE-PROVEN |
| 2 | Gate 0 forme/identité + Gate 1 registre (`isCertified`/`isLocalAllowed`) | idem | gates séquentiels | CODE-PROVEN |
| 3 | Gate 3 disponibilité backend (`gateway.modelAvailability`) | idem | BLOCKED si indisponible | CODE-PROVEN |
| 4 | Gate 4 réservation (`ledger.reserve`) | `packages/governor/src/reservation.ts` | `reserve` | CODE-PROVEN |
| 5 | Chargement + requête | `packages/governor/src/gateway.ts` | `gateway.loadModel` → `gateway.request` | CODE-PROVEN |
| 6 | **Décision d'admission** | `packages/governor/src/gateway.ts:115-116` | `governor.decide(...)` | CODE-PROVEN |
| 7 | Frontière réseau unique | `packages/providers/src/ollama.ts` | `provider.infer` (SEUL `fetch`) | CODE-PROVEN |
| 8 | Classification seule (ne exécute jamais) | `packages/runtime/src/ai-engine.ts:220` | `governor.decide` (évaluation de demande) | CODE-PROVEN |
| 9 | Routage L2 du runtime | `packages/runtime` | `KelyosRuntime.handleText` → gateway | CODE-PROVEN |

**Conclusion :** TOUTE inférence coûteuse transite par `gateway.request` →
`governor.decide` → `provider.infer`. Il existe UNE frontière réseau IA
(`providers/ollama.ts`), gardée par le portail 14n. La classification NO-LLM
(L0_DIRECT) ne touche jamais le gateway.

---

## PHASE 2 — ANALYSE DES DEUX GOUVERNEURS

Deux fonctions coexistaient après F14 :
- `ResourceGovernor.decide()` — porte production actuelle (slot + file + verdicts ALLOW/DENY/DEFER/FALLBACK_EXTERNAL).
- `decideAdmission()` — politique pure ajoutée en F14 (ADMIT/DEFER/DENY/FAIL_CLOSED), **non branchée**.

**Décision d'architecture (INTERDIT : deux governors indépendants) :**
`decideAdmission` devient **LA seule politique d'admission effective**.
`ResourceGovernor.decide` lui **délègue** l'admission locale et ne conserve que :
1. la tenue d'état (occupation du slot exclusif, file d'attente),
2. le chemin externe L3 (permission/confidentialité, orthogonal à l'admission),
3. la mapping du vocabulaire d'admission → verdict de production.

Il n'y a donc **qu'une seule autorité d'admission** dans le runtime.

---

## PHASE 3 — INTÉGRATION

Modifications strictement nécessaires :

- **`packages/contracts/src/index.ts`** (additif) :
  - `AIRequest` += `contextMaxTokens?`, `contextMinRequiredTokens?` (transitoires, jamais persistés ni hachés).
  - `GovernorVerdict` += `admissionVerdict?`, `admissionReason?` (expose FAIL_CLOSED + reasons distincts sans changer le vocabulaire legacy).
- **`packages/governor/src/config.ts`** : ajout `defaultContextCeilingTokens` (8192, plafond de POLITIQUE, pas une mesure) + env `KELYOS_CONTEXT_CEILING_TOKENS`.
- **`packages/governor/src/governor.ts`** :
  - constructeur `ResourceGovernor(cfg = DEFAULT_GOVERNOR_CONFIG)` (config à source unique injectable) ;
  - `getState()` lit `this.cfg` ;
  - `decide()` étapes 3-5 : construit budget + contexte + `SlotState`, appelle `decideAdmission`, puis map :
    `FAIL_CLOSED → DENY(INVALID_REQUEST, admissionVerdict=FAIL_CLOSED)` ;
    `DENY → (si MODEL_UNKNOWN/FORBIDDEN_LOCAL/TOO_LARGE et opt-in cloud valide) FALLBACK_EXTERNAL sinon DENY` ;
    `DEFER → file (DEFER, queuePos) ou DENY QUEUE_FULL_RETRY_LATER si pleine` ;
    `ADMIT → occupe le slot unique → ALLOW/SLOT_GRANTED`.

**Non-régression :** les 125 tests des suites impactées (governor, gateway,
inference-engine, ai-gate, foundation-08) passent inchangés. Side-effects de verdict
préservés (SLOT_GRANTED, SLOT_BUSY, MODEL_SWAP_EXCLUSIVE_BUSY, QUEUE_FULL_RETRY_LATER,
TENANT/TRACE_MISSING).

---

## PHASE 4 — NO-LLM-FIRST

`inference-engine.ts` / `ai-engine.ts` : les opérations déterministes (heure, date,
calcul, CRUD, lecture DB, validation, règles, routage) sont classées `L0_DIRECT` et
**ne traversent jamais** le Governor comme appel IA.

Preuves : `E2E-01` (runtime) → `taskClass=L0_DIRECT`, `aiGateway=NOT_CALLED`,
`governorVerdict=NOT_ASKED`, `provider.calls=0`. Portail existant `e2e-01-zero-llm`
vert. **RUNTIME-PROVEN** (LLM = 0, provider.calls = 0).

---

## PHASE 5 — LLM DEMAND (cas A..F)

| Cas | Scénario | Verdict observe | Provider touché ? | Preuve |
|---|---|---|---|---|
| A | petit modèle admissible | ADMIT → ALLOW | OUI (1×) | RUNTIME-PROVEN (stub) |
| B | modèle > budget local | DENY MODEL_TOO_LARGE | NON | RUNTIME-PROVEN (stub) |
| C | contexte mini > plafond | DENY CONTEXT_TOO_LARGE | NON | RUNTIME-PROVEN (stub) |
| D | GPU occupé | DEFER (GPU_BUSY) | NON | RUNTIME-PROVEN (stub) |
| E | Ollama indisponible | BLOCKED fail-closed | NON | RUNTIME-PROVEN (stub) |
| F | modèle inconnu | DENY MODEL_UNKNOWN (fail-closed) | NON | CODE-PROVEN |

**Nuance documentée (cas F) :** un modèle inconnu est refusé `DENY` avec reason
`MODEL_UNKNOWN` — équivalent sécurité du FAIL_CLOSED (jamais chargé, jamais appelé),
et non un verdict `FAIL_CLOSED` distinct. Limitation non critique (voir VERDICT).

---

## PHASE 6 — PREUVE NO-BYPASS

Falsification : `provider.infer` n'est appelé que si `governor.decide` renvoie ALLOW.
Tests `foundation-15` : chaque DENY / FAIL_CLOSED / DEFER / BLOCKED assert
`provider.calls = 0` et `gateway.calls = 0`. Le portail **14n reste vert** : seuls
`gateway.ts` et `providers/ollama.ts` peuvent `fetch`. Frontière réseau IA unique
confirmée. **CODE-PROVEN + RUNTIME-PROVEN.**

---

## PHASE 7 — CONCURRENCE (GPU exclusif)

Cadre : Quadro P2000 5120 MiB ; budget 3584 MiB ;
`OLLAMA_NUM_PARALLEL=1`, `OLLAMA_MAX_LOADED_MODELS=1` (maxConcurrency=1, maxLoadedModels=1).

- T1 requête unique → ALLOW, activeCount=1.
- T2 deux L2 simultanés → ALLOW puis DEFER (GPU_BUSY), activeCount reste 1.
- T4 même modèle ×2 → ALLOW puis DEFER.
- T5 modèle lourd pendant résident admissible → DENY MODEL_TOO_LARGE (vérifié AVANT
  disponibilité), aucun éviction, un seul modèle résident.

Jamais deux modèles GPU simultanés. **RUNTIME-PROVEN (stub déterministe).**

---

## PHASE 8 — RESOURCE BUDGET

Chaque demande reçoit un budget déterminé AVANT admission, construit par
`resourceBudgetFrom(cfg, {modelWeightMiB, contextTokens, minRequiredTokens})` :
VRAM (`vramCapMiB`/`gpuAllocationMiB`), contexte, modèle, task class, provider,
concurrency. Une dimension inconnue reste `null` (jamais inventée) ; un budget
structurellement invalide → `FAIL_CLOSED`. **CODE-PROVEN.**

---

## PHASE 9 — CONTEXT BUDGET

Distinctions préservées :
- sous plafond → ADMIT (`CONTEXT_OK`) ;
- minimum requis > plafond → DENY `CONTEXT_TOO_LARGE` (≠ `MODEL_TOO_LARGE`, assert) ;
- plafond non défini / budget malformé → `INVALID_BUDGET` → FAIL_CLOSED.

Pour un modèle sans fenêtre contextuelle connue, le contexte ne gating pas par défaut
(minRequired = null) → `lfm2.5` ADMIT toujours (non-régression). **CODE-PROVEN.**

---

## PHASE 10 — PROVIDER EXTERNE

Contrat défini uniquement (pas d'intégration runtime externe, inutile à cette phase) :
Local Ollama vs External Provider. Le chemin L3 n'est déclenché que pour une demande
**déjà autorisée** (opt-in explicite + redaction + dataClass PUBLIC/INTERNAL) et **ne
produit jamais d'escalade GPU**. Sans provider externe configuré :
`EXTERNAL_PROVIDER_NOT_CONFIGURED`, provider local non touché.

Aucun provider externe réel disponible → **NOT_PROVEN** (runtime). Non simulé.

---

## PHASE 11 — OBSERVABILITÉ

`DecisionRecord` expose uniquement : `tenantId`, `traceId`, `taskClass`,
`requestedModel`, `activeModel`, `governorVerdict`, `reason`, (+ `admissionVerdict`,
`admissionReason`). Le `getState()` est numérique/enum.

Assert : le prompt confidentiel **n'apparaît jamais** dans le record sérialisé ; aucun
secret / token / DATABASE_URL. **CODE-PROVEN.**

---

## PHASE 12 — TESTS D'ARCHITECTURE

Maintenus et verts : **14a, 14f, 14g, 14m, 14n**.
Garanties : Gateway unique, Provider frontière unique, Governor unique (délégation à
`decideAdmission`, pas d'implémentation d'une seconde politique), absence de bypass,
moteurs réutilisant les autorités injectées (pas de `new ResourceGovernor`/`new AIGateway`).
**CODE-PROVEN (suite architecture 18/18).**

---

## PHASE 13 — TESTS E2E

`tests/e2e/foundation-15.test.mjs` (provider stub, sans réseau) :
- E2E-01 déterministe → LLM 0 ;
- E2E-02 admissible → ADMIT → gateway → provider → résultat ;
- E2E-03 modèle lourd → DENY, Ollama non appelé ;
- E2E-04 contexte trop grand → DENY CONTEXT_TOO_LARGE, Ollama non appelé ;
- E2E-05 GPU occupé → DEFER, jamais un second chargement ;
- E2E-06 Ollama indisponible → fail-closed BLOCKED, aucune inférence.

**RUNTIME-PROVEN (stub).**

---

## PHASE 14 — RÉGRESSION (vs baseline F14)

| Métrique | Baseline F14 | Après F15 | Delta |
|---|---|---|---|
| `tsc -b` | EXIT 0 | EXIT 0 | = |
| npm test — tests | 365 | 385 | +20 |
| pass | 348 | 368 | +20 |
| **fail** | 0 | **0** | = |
| skipped (DB, `DATABASE_URL` absent) | 17 | 17 | = |
| suites | — | 93 | — |

**Aucun FAIL masqué.** Les suites Governor/F14/F15 + architecture repassées isolément :
75 tests / 22 suites / 0 fail.

---

## PHASE 15 — LIMITE MATÉRIELLE

Aucun modèle lourd réel utilisé. Budget respecté partout (P2000 5120 MiB, envelope
KelyOS 3584 MiB, parallel=1, loaded=1). Aucun test ne charge deux modèles.
**CODE-PROVEN / OBSERVED.**

---

## PHASE 16 — SÉCURITÉ

Non modifiés : authority model, Operator, SocGuard, tenant security, voiceAddress,
PresentationIdentity. Le Governor reste **Resource Admission**, jamais Permission ni
Authorization. Le chemin externe L3 (permission/confidentialité) est traité
orthogonalement à l'admission et ne confère aucune autorité métier au Governor.
**CODE-PROVEN.**

---

## PHASE 17 — GIT / INTÉGRITÉ

- Aucun `reset` / `clean` / `commit` / `push` (racine vNext non-dépôt git).
- Legacy `OS2\OS2\.env` SHA256 inchangé : `C7EEAF…5CF5C`.
- Legacy OS2 non modifié ; seules les sources vNext (`packages/*`, `services/*`, `tests/*`) ont évolué.
- Diff restreint aux fichiers d'intégration listés en PHASE 3 + tests F15.

**OBSERVED.**

---

## VERDICT

### `P15 — B : GOVERNOR LIVE WITH NON-CRITICAL LIMITATIONS`

**Acquis (niveau A) :** le Governor est la véritable porte d'admission du chemin
vivant. `decideAdmission` est l'unique politique effective ; `ResourceGovernor.decide`
lui délègue l'admission locale. Aucune requête coûteuse ne contourne l'admission ;
DENY / FAIL_CLOSED / DEFER / BLOCKED n'appellent jamais le provider (provider.calls =
0). NO-LLM-FIRST, GPU exclusif, budget déterminé avant admission, contexte distinct du
modèle, observabilité rédactée, portails 14a/14f/14g/14m/14n verts, régression 0 FAIL.

**Limites non critiques (classent B et non A) :**
1. **Cas F (modèle inconnu)** : rendu comme `DENY MODEL_UNKNOWN` (fail-closed
   équivalent) et non comme un verdict `FAIL_CLOSED` distinct.
2. **Inférence Ollama réelle non exécutée** pendant F15 : preuves runtime via provider
   stub déterministe (respect des limites matérielles + reproductibilité). La preuve
   réseau réelle a été établie aux phases antérieures (F08/F09/F11).
3. **Provider externe** : contrat défini, **NOT_PROVEN** en runtime (aucun fournisseur réel ;
   non simulé, Phase 10 autorise explicitement cet état).

Ces limites sont documentées et n'affectent pas l'invariant de sécurité central :
**le Governor est live et aucune inférence ne le contourne.**

---

## STOP

**STOP = TRUE.** Après FOUNDATION-15, aucune brique (Voice, Vision, RAG, Agents, CRM,
ERP, Production, UI) n'est engagée sans analyse de ce rapport par l'opérateur.
