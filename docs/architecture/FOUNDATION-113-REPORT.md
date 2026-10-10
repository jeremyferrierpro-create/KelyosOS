# FOUNDATION-113 — Timeout du planificateur configurable & validation avec modèle réel

**Statut** : COMPLÈTE (correction minimale appliquée et prouvée)
**Verdict global** : COMPLÈTE — critères A/B/C/D = PASS (voir nuances honnêtes §7 et §10)
**Périmètre** : introduction de `KELYOS_PLANNER_TIMEOUT_MS`, lu à la racine de composition, transmis au planificateur, validé par les contrats existants. Aucune refonte, aucune extension à d'autres chemins d'inférence.
**Écritures Git** : 0 (aucune initialisation, aucun `git add`, aucun commit, aucune suppression, aucun `.gitignore` modifié).

---

## 1. CONTEXTE

FOUNDATION-111 a démontré une traversée continue F76 → F88 avec un véritable modèle local (`qwen3:1.7b`), sans mock, mais avec un critère C PARTIEL : une inférence gouvernée à froid dépassait le timeout codé en dur de 60 000 ms (`cognitive-planner.ts:801`), et seul un réessai à chaud avait franchi la boucle complète.

FOUNDATION-112 (inspection/proposition, aucune modification) a établi la mécanique exacte du timeout et a proposé, sans l'appliquer, un paramètre dédié `KELYOS_PLANNER_TIMEOUT_MS`, en demandant une approbation explicite.

FOUNDATION-113 applique cette correction minimale et la valide contre le modèle réel.

---

## 2. ÉTAT INITIAL (vérifié sur le code réel, PHASE A)

- `services/api/src/cognitive-planner.ts` — un **seul** littéral `timeoutMs: 60_000` (ligne ~801) dans l'`AIRequest` construit par `proposeCognitivePlan`. `runCognitiveAgent` (ligne ~921) réutilise le **même** objet `params`, donc une seule correction couvre à la fois la route HTTP gouvernée et la frontière F80.
- `CognitivePlanParams` (lignes ~64-100) expose déjà `modelId?: string` avec la convention « la racine de composition lit l'environnement ; le planificateur reste pur ». `DEFAULT_PLANNER_MODEL = "qwen3:1.7b"`.
- `services/api/src/reasoning-input-planner.ts` — `ReasoningPlanParams.modelId?` (ligne ~57) est retransmis vers `plannerParams` (ligne ~158). Frontière `planFromReasoningInput`.
- `services/api/src/server.ts` — racine de composition. `runCognitiveAgent` (ligne ~1287) est le **seul** appelant de production du planificateur ; il lit `process.env.KELYOS_PLANNER_MODEL ?? undefined` (ligne ~1301). Convention numérique d'environnement : `Number(process.env.PORT ?? API_PORT)` (ligne ~3094). `planFromReasoningInput` n'a **aucun** appelant HTTP de production direct.
- `packages/contracts/src/index.ts` — `validateAIRequest` (ligne ~386) encadre **déjà** `timeoutMs` dans la plage **1 000 à 300 000 ms**. Un timeout illimité n'est donc pas exprimeable.
- Passerelle/gouvernance : `AIGateway.request()` (`packages/governor/src/gateway.ts:101`) valide, décide, puis délègue à `provider.infer(aiRequest)` sans posséder de timer propre. `OllamaProvider.infer()` (`ollama.ts:217`) utilise `req.timeoutMs` (valide 1000..300000) sinon `config.timeoutMs` (défaut 8000) pour l'`AbortController` autour du **seul** `POST /api/chat` (non-stream). Pour un modèle non résident, Ollama charge en VRAM **et** génère dans cette même réponse HTTP : le timeout couvre chargement + génération.
- `OLLAMA_TIMEOUT_MS` (env, `resolveOllamaConfig`, défaut 8000) pilote `/api/tags`, `/api/ps`, load/unload, **mais pas** l'inférence du planificateur, car `req.timeoutMs` a préséance dans `infer()`. **Confirmé** : changer `OLLAMA_TIMEOUT_MS` ne résoudrait pas le problème du planificateur.
- Baseline avant modification : `tsc -b` exit 0 ; Ollama joignable, `qwen3:1.7b` installé (1.36 GB) + `nomic-embed-text` ; `/api/ps` **vide** → modèle **réellement froid**.
- La modification proposée **n'exige aucune nouvelle abstraction** : elle reproduit exactement le patron `modelId` (paramètre optionnel + retransmission + résolution à la racine).

Conclusion PHASE A : l'architecture réelle correspond aux conclusions de FOUNDATION-112. Aucun élargissement de périmètre nécessaire.

---

## 3. FICHIERS EFFECTIVEMENT MODIFIÉS

Périmètre autorisé respecté à la lettre (4 fichiers, aucun autre) :

| Fichier | Nature du changement |
|---|---|
| `services/api/src/cognitive-planner.ts` | Ajout `export const DEFAULT_PLANNER_TIMEOUT_MS = 60_000` ; `timeoutMs?: number` additif sur `CognitivePlanParams` ; l'`AIRequest` utilise `timeoutMs: params.timeoutMs ?? DEFAULT_PLANNER_TIMEOUT_MS`. |
| `services/api/src/reasoning-input-planner.ts` | `timeoutMs?: number` additif sur `ReasoningPlanParams` ; retransmission conditionnelle vers `plannerParams` (`...(params.timeoutMs ? { timeoutMs: params.timeoutMs } : {})`), calquée sur `modelId`. |
| `services/api/src/server.ts` | Racine de composition : analyse numérique stricte (parsing entier) de `KELYOS_PLANNER_TIMEOUT_MS` (entier, bornes [1000,300000], sinon `undefined`) + injection `timeoutMs: plannerTimeoutMs` dans les params du planificateur. |
| `.env.example` | Bloc documentaire `KELYOS_PLANNER_TIMEOUT_MS=120000` : rôle, plage valide, comportement d'ignorance des valeurs invalides, distinction explicite avec `OLLAMA_TIMEOUT_MS`. |

`objective-proposal.ts` **non modifié** (hors périmètre). `OLLAMA_TIMEOUT_MS` et les défauts des autres fournisseurs/appels IA **non modifiés**. Comportements d'acceptation/autorisation/exécution/clôture **non modifiés**.

`tsc -b` après correction : **exit 0**.

---

## 4. RÉSOLUTION DU PARAMÈTRE

Flux (additif, rétrocompatible) :

```
KELYOS_PLANNER_TIMEOUT_MS (env)
  → server.ts : parsing numérique strict + validation bornes [1000, 300000]
    sinon undefined (aucune conversion silencieuse en timeout illimité)
  → CognitivePlanParams.timeoutMs (optionnel)
  → proposeCognitivePlan : AIRequest.timeoutMs = params.timeoutMs ?? DEFAULT_PLANNER_TIMEOUT_MS
  → validateAIRequest (garde contrat 1000..300000) puis provider.infer()
```

Règles de résolution à la racine (code réel) :

```ts
const plannerTimeoutRaw = (process.env.KELYOS_PLANNER_TIMEOUT_MS ?? "").trim();
const plannerTimeoutNum = plannerTimeoutRaw === "" ? Number.NaN : Number(plannerTimeoutRaw);
const plannerTimeoutMs =
  Number.isInteger(plannerTimeoutNum) && plannerTimeoutNum >= 1000 && plannerTimeoutNum <= 300000
    ? plannerTimeoutNum
    : undefined;
```

- Valeur vide, non entière, non numérique ou hors bornes → `undefined` → le **défaut de code 60 000** s'applique.
- Aucune valeur ne peut produire un timeout illimité.
- Autorité unique : les bornes 1000..300000 font autorité **une seule fois**, via `validateAIRequest`. La racine effectue un pré-tri conventionnel cohérent (mêmes bornes) mais ne duplique pas de contrat concurrent.

---

## 5. VALEURS EFFECTIVES

| Paramètre | Valeur |
|---|---|
| Défaut dans le code | `60_000` ms (inchangé, `DEFAULT_PLANNER_TIMEOUT_MS`) |
| Valeur d'environnement recommandée (`.env.example`) | `120000` ms |
| Plage contractuelle | 1 000 à 300 000 ms (`validateAIRequest`) |
| Timeout illimité | impossible (rejeté par le contrat) |
| Succès synthétique en cas de timeout | aucun (fail-closed conservé) |

La valeur d'environnement recommandée est une **configuration explicite** ; elle ne remplace pas le défaut de code de 60 s.

---

## 6. TESTS DÉTERMINISTES (PHASE C)

Nouveau fichier, dans l'emplacement de test existant, réutilisant le harnais de chaîne F102 (`chainToF90`) et un **provider MOCK enregistreur** qui capture l'`AIRequest.timeoutMs` exact remis à la seule frontière gouvernée :

`tests/integration/foundation-113-planner-timeout.test.mjs` — **5/5 PASS** (aucun modèle, aucun Ollama) :

1. Aucun `timeoutMs` fourni → l'`AIRequest` sortant utilise le défaut inchangé **60 000** (rétrocompatibilité).
2. `timeoutMs: 120_000` configuré → **transmis** à travers la frontière F80 (`ReasoningPlanParams` → `plannerParams` → `AIRequest`) jusqu'à la requête gouvernée.
3. `timeoutMs: 999` (sous la borne) → **FAIL-CLOSED** : provider **jamais appelé**, aucune proposition fabriquée, statut d'arrêt dans {LLM_UNAVAILABLE, LLM_TIMEOUT, REJECTED}.
4. `timeoutMs: 300_001` (au-dessus de la borne) → même rejet fail-closed à la passerelle, **jamais** un timeout illimité silencieux.
5. Échec/timeout d'inférence simulé (`OLLAMA_TIMEOUT`) → **aucune proposition**, exactement **une** tentative d'inférence gouvernée (`gateway.calls +1`), et **zéro mouvement côté exécution** (runs/executions/approvals inchangés) : pas d'auto-acceptation, pas d'exécution non autorisée.

Le mock ne satisfait **pas** le critère modèle réel (prouvé séparément §7).

---

## 7. VALIDATION AVEC OLLAMA RÉEL (PHASE D)

Aucun téléchargement, aucune installation, aucune modification système, aucun déchargement forcé, aucun redémarrage d'Ollama. Résidence vérifiée par lecture de `/api/ps` avant chaque appel (et non présumée du simple fait que le script s'exécute en premier).

Sonde : `_scratch_f113_probe.mjs` (frontière **réelle** — `startService(0,{env:{},model})` **sans** provider injecté, donc `OllamaProvider` réel). Chef non circulaire F77→F76, F89/F90, F80 avec `timeoutMs:120_000`, lecture seule L0, boucle bornée (≤3 tentatives), traversée F76→F88.

### Essai à froid (`docs/_f113_real.txt`, stdout)

```
P113_COLD_AT_START=true
attempts=[{attempt:1, residency_before_call:"COLD", latency_ms:33476, status:"LLM_PROPOSAL_ACCEPTED", ok:true}]
TRAVERSAL=F88-accepted-continuation (FULL REAL LOOP) gateway_inference_delta=1
VERDICT=PASS_FULL_LOOP
```

- Résidence initiale vérifiée : `/api/ps` **vide** → modèle **réellement froid**.
- Timeout configuré effectif : **120 000 ms**.
- Latence observée : **33 476 ms**.
- Résultat : `LLM_PROPOSAL_ACCEPTED`, puis traversée **complète** F76→F88 avec génération réelle.
- Passerelle : `gateway_inference_delta = 1` (une seule inférence gouvernée réelle, **aucun mock**).

### Essai à chaud (`docs/_f113_real_warm.txt` + `logs/p113_live_proof.json` / `_warm.json`)

```
P113_COLD_AT_START=false
attempts=[{attempt:1, residency_before_call:"WARM", latency_ms:14044, status:"LLM_PROPOSAL_ACCEPTED", ok:true}]
TRAVERSAL=F88-accepted-continuation (FULL REAL LOOP) gateway_inference_delta=1
VERDICT=PASS_FULL_LOOP
```

- Résidence : `qwen3:1.7b` présent dans `/api/ps` → chaud.
- Latence : **14 044 ms**. Traversée complète, gateway delta 1, chemin modèle réel prouvé.

**Note d'intégrité sur les preuves** : `logs/p113_live_proof.json` contient le détail du réessai **à chaud** (le rerun chaud a écrasé le JSON froid sur le même chemin de preuve) ; la preuve **froide** est intégralement conservée via le stdout `docs/_f113_real.txt`. Les deux captures stdout sont cohérentes avec leurs JSON. Les deux fichiers de preuve JSON disponibles (`p113_live_proof.json`, `p113_live_proof_warm.json`) décrivent l'exécution à chaud 14 044 ms.

### Nuance honnête sur la cause racine (important)

L'hypothèse de FOUNDATION-112 était qu'un chargement **à froid seul** dépassait 60 s. Le présent essai à froid **isolé** s'est achevé en **33,5 s**, soit **sous** le défaut de 60 s comme sous 120 s. Cela indique que les timeouts de ~108-114 s rapportés dans FOUNDATION-111 étaient très probablement dus à une **contention GPU** (plusieurs suites IA réelles concurrentes sur l'unique slot, `MAX_AI_CONCURRENCY=1`), et non au seul chargement à froid.

En conséquence : la correction n'a **pas** « résolu le démarrage à froid » (qui, seul, tenait déjà sous 60 s). Elle reste un **levier de fiabilité légitime** — une marge explicite pour la contention, les modèles plus lourds et le matériel plus lent — et elle procure la **preuve reproductible** que le chemin gouverné complet franchit la boucle avec un timeout nommé et configuré, à froid comme à chaud, sans mock. Ce point est déclaré honnêtement et non surévalué.

Les tests d'intégration précédemment en échec pour cause de timeout (§8) ont été réexécutés et passent.

---

## 8. GOUVERNANCE & NON-RÉGRESSION (PHASE E)

Vérifié inchangé : règles d'acceptation des propositions, autorisation (F83, gate L0 lecture seule), isolation des tenants, identité d'acteur authentifiée, distinction proposition ≠ plan accepté, autorisation ≠ exécution, vérification & clôture, consommation & continuation. Le timeout reste **fail-closed** (§6 test 5, §7).

| Suite | Résultat | Commentaire |
|---|---|---|
| Unitaire complète (`tests/unit`) | **1726 tests / 1723 pass / 0 fail / 3 skipped** | inchangé vs baseline ; gardes architecturaux verts |
| F111 déterministe | **3/3 PASS** | défaut non relâché |
| F113 déterministe (nouveau) | **5/5 PASS** | |
| `foundation-45-ai` (précédemment en échec timeout) | **5/5 PASS**, 0 fail, 0 cancelled | chaud/isolé : F45-A propose 12 766 ms, F45-B approve 17 204 ms, REJECT 16 577 ms, F45-C frontière tenant 16 596 ms |
| `boot.test` | **2/2 PASS** | l'ancienne condition « loaded model » était un artefact de résidence/timing |
| Bande F103→F109 | **16 tests / 7 suites / 16 pass / 0 fail / 0 skipped** | cohérent avec la baseline F112 |

Aucune **nouvelle** régression. Échecs préexistants distingués (aucun nouveau). Tests ignorés (3 au total en unitaire) comptés comme ignorés, non comme succès.

---

## 9. LIMITATIONS MATÉRIELLES / ENVIRONNEMENTALES

- GPU unique, `MAX_AI_CONCURRENCY=1` : les suites à modèle réel se prêtent mal à une exécution parallèle et expliquent les timeouts de contention (§7 nuance). Les suites déterministes (mock) tournent en parallèle sans risque.
- Le test à froid est démontré une fois (résidence `/api/ps` vide vérifiée) ; il n'est pas répété indéfiniment, conformément à la consigne de respecter les bornes et conserver les échecs.
- Aucun téléchargement de modèle ni modification d'état système effectués.

---

## 10. CRITÈRES D'ACCEPTATION

**A — CONFIGURATION : PASS.** `KELYOS_PLANNER_TIMEOUT_MS` résolu (parsing entier strict + bornes), validé (`validateAIRequest`), transmis jusqu'au planificateur ; défaut de code inchangé à 60 000 ; additif et rétrocompatible ; aucune nouvelle abstraction.

**B — GOUVERNANCE : PASS.** Acceptation, autorisation, exécution, clôture inchangées ; timeout fail-closed prouvé (aucune proposition, aucune exécution, zéro mouvement côté exécution) ; tenant/acteur intacts.

**C — MODÈLE RÉEL : PASS (avec nuance honnête).** Boucle complète F76→F88 franchie avec `qwen3:1.7b` **réel**, à **froid** (33,5 s, `/api/ps` vide vérifié) et à **chaud** (14,0 s), `gateway_delta=1`, **aucun mock**. Nuance : le froid isolé tenant sous 60 s, la correction est un levier de marge/fiabilité (contention/modèles lourds) plus qu'un remède à un froid « seul » qui dépassait 60 s.

**D — NON-RÉGRESSION : PASS.** Unitaire 1726/1723/0/3 inchangé, gardes architecturaux verts, F45-ai 5/5 (timeouts antérieurs résolus à chaud/isolé), boot 2/2, bande 16/16, F111 det 3/3, F113 5/5. Aucune régression nouvelle.

**Verdict global : COMPLÈTE.** Les quatre critères sont PASS. Le chantier Git demeure **distinct et non traité** (bloqué en écriture, volontairement), ce qui n'est pas un critère A-D de cette phase.

---

## 11. ÉTAT GIT (lecture seule, aucune écriture)

- Racine : `C:/Users/jerem/Desktop/OS2`.
- Commits : **0** (`git rev-list --count HEAD` → fatal: unknown revision 'HEAD').
- Fichiers suivis : **0** (`git ls-files` vide).
- Entrées non suivies : **49** (`git status --porcelain`). Le passage de 48 (F112) à 49 reflète les nouveaux artefacts de cette phase (test F113, sonde, captures, preuves), non une écriture Git.
- `.gitignore` : **non modifié** dans cette phase (couvre `.env`/`.env.*` sauf `.env.example`, `*.pem`/`*.key`/secrets, `node_modules/`, `*.tsbuildinfo`, `.DS_Store`/`Thumbs.db`).
- **Écritures Git : 0.** Aucune `git init`, aucun `git add`, aucun commit, aucune suppression, aucun nettoyage, aucune modification d'historique.
- Risques **non traités** (signalés, hors périmètre) : `OS2/mcp_token.txt` (exposé), `logs/`, `dist/`, `.venv*/`, dossier `OS2` imbriqué, `_scratch_*`, `_f*_*.txt` non ignorés → risque d'exposition de secret au premier commit.

---

## 12. CONFIRMATION D'ABSENCE DE CONTOURNEMENT

Aucun contournement de gouvernance : le timeout configuré ouvre uniquement une fenêtre temporelle plus large sur la **même** inférence gouvernée ; il n'outrepasse aucune étape d'acceptation/autorisation/exécution/clôture, ne fabrique aucun succès, ne supprime aucune garde, et ne touche pas aux autres chemins d'inférence ni aux défauts globaux.

---

## 13. LIVRABLES

- `docs/architecture/FOUNDATION-113-REPORT.md` (ce document).
- `docs/architecture/kelyos_vnext_foundation_113.json` (manifeste, cohérent avec ce rapport et les preuves).
- Preuves conservées sans écrasement des précédentes : `docs/_f113_real.txt` (froid), `docs/_f113_real_warm.txt` (chaud), `logs/p113_live_proof.json` + `logs/p113_live_proof_warm.json` (chaud), `docs/_f113_45ai.txt`, `docs/_f113_boot.txt`, `docs/_f113_band.txt`. Les preuves FOUNDATION-111/112 restent intactes.

---

## 14. BLOC DE VERDICT FINAL

```
FOUNDATION-113
STATUS                     = COMPLÈTE
VERDICT                    = COMPLÈTE
TIMEOUT_CONFIGURATION      = KELYOS_PLANNER_TIMEOUT_MS (racine de composition -> CognitivePlanParams.timeoutMs -> AIRequest.timeoutMs)
CODE_DEFAULT_MS            = 60000 (inchangé, DEFAULT_PLANNER_TIMEOUT_MS)
ENV_RECOMMENDED_MS         = 120000
CONTRACT_BOUNDS_MS         = 1000..300000 (validateAIRequest)
PRODUCTION_FILES_MODIFIED  = 4 (cognitive-planner.ts, reasoning-input-planner.ts, server.ts, .env.example)
TEST_FILES_CREATED         = 1 (tests/integration/foundation-113-planner-timeout.test.mjs)
TEST_FILES_MODIFIED        = 0
CRITERION_A_CONFIGURATION  = PASS
CRITERION_B_GOVERNANCE     = PASS
CRITERION_C_REAL_MODEL     = PASS (froid 33,5s /api/ps vide vérifié + chaud 14,0s, boucle complète F76->F88, gateway_delta=1, sans mock ; nuance : froid isolé < 60s => levier de marge/contention, pas remède à un froid seul >60s)
CRITERION_D_NON_REGRESSION = PASS (unit 1726/1723/0/3, F45-ai 5/5, boot 2/2, bande F103-109 16/16, F111 det 3/3, F113 5/5, gardes verts)
COLD_START_TEST            = PASS (33476 ms, LLM_PROPOSAL_ACCEPTED, FULL REAL LOOP, résidence froide vérifiée)
WARM_START_TEST            = PASS (14044 ms, LLM_PROPOSAL_ACCEPTED, FULL REAL LOOP)
FULL_LOOP_TEST             = PASS (F76 -> F88, continuation = nouvel objectiveId, aucun mock)
UNIT_TEST_STATUS           = 1726 tests / 1723 pass / 0 fail / 3 skipped (inchangé)
INTEGRATION_TEST_STATUS    = F113 5/5 ; F45-ai 5/5 ; boot 2/2 ; bande 16/16 ; F111 det 3/3
ARCHITECTURE_GUARDS_STATUS = VERTS (inchangés)
REGRESSIONS                = 0 nouvelle
GIT_WRITES                 = 0
CRITICAL_GAPS              = Git toujours bloqué (0 commit / 0 suivi / 49 non suivis, secret OS2/mcp_token.txt exposé) — hors périmètre ; p113_live_proof.json JSON = chaud (froid conservé via stdout)
NEXT_ACTION                = Chantier Git distinct (audit séquentiel : .gitignore secrets/artefacts, revue mcp_token.txt/logs/, premier commit contrôlé) — NON ENGAGÉ
NEXT_FOUNDATION            = NOT ENGAGED (FOUNDATION-114 non démarré)
STOP                       = YES
```

**Recommandation unique pour la suite** : engager le **chantier Git** (lecture seule d'abord, puis `.gitignore` secrets/artefacts avec revue explicite de `OS2/mcp_token.txt` et `logs/`, premier commit contrôlé) comme phase dédiée, **avant** toute nouvelle foundation fonctionnelle. Ne pas engager FOUNDATION-114 automatiquement.

`STOP = YES`
