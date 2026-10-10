# RAPPORT FOUNDATION-08 — MODEL LIFECYCLE + CONTROLLED LOCAL INFERENCE

> Périmètre : cycle de vie strictement gouverné d'un modèle LOCAL (préparer,
> charger, utiliser, relâcher) soldé par une **inférence contrôlée**, posé sur le
> plan Governor/Gateway/Registry/Reservation F01→F07, **sans aucun système parallèle**.
> Échelle d'affirmation : PROVEN / MEASURED / CONTRACT-PROVEN / BLOCKED / UNKNOWN / NOT IN SCOPE.
> Règle absolue : aucun stub/simulation présenté comme inférence réelle ; aucun PASS
> fabriqué ; aucun BLOCKED transformé en PASS ; aucun UNKNOWN transformé en CERTIFIED
> sans mesure ; `DATABASE_URL` est un SECRET (jamais copié/affiché/committé).
> Langue du rapport : français. Date : 2 octobre 2026.

---

## 1. Résumé exécutif

FOUNDATION-08 transforme la gouvernance déterministe de F07 en une capacité **strictement
gouvernée** de préparer, charger, utiliser puis relâcher un modèle LOCAL, et de la
solder par une **inférence contrôlée**. La chaîne cible est :
`AiDemand → Classifier → AiDemandDecision → Governor → ModelReservationLedger →
ModelLifecycle → LocalModelProvider → Gateway → Inference → ExecutionProof → Release`.

Trois garanties absolues sont tenues et **prouvées** :
1. **NO-LLM-FIRST / ZERO-MODEL-AT-BOOT** : zéro modèle au boot, zéro appel Ollama au
   boot, zéro warmup/génération/chat/auto-load. Prouvé par le témoin de boot et le
   compteur `gateway.calls = 0` (E2E F08-01, garde 14o).
2. **Frontière réseau unique** : tout IO réseau passe par `gateway.ts` ; le moteur
   d'inférence ne possède **aucun** `fetch`/endpoint (gardes 14n + 14o).
3. **FAIL-CLOSED honnête** : si une condition manque (modèle non CERTIFIED, backend
   indisponible, modèle non installé, réservation occupée, tenant absent), la demande
   est `DENIED`/`DEFERRED`/`BLOCKED` **sans jamais appeler un modèle**, et n'est **jamais**
   présentée comme un succès.

**Verdict : FOUNDATION-08 : COMPLETE (périmètre contractuel + gouvernance).**
L'inférence de **succès** est prouvée en **CONTRACT-PROVEN** (fournisseur déterministe
injecté in-process). L'inférence **réelle** sur Ollama est **honnêtement BLOCKED** :
Ollama est joignable (`localhost:11434`) mais **0 modèle installé** → `MODEL_NOT_INSTALLED`,
`gateway.calls` reste à 0. PostgreSQL est **BLOCKED** (aucun `DATABASE_URL`). VRAM
mesurée : **UNKNOWN** (aucune mesure effectuée).

## 2. État initial (baseline F07 re-vérifiée)

- `tsc -b` : exit 0, 0 erreur (re-capturé au démarrage ET à la fin de F08).
- `npm test` baseline F07 : **215 tests / 37 suites / 202 PASS / 0 FAIL / 13 SKIPPED**.
- `npm run probe:db` : **BLOCKED** — `DATABASE_NOT_CONFIGURED`.
- `npm run test:database` : **52 / 39 PASS / 0 FAIL / 13 SKIPPED**.
- Ollama : **JOIGNABLE** mais **0 modèle installé** (`/api/tags = []`), 0 modèle chargé
  (`/api/ps` vide).
- Autorités uniques préexistantes, conservées : `RunRegistry`, `EventStore`,
  `DataStorePort`, `ResourceGovernor`, `AIGateway` (seul détenteur de l'endpoint réseau),
  `ModelRegistry`, `ModelReservationLedger`, `ToolRegistry`, `ExecutionProof`,
  idempotence `reserveIdempotency`.

## 3. Préserve d'architecture (aucun système parallèle)

F08 **étend** les abstractions existantes et ne crée **aucun** second registre,
gouvernorat, gateway, gestionnaire de cycle de vie, magasin d'exécution, magasin
d'événements ou système de réservation. Vérifié par la garde **14l** (une seule
instance de chaque autorité dans la racine de composition) et la garde **14o**
(une seule `ModelReservationLedger` partagée par le plan demande et le plan inférence).
Aucun `LocalGovernor`/`AiGovernor2`/`ModelManager2`/`Gateway2`/`ProviderRegistry2`/
`InferenceEngine2` introduit (§23).

## 4. Cycle de vie du modèle (machine à états sur-ensembliste)

Fichier : `packages/governor/src/lifecycle.ts`. **UNE seule machine** couvrant le
legacy F07 (état initial `UNLOADED` par défaut, transition F07-18 préservée) ET les
états canoniques F08.

- États : `UNLOADED, LOADING, READY, BUSY, RELEASING, FAILED` (F07) + `UNAVAILABLE,
  DISCOVERED, AUTHORIZED, LOADED` (F08).
- Chaîne canonique F08 : `UNAVAILABLE → DISCOVERED → AUTHORIZED → LOADING → LOADED →
  BUSY` ; `LOADING → FAILED` ; `BUSY → LOADED` ; `LOADED → RELEASING → UNAVAILABLE` ;
  `FAILED → UNAVAILABLE`.
- Toute transition illégale lève `ILLEGAL_LIFECYCLE_TRANSITION` (`canTransition` /
  `assertTransition`). Le constructeur accepte `{ initial }` pour démarrer sur l'état
  canonique requis **sans** casser le défaut legacy.
- **Preuve** : CONTRACT-PROVEN par `tests/unit/foundation-08.test.mjs` (F08-04, F08-05,
  F08-14, table des paires canoniques).

## 5. Single-slot (MAX_LOCAL_AI_CONCURRENCY = 1)

`ModelReservationLedger` (autorité existante) impose : `residentModel ∈ {null, modelId}`,
`activeCount ≤ 1`, `loadedModels.length ≤ 1`. Une seconde demande concurrente sur un
autre modèle est **DEFERRED**. **Preuve** : F08-06 (seconde réservation DEFERRED,
`concurrency = 1`), et E2E F08-01 (`maxConcurrency = 1`, `concurrency = 0` au boot).

## 6. Échange exclusif sérialisé (exclusive swap)

ORDRE : `LOAD A → RELEASE A → VERIFY → LOAD B → VERIFY → INFERENCE`. La libération
libère le port (`release` → `concurrency = 0`) avant la charge du modèle suivant.
En cas d'erreur, le moteur **relâche toujours** la réservation et décharge le modèle
(_slot jamais coincé_). **Preuve** : F08-07 (après RELEASE, le modèle suivant est
réservable), F08-14 (erreur d'inférence → `concurrency = 0` et `unloadCalls = [CERTIFIED]`).

## 7. ModelRegistry — autorité de certification

Fichier : `packages/governor/src/registry.ts` (inchangé sur le fond). CERTIFIED =
`lfm2.5-2.6b-q4_k_m`, `nomic-embed-text`, `moondream:1.8b` ; CANDIDATE = `llama3.1:8b` ;
aucune auto-promotion ; VRAM non mesurée reste `availability = UNKNOWN`.
Le moteur d'inférence CONSULTe `isCertified` / `isLocalAllowed` / `localDenyReason`
comme **seule autorité de certification**. **Preuve** : F08-02 (CERTIFIED OK),
F08-03 (CANDIDATE DENIED `MODEL_NOT_CERTIFIED`), E2E F08-03.

## 8. LocalModelProvider — abstraction indépendante du backend

Fichier contrat : `packages/contracts/src/index.ts`. Interface étendue en **méthodes
optionnelles** (`discover?()`, `status?(modelId)`, `load?(modelId)`, `unload?(modelId)`,
`infer(req)`) → les stubs existants à `infer`-seul continuent de compiler et fonctionner
(régression nulle). Aucun appel Ollama direct hors `gateway.ts`/Provider (gardes 14a/14n).
Classifieur/gouvernorat/runtime/registre/politique de cycle de vie : **aucun réseau**.

## 9. Endpoint Ollama et robustesse OLLAMA_UNAVAILABLE

Endpoint fixe `http://localhost:11434` (`assertModelEndpoint` refuse tout endpoint arbitraire,
garde 14f). F08 **n'installe, ne télécharge, ne démarre, ne modifie la config, ne crée
aucun service**. `localCall()` (dans `gateway.ts`) ne lève jamais : en cas d'échec réseau
il renvoie `{ ok:false, status:0, error:"OLLAMA_UNAVAILABLE" }`. `loadModel` vérifie
**d'abord** la disponibilité ; un modèle absent renvoie `{ ok:false, state:"UNAVAILABLE" }`
**sans téléchargement**. Pas de retry infini. **Preuve** : E2E F08-08 (BLOCKED honnête),
F08-08b (`MODEL_NOT_INSTALLED`), F08-09 (`PROVIDER_UNSUPPORTED` pour un provider nu).

## 10. Chemin d'inférence contrôlée

Fichier : `services/api/src/inference-engine.ts` → `runControlledInference(deps, raw)`.
Portes **fail-closed** dans l'ordre :
- **Porte 0** — forme + identité : `TENANT_MISSING` → `DENIED` (aucun run créé) ; sinon
  `validateInferenceRequest`.
- **Porte 1** — certification : `!isCertified` → `DENIED MODEL_NOT_CERTIFIED` ;
  `!isLocalAllowed` → `DENIED localDenyReason`.
- **Porte 2** — idempotence durable (`reserveIdempotency`, scope `ai_infer`, run
  déterministe `run_${sha256(tenant|scope|key)}`) : replay d'un run soldé **sans
  ré-inférer** ; conflit de hash → `IDEMPOTENCY_CONFLICT` ; en-cours → `CONFLICT`.
- **Porte 3** — disponibilité backend **via la gateway** (`modelAvailability`) : si
  indisponible/absent → `ai.inference.failed(stage=availability)` + run `FAILED` +
  `BLOCKED` ; **`gateway.calls` inchangé** (frontière d'inférence jamais touchée).
- **Porte 4** — réservation (`ledger.reserve`) : `DEFERRED` → différé ; `DENIED` → refusé ;
  `RESERVED` → `ai.model.loading` → `gateway.loadModel` (échec → libère + `BLOCKED`) →
  `ai.model.loaded` → `ai.inference.started` → **`gateway.request`** (SEUL appel gouverné,
  incrémente `calls`) → mesurer `durationMs` → **toujours** `ledger.release` +
  `ai.model.releasing` + `gateway.unloadModel` + `ai.model.released` →
  succès ⇒ `ai.inference.completed` (`OK`, `aiGateway=CALLED`) ; échec ⇒ `BLOCKED`.

Conditions obligatoires (§10) : tenant/run/trace présents, demande autorisée, modèle
CERTIFIED, modèle disponible, réservation acquise, gateway autorisée, provider disponible.
Sinon `DENIED`/`DEFERRED`/`BLOCKED`, **jamais d'appel LLM**.

## 11. Sortie structurée et non-divulgation

`InferenceResult = { ok, status, inferenceId, tenantId, runId, traceId, modelId, output,
usage, provider, durationMs, aiGateway, replay, proof, error? }`. `status ∈
{OK, DENIED, DEFERRED, BLOCKED}`. `usage` reste `null` (UNKNOWN) — **jamais inventé**.
`output` est une **référence** d'artefact, pas un texte fabriqué. Le **prompt brut n'est
jamais persisté** (exclu de l'événement `ai.inference.requested` et du hash) ni renvoyé ;
la réponse est sanitizée (`sanitizeForLog`). Aucun secret (`DATABASE_URL`, token, clé API)
loggé. **Preuve** : test « prompt never stored » (unit) + E2E « prompt never leaks ».

## 12. ExecutionProof chaînable

La preuve assemble run + événements persistés et relie
`tenant → run → trace → demand → décision → réservation → modèle → provider → inférence →
release` (réutilisation de l'`ExecutionProof` existante, `finalized = isTerminal(status)`).
**Preuve** : F08-12/13 (`finalized=true`, trace `ai.*` complète incluant
`requested/loading/loaded/started/completed/released`).

## 13. Événements (EventStore uniquement)

Nouveaux types `ai.*` dans `packages/data/src/events.ts` : `ai.inference.requested`,
`ai.inference.started`, `ai.inference.completed`, `ai.inference.failed`,
`ai.model.loaded`, `ai.model.releasing`. Append-only, liés tenant/run/trace, sur le
**flux unique `run_events`** — aucun second système de log (§13). Migration additive
`0005_ai_inference_events.sql` : élargit la contrainte `CHECK run_events_type_check` à un
sur-ensemble (28 types) sans toucher `0001/0002/0003/0004` (leurs checksums restent
valides). **Preuve** : `test:database` contractuel vert (52/39/0/13), M-lists mises à jour
(0005 présent, longueurs 4→5, `begins>=6`).

## 14. Idempotence

Un appel → une inférence. Même `idempotencyKey` → pas de seconde inférence (replay de la
preuve soldée, `replay=true`, `aiGateway=NOT_CALLED`). Deux runs → deux inférences
indépendantes. Même run+key → idempotent. **Preuve** : F08-11 (replay, `calls` reste 1),
F08-11b (deux runs → `calls=2`, `runs=2`).

## 15. Sécurité fail-closed à toutes les frontières

Interdits et **prouvés refusés** : `modelId` inconnu/non certifié (F08-03), CANDIDATE
sans opt-in (F08-03), modèle non certifié (Porte 1), tenant/run/trace manquant (F08-10,
Porte 0), réservation absente/occupée (DEFERRED, E2E), provider inconnu/non supporté
(F08-09 `PROVIDER_UNSUPPORTED`), accès route direct au provider / runtime→Ollama (gardes
14n + 14o). **Aucune route de debug** pour charger/décharger un modèle arbitraire ou
contourner Governor/Gateway (garde 14o). L'utilisateur ne peut jamais choisir un modèle
interdit (la certification filtre en Porte 1 **avant** tout run).

## 16. ZERO MODEL AT BOOT — preuve automatisée

Au boot : `residentModel = null`, `activeCount = 0`, `loadedModels = []`,
`gateway.calls = 0`, `/api/generate` et `/api/chat` **jamais appelés**. Témoin de boot :
`zeroModelAtBoot = true`, `modelsLoaded = []`, `gatewayCallsAtBoot = 0`,
`llmGenerateCallsAtBoot = 0`. **Preuve** : E2E F08-01 ; témoin externe Ollama `/api/ps`
vide quand joignable (PROVEN), sinon UNKNOWN (jamais promu PASS).

## 17. Tests obligatoires F08-01..15 — couverture

| ID | Scénario | Couvert par | Verdict |
|----|----------|-------------|---------|
| F08-01 | Zéro modèle au boot | E2E `foundation-08` | PASS (PROVEN) |
| F08-02 | CERTIFIED + disponible → inférence gouvernée | unit F08-02 | CONTRACT-PROVEN |
| F08-03 | CANDIDATE refusé sans opt-in | unit + E2E | PASS |
| F08-04 | Chaîne canonique du cycle | unit F08-04 | PASS |
| F08-05 | Libération + ré-armement FAILED | unit F08-05 | PASS |
| F08-06 | Single-slot → DEFER | unit F08-06 | PASS |
| F08-07 | Échange sérialisé | unit F08-07 | PASS |
| F08-08 | Backend absent → BLOCKED honnête | unit + E2E (réel) | PASS (BLOCKED réel documenté) |
| F08-09 | Provider nu → PROVIDER_UNSUPPORTED | unit F08-09 | PASS |
| F08-10 | Tenant manquant → DENIED, 0 run | unit + E2E | PASS |
| F08-11 | Idempotence (replay) | unit F08-11/11b | PASS |
| F08-12/13 | Preuve + trace `ai.*` | unit F08-12/13 | PASS |
| F08-14 | Erreur → BLOCKED + slot libéré | unit F08-14 + transitions illégales refusées | PASS |
| F08-15 | Régression plan demande F07 | E2E F08-15 | PASS |

20 tests unitaires + 6 tests E2E + 1 garde d'architecture (14o) = **+27 tests**.

## 18. Honnêteté du test Ollama réel

Un stub **n'est pas** une inférence réelle. Environment constaté à l'exécution : Ollama
**joignable**, **0 modèle installé**. Le chemin `POST /api/ai/infer` avec un modèle
CERTIFIED renvoie `BLOCKED / MODEL_NOT_INSTALLED` **avant** la frontière d'inférence ;
`gateway.calls` reste 0. **Aucun téléchargement**, **aucune hypothèse** qu'un modèle est
installé sans preuve. L'inférence **réelle certifiée** est donc **BLOCKED (honnête)** —
NON transformée en PASS. Le E2E est écrit pour autoriser **une** inférence réelle (et une
seule, §19) **uniquement si** un modèle CERTIFIED chat est réellement présent ; sinon il
assertionne le BLOCKED.

## 19. Inférence réelle minimale (si modèle certifié présent)

Si (et seulement si) un modèle CERTIFIED est installé : prompt non sensible minimal
« Réponds uniquement par : KELYOS_OK », mesure de l'appel réel, du modèle, de la durée et
de la libération. **Aucun benchmark, aucune comparaison de modèle.** Dans le présent
environnement, condition non remplie → section **NON EXÉCUTÉE** (BLOCKED), correctement
reportée comme telle.

## 20. Base de données

Audit préalable du schéma existant effectué. La persistance des nouveaux types
d'événements d'inférence **nécessite** d'élargir la contrainte `CHECK` PostgreSQL pour la
parité avec l'`EventStore` en mémoire ; **une seule** migration additive créée :
`0005_ai_inference_events.sql` (aucune destruction). `0001/0002/0003/0004` **intacts**
(checksums valides). `probe:db` **BLOCKED** (`DATABASE_NOT_CONFIGURED`) ;
`test:database` contractuel **52 / 39 PASS / 0 FAIL / 13 SKIPPED** (DATABASE-REAL-01..13
nécessitent une instance autorisée, absente).

## 21. API

Routes strictement nécessaires : `POST /api/ai/infer` (chemin gouverné complet ; codes
HTTP : 200 OK / 202 DEFERRED / 503 BLOCKED / 403 DENIED) et `GET /api/ai/models`
(découverte en **lecture seule via la gateway** ; un `installed` vide n'affirme **jamais**
une atteignabilité). **Aucune** route de debug pour charger/décharger un modèle arbitraire,
appeler Ollama directement, ou contourner Governor/Gateway (garde 14o).

## 22. NO-ARIA

ARIA n'est qu'une référence **forensique/conceptuelle**. **Aucune** copie de code,
dépendance, runtime, outil, executor, « brain » ou WebGPU. Audit : aucune dépendance
`webgpu/onnx/llama/aria/transformers` ajoutée ; le plan d'inférence est une construction
gouvernée neuve réutilisant les autorités F01→F07. **NO-ARIA : PASS.**

## 23. NO-PARALLEL-SYSTEM

F08 **étend** les abstractions existantes (contrats optionnels, machine à états
sur-ensembliste, méthode d'exécution unique `runControlledInference`). **Aucun**
`LocalGovernor`/`AiGovernor2`/`ModelManager2`/`Gateway2`/`ProviderRegistry2`/
`InferenceEngine2`. **Preuve** : gardes 14l + 14o (instances uniques, une seule ledger).

## 24. Matériel / VRAM

Aucune VRAM n'est **déclarée mesurée**. Les chiffres du registre sont des **estimations**
(§7). Aucune interrogation matérielle n'a été effectuée (elle impliquerait d'installer /
d'exécuter des outils hors périmètre) → `availability/VRAM runtime = UNKNOWN`.

## 25. Absence de modèle — état valide de bout en bout

Ollama absent **ou** 0 modèle installé est un état **pleinement valide** :
`BOOT = PASS`, `TOOLS = PASS`, `GOVERNOR = PASS`, `AI DEMAND = PASS`,
`INFÉRENCE = BLOCKED` **honnêtement** (jamais un faux PASS). C'est exactement l'état
constaté et prouvé par la suite F08.

## 26. Commandes exécutées

- `tsc -b` : **exit 0** (début et fin de F08).
- `npm test` (périmètre complet unit+integration+e2e+database) : **242 / 43 / 229 PASS / 0 FAIL / 13 SKIPPED**.
- `tests/unit/foundation-08.test.mjs` : **20 / 20 PASS**.
- `tests/e2e/foundation-08.test.mjs` : **6 / 6 PASS**.
- `tests/unit/architecture.test.mjs` : **15 / 15 PASS** (14a..14o).
- `npm run probe:db` : **BLOCKED** (`DATABASE_NOT_CONFIGURED`).
- `npm run test:database` : **52 / 39 PASS / 0 FAIL / 13 SKIPPED**.
- `npm run check` : **NOT IN SCOPE** — le script `check` n'existe pas dans ce dépôt ;
  la porte de compilation est `tsc -b` (exit 0).
- Découverte `DATABASE_URL` : **transitoire uniquement** ; aucun `.env` copié/écrit/affiché ;
  `process.env` purgé.

## 27. Non-régression F01..F07

Aucune régression. Delta vs baseline F07 (215/37/202/0/13) → **242/43/229/0/13**, soit
**+27 tests / +27 PASS / +6 suites / 0 FAIL / skips inchangés (13)**. Décomposition :
unité F08 (20) + E2E F08 (6) + garde 14o (1). Les suites F01→F07 et le plan demande F07
(E2E F08-15 : `aiGateway=NOT_CALLED`, `gateway.calls=0`) restent verts. `test:database`
inchangé (52/39/0/13). Les contrats `LocalModelProvider` étant **étendus en optionnel**,
les stubs existants compilent et passent sans modification.

## 28. Niveau de preuve (forensique, sans confusion)

| Affirmation | Niveau |
|-------------|--------|
| Compilation / types | **PROVEN** (`tsc -b` exit 0) |
| Architecture (frontière unique, autorités uniques, fail-closed) | **PROVEN** (gardes 14a..14o) |
| Cycle de vie & transitions (canoniques + refus illégaux) | **CONTRACT-PROVEN** (unit) |
| Single-slot & échange sérialisé | **CONTRACT-PROVEN** (unit) |
| Chemin d'inférence gouverné (succès) | **CONTRACT-PROVEN** (provider injecté, **NON** exécuté sur un vrai modèle) |
| Zéro modèle au boot (vue locale) | **PROVEN** ; témoin externe Ollama **PROVEN si joignable** (ici joignable, vide), sinon UNKNOWN |
| Inférence réelle locale certifiée | **BLOCKED** — Ollama joignable mais **0 modèle installé** (`MODEL_NOT_INSTALLED`) ; aucun faux PASS |
| Persistance PostgreSQL F08 (migration 0005 appliquée) | **BLOCKED/UNKNOWN** — `DATABASE_NOT_CONFIGURED` ; parité contractuelle CHECK **CONTRACT-PROVEN** |
| VRAM mesurée | **UNKNOWN** (aucune mesure) |
| Provider implémenté ≠ inférence réellement exécutée | distinction **explicitement maintenue** partout |

## 29. Garde-fous d'honnêteté

Aucun « fonctionnel » déduit de la seule compilation. Distingués partout :
ARCHITECTURE PRÉSENTE / CODE IMPLÉMENTÉ / CONTRAT PROUVÉ / TEST RÉEL / INFÉRENCE RÉELLE /
INFRASTRUCTURE DISPONIBLE. Absence de preuve ⇒ `UNKNOWN`/`BLOCKED`. Aucune simulation
déguisée : la voie de succès n'est affirmée que comme **CONTRACT-PROVEN** (stub injecté),
jamais comme inférence réelle.

## 30. Verdict final

**FOUNDATION-08 : COMPLETE (périmètre contractuel + gouvernance + honnêteté).**
- Build **PROVEN** ; gardes d'architecture **PROVEN** ; cycle de vie, single-slot, échange
  exclusif, portes fail-closed, idempotence, preuve chaînable, non-divulgation du prompt :
  **CONTRACT-PROVEN / PROVEN**.
- **ZERO-MODEL-AT-BOOT** : **PROVEN**.
- **Inférence réelle locale certifiée** : **honnêtement BLOCKED** (0 modèle installé).
- **PostgreSQL F08** : **BLOCKED** (aucune base autorisée) ; parité contractuelle du CHECK :
  **CONTRACT-PROVEN**.
- **NON-RÉGRESSION F01→F07** : **PROVEN** (+27 tests, 0 FAIL, skips inchangés).

Le verdict ne peut être « inférence réelle exécutée » : **elle ne l'a pas été** et n'est
affirmée nulle part. En présence d'un modèle CERTIFIED installé, le chemin de succès est
prêt et gouverné ; sa validation bout-en-bout sur matériel réel reste **conditionnée** à
l'installation autorisée d'un modèle certifié, hors périmètre d'auto-exécution de F08.

## 31. STOP

Périmètre FOUNDATION-08 atteint. **Aucune** entame de FOUNDATION-09, Voice, Vision, RAG,
benchmark, ni comparaison de modèles. Arrêt strict.
