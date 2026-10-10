# FOUNDATION-14 — RESOURCE & MODEL GOVERNOR : CODE

**Statut : PREMIÈRE PHASE CODE du Governor — phases 0 à 6 IMPLÉMENTÉES ET PROUVÉES. Phases 7+ NON FOURNIES (spécification tronquée).**

Mission : implémenter le Resource & Model Governor de KelyOS vNext conformément à la
spécification FOUNDATION-13. Aucune feature métier. Aucune escalade automatique.
Aucun modèle chargé au démarrage.

Machine cible (contrainte absolue) : HP Z4 G4 — Xeon W-2125 (4C/8T) — ~34 Go RAM —
Quadro P2000 5120 MiB VRAM — Windows 11 Pro — Ollama natif — WSL2 abandonné.
`OLLAMA_NUM_PARALLEL=1`, `OLLAMA_MAX_LOADED_MODELS=1`. Budget local admissible :
**< 3,5 Go VRAM** (3584 MiB). Tout dépassement est NON ADMISSIBLE (jamais de fallback
RAM/swap).

---

## 0. VERDICT GLOBAL

**P14-CODE : ADMIS AVEC LIMITES.**

Les phases explicitement fournies par la mission (0 → 6) sont implémentées,
compilées (`tsc -b` EXIT 0) et couvertes par des tests déterministes **26/26 VERT**.
La suite complète reste **VERTE (0 FAIL)** et les gardes d'architecture sont intactes.
Le legacy OS2 est **IMMUTABLE** (SHA256 inchangé).

Limites assumées :

1. La spécification est **tronquée à la fin de la PHASE 6** (« qwen3:0.6b → budget OK
   → ADMIT »). Les phases 7+ (axes CPU/tâche/audio mesurés, provider externe contrôlé
   nouvelle génération, wording exact des tests G1..G10 et du verdict) ne sont **pas
   fournies** et ne sont donc **pas** implémentées au-delà de ce que la phase 2 expose
   déjà (les axes non-GPU sont *déclarés* dans le contrat `ConcurrencyBudget` mais
   restent `UNKNOWN`/null ; seule la porte GPU est physiquement pilotée, comme avant).
2. `decideAdmission` est un module de politique **nouveau, pur et testé**, mais il
   **n'est pas encore branché** sur le chemin d'exécution vivant du gateway. Le
   `ResourceGovernor.decide` existant reste la porte unique en production (non-régression
   volontaire). Ce branchage est l'étape suivante logique, hors du périmètre prouvé ici.

---

## 1. PHASE 0 — BASELINE (PROUVÉE)

État réel documenté **avant** toute modification :

- **Git** : la racine vNext `C:\Users\jerem\Desktop\OS2` **n'est PAS un dépôt Git
  autonome**. Aucun dépôt n'a été créé arbitrairement. `git status/HEAD/diff` ne sont
  PAS disponibles pour le vNext.
- **Legacy immuable** : le dossier legacy est `C:\Users\jerem\Desktop\OS2\OS2`.
  SHA256 de `OS2\OS2\.env` =
  `C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C`
  (**identique à la baseline F12 → intouché**).
- **TypeScript** : `node node_modules\typescript\bin\tsc -b` → **EXIT 0**.
- **Tests** (baseline, sans `DATABASE_URL`) : **337 tests / 320 pass / 0 fail / 17 skipped**
  (les 17 skipped sont les tests base de données, faute d'URL). Flakiness de timing
  connue sous concurrence : un run peut afficher des échecs temporaires ; un run propre
  redonne le compte vert ci-dessus.
- **PostgreSQL** : non requis pour cette mission ; `DATABASE_URL` absent du processus.

## 2. PHASE 1 — CARTOGRAPHIE (PROUVÉE)

Lecture intégrale de `FOUNDATION-13-RESOURCE-MODEL-GOVERNOR.md` et
`kelyos_vnext_foundation_13.json`. Constat central de F13 confirmé : **le Governor
existe déjà** (`packages/governor` : registry, governor, gateway, classifier, lifecycle,
reservation, providers/ollama). La mission F14 **n reconstruit pas** ce qui existe ;
elle comble les manques identifiés.

| Composant | Existe | Conforme F13 | À modifier | À créer |
|---|---|---|---|---|
| ResourceBudget composé | Non | — | — | ✅ contrat `contracts` |
| ContextBudget + réduction | Non | — | — | ✅ `context-budget.ts` |
| Caps VRAM (source unique) | Épars (constantes registry) | Partiel | ✅ | ✅ `config.ts` |
| Model Registry (coût/admissible) | Oui (F07) | Partiel | ✅ (champ coût + gate <3,5 GiB) | ✅ modèles exemples |
| Admission mesurée (ADMIT/DEFER/DENY/FAIL_CLOSED) | Partiel (governor ALLOW/DENY/DEFER/FALLBACK) | — | — | ✅ `admission.ts` |
| ResourceGovernor (porte unique) | Oui | Conforme | non (préservé) | — |
| Classifier (sans modèle) | Oui | Conforme | non | — |
| Gateway / provider Ollama | Oui | Conforme | non | — |
| AXEs CPU/tâche/audio mesurés | Non | — | — | **NON FAIT (tronqué)** |
| Provider externe nouvelle génération | Non | — | — | **NON FAIT (tronqué)** |

## 3. PHASE 2 — RESOURCE BUDGET (PROUVÉE)

Contrat **composé et déterministe** ajouté dans `packages/contracts/src/index.ts` :

- `VramBreakdown` : `modelWeightMiB`, `kvCacheMiB`, `contextMiB`, `runtimeOverheadMiB`,
  `gpuAllocationMiB` (décomposition de *planification*, pas une mesure).
- `ContextBudget` : `maxContextTokens` (plafond dur) + `minRequiredTokens`.
- `ConcurrencyBudget` : `gpu` (porte physique) + `task`/`cpu`/`audio` (déclarés, null=UNKNOWN).
- `ResourceBudget` : englobe VRAM, RAM, CPU, durée, nombre de modèles, concurrence, contexte.
- `validateResourceBudget` : validation structurelle **fail-closed**, **pure**.
- `AdmissionResult`, `ADMISSION_VERDICTS`, `ADMISSION_REASONS`.

**Aucune estimation opaque par LLM** : toute dimension inconnue reste `null` (UNKNOWN).
La validation **refuse la collapse** : `minRequiredTokens > maxContextTokens` **n'est
pas** une erreur structurelle du budget (un budget est une enveloppe de politique) —
cela devient le verdict distinct `CONTEXT_TOO_LARGE` à l'admission. Voir §7.

Vérifié par les tests **G1-1 / G1-2 / G1-3**.

## 4. PHASE 3 — CONTEXT BUDGET (PROUVÉE)

`packages/governor/src/context-budget.ts` :

- `estimateTokensApprox` : heuristique déterministe `CHARS_PER_TOKEN = 4` (pas de
  tokenizer réel, pas de LLM).
- `reduceToTokenBudget` : troncature pour tenir sous le plafond ; **ne gonfle jamais**.
- `evaluateContextBudget` : réduit, puis si le **minimum requis dépasse le plafond** →
  `CONTEXT_TOO_LARGE` ; plafond indéfini → `INVALID_BUDGET` (fail-closed). **Jamais
  d'escalade automatique** vers une fenêtre plus grande ou un modèle plus lourd.

Distinction garantie des trois familles de refus :
`CONTEXT_TOO_LARGE` ≠ `MODEL_TOO_LARGE` ≠ `RESOURCE_UNAVAILABLE`/`GPU_BUSY`.

Vérifié par **G4 / G5 / G7-3**.

## 5. PHASE 4 — VRAM GOVERNOR (PROUVÉE)

Source de configuration **unique** `packages/governor/src/config.ts` :

- `DEFAULT_GOVERNOR_CONFIG` = `{ vramTotalMiB: 5120, vramCapMiB: 4600,
  localModelBudgetMiB: 3584 (= 3,5 GiB), maxLoadedModels: 1, maxConcurrency: 1, queueMax: 20 }`.
- `resolveGovernorConfig(env)` : variables `KELYOS_VRAM_TOTAL_MIB`,
  `KELYOS_VRAM_CAP_MIB`, `KELYOS_LOCAL_MODEL_BUDGET_MIB`, `KELYOS_MAX_LOADED_MODELS`,
  `KELYOS_MAX_AI_CONCURRENCY`, `KELYOS_GOVERNOR_QUEUE_MAX`. Bornées, **fail-closed**
  (`GovernorConfigError` code `GOVERNOR_CONFIG_INVALID`) si malformé/hors-plage ;
  refuse un budget local > plafond dur. **Ne lit jamais** `DATABASE_URL`, n'émet aucun secret.
- `registry.ts` **importe désormais ces valeurs** (les anciennes constantes
  `VRAM_TOTAL_MIB`/`VRAM_CAP_MIB`/… sont re-exportées depuis la config : mêmes noms,
  mêmes valeurs, comportement préservé).
- Gate strict `< 3,5 GiB` : `isLocalAllowed(modelId, cfg)` / `localDenyReason(modelId, cfg)`
  rejettent tout modèle dont l'estimation VRAM est `>= localModelBudgetMiB`
  (nouvelle raison `MODEL_EXCEEDS_LOCAL_BUDGET`), en plus du plafond dur.

Sécurité : modèle inconnu → DENY ; modèle > budget → DENY ; GPU réservé → DEFER ;
second modèle → DEFER (swap exclusif) ; dépassement → **jamais chargé**.
**Chemin interdit** lourd → VRAM saturée → RAM → swap : non concevable par construction.

Vérifié par **G2 / G3-3**.

## 6. PHASE 5 — MODEL REGISTRY (PROUVÉE, ADDITIVE)

- Champ additif `ModelEntry.cost?: number | null` (coût de planification, **jamais**
  une mesure, **jamais** une borne de sécurité). null = UNKNOWN.
- Quatre modèles d'exemple **DÉCLARÉS** (F13 §10), chacun `status: CANDIDATE`,
  `certification: CANDIDATE`, `availability: UNKNOWN`, `licenseClass: UNVERIFIED`,
  `contextSizeTokens: null`, `cost: null` :
  - `qwen3:0.6b` (500 MiB), `qwen2.5:3b` (2200), `llama3.2:3b` (2100), `phi3:mini` (2300).
  Tous sous le budget 3584 MiB → admissibles.
- **Aucun téléchargement** ; **aucune mesure inventée** ; l'inconnu reste `UNKNOWN`.
- Non-régression : les 4 entrées d'origine sont inchangées ; `llama3.1:8b` reste
  `EXTERNAL_ONLY` ; `certifyModel` exige toujours une preuve réelle ; `listModels().length >= 3`.

Vérifié par **G3-1 / G3-2**.

## 7. PHASE 6 — ADMISSION (PROUVÉE)

`packages/governor/src/admission.ts` — fonction **pure et déterministe**
`decideAdmission(input)` → `AdmissionResult` (ADMIT / DEFER / DENY / FAIL_CLOSED).

Ordre codant la priorité de sécurité matérielle (§4) :

1. budget structurellement invalide → **FAIL_CLOSED** ;
2. modèle non admissible en local → **DENY** (`MODEL_UNKNOWN` / `MODEL_FORBIDDEN_LOCAL` /
   `MODEL_TOO_LARGE`) — vérifié **avant** la disponibilité : un modèle trop gros n'est
   jamais chargé, même GPU libre ;
3. contexte au-dessus du plafond → **DENY CONTEXT_TOO_LARGE** (sans escalade) ;
4. GPU occupé → **DEFER GPU_BUSY** ;
5. file pleine → **DENY QUEUE_FULL** ;
6. second modèle résident différent → **DEFER MODEL_SWAP_EXCLUSIVE_BUSY** ;
7. sinon → **ADMIT**.

Exemple de la mission : `qwen3:0.6b` (slot libre, budget OK) → **ADMIT**. Vérifié.

Vérifié par **G6-1 / G7 / G8 / G9**, plus **G10** (non-régression : le
`ResourceGovernor` existant ALLOW toujours un modèle certifié et DEFER la seconde
demande concurrente).

## 8. FICELAGE / EXPORTS

`packages/governor/src/index.ts` exporte désormais `config.js`, `context-budget.js` et
`admission.js`. Aucun de ces modules ne référence l'endpoint réseau, l'IO ou le gateway
→ gardes d'architecture 14a / 14m / 14n **inchangés et vérifiés** (18/18 VERT).
`ResourceGovernor` **n'a pas** été branché sur `decideAdmission` (voir Limite 0.2).

## 9. PREUVES D'EXÉCUTION

- Build : `tsc -b` → **EXIT 0**.
- `tests/unit/foundation-14.test.mjs` : **26 tests / 26 pass / 0 fail**.
- `tests/unit/architecture.test.mjs` : **18 / 18 pass** (portes réseau et classifier
  sans modèle préservées).
- Suite complète (`npm test`, sans `DATABASE_URL`) : **365 tests / 348 pass / 0 fail / 17 skipped**.
- Intégrité legacy : SHA256 `.env` = `C7EEAF…` (**inchangé**).
- Scan secrets des nouveaux fichiers (`config`/`context-budget`/`admission`/`registry`/`contracts`) :
  **AUCUNE** occurrence de `DATABASE_URL`/`localhost:11434`/clé/secret/mot de passe.

## 10. INVARIANTS PRÉSERVÉS

- Porte unique vers l'IA coûteuse ; frontière réseau unique.
- Classification déterministe L0→L4 ; **NO-LLM-FIRST** (aucune action L0/L1 convertie
  en appel LLM).
- Créneau GPU exclusif = 1 ; `MAX_LOADED_MODELS=1` ; file d'attente ; DEFER.
- Fallback sans escalade GPU ; fail-closed ; autorité ⊥ permission.
- Observabilité redacted (l'`AdmissionResult` n'expose que des compteurs, jamais de prompt).
- Legacy OS2 immuable ; vNext non-Git (constaté, non forcé).

## 11. PROCHAINES ÉTAPES HORS PÉRIMÈTRE PROUVÉ

1. Brancher `decideAdmission` sur le chemin vivant du gateway (remplacer/augmenter
   `ResourceGovernor.decide`) avec tests d'intégration.
2. Phases 7+ de la mission (fournir le texte manquant) : axes CPU/tâche/audio **mesurés**,
   provider externe contrôlé, stratégie de test G1..G10 exacte, verdict et STOP.

---

**STOP = TRUE.** FOUNDATION-14 est terminée pour son périmètre fourni (phases 0–6).
Aucune phase supplémentaire ne doit être engagée sans la suite de la spécification
(tronquée à la phase 6) ou une nouvelle instruction explicite.
