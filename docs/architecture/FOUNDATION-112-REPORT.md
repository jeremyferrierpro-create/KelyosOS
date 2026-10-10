# FOUNDATION-112 — Configuration du timeout du planificateur & évaluation de fiabilité

**Mode** : INSPECTION + PROPOSITION (AUCUNE correction de production appliquée).
**Dépôt** : `C:\Users\jerem\Desktop\OS2`
**Périmètre** : rendre le timeout d'inférence du planificateur configurable depuis la racine de composition, **sans** affaiblir les garde-fous ni modifier l'architecture cognitive.
**Préalable validé** : FOUNDATION-111 (verdict PARTIAL ; critère C = PARTIAL à cause du timeout de production 60 s).
**Garde-fou de phase** : aucune frontière nouvelle ; pas de reprise des audits F76→F111 ; FOUNDATION-113 non engagée.

---

## 1. Résumé exécutif

La cause du dépassement à froid est **démontrée par le code** : le `timeoutMs: 60_000` codé en dur dans `services/api/src/cognitive-planner.ts` (ligne 801, dans l'`AIRequest`) est la **seule** enveloppe temporelle appliquée à l'appel HTTP `POST /api/chat` (non-stream). Pour un modèle **non résident** (froid), Ollama effectue le **chargement en VRAM** *et* la **génération** **dans la même réponse HTTP** ; sur ce matériel, ce cumul dépasse 60 s. Un ré-essai à chaud (modèle résident, `keep_alive`) tient sous 60 s.

Une **modification minimale, additive et alignée sur un précédent existant** est proposée : suivre exactement le chemin déjà utilisé pour `KELYOS_PLANNER_MODEL` (racine de composition → param optionnel → planificateur) pour un nouveau `KELYOS_PLANNER_TIMEOUT_MS`. La **valeur par défaut reste 60 000 ms** (aucun relâchement silencieux de la gouvernance) ; l'opérateur peut l'augmenter par environnement, **bornée** par le contrat `validateAIRequest` (1000..300000 ms → **aucun timeout illimité possible**). Le comportement en timeout demeure **fail-closed** (`OLLAMA_TIMEOUT` → `LLM_TIMEOUT` → HTTP 503) ; rien n'est transformé en succès.

**Aucune modification de production n'a été effectuée.** La correction envisagée est **documentée** et soumise à **validation expresse**.

**Verdict : COMPLETE** (au sens §11 : inspection et proposition menées, livrables vérifiés — **pas** l'application de la correction).

---

## 2. État initial observé (rappel vérifié)

| Élément | État |
| --- | --- |
| Ollama `http://localhost:11434` | JOIGNABLE |
| Modèle | `qwen3:1.7b` installé (1,27 Go) ; `nomic-embed-text` présent |
| F111 | A PASS, B PASS, C PARTIAL, D PASS ; verdict PARTIAL ; `logs/p111_live_proof.json` |
| Production modifiée pendant F111 | 0 fichier |
| Git | `.git` présent, **0 commit**, **0 fichier suivi**, **48 entrées non suivies** |

---

## 3. PHASE A — Localisation et fonctionnement ACTUEL du timeout

### 3.1 Localisation vérifiée (le numéro de ligne n'est pas une garantie)
- `services/api/src/cognitive-planner.ts:801` — dans la construction de l'`AIRequest` au cœur `proposeCognitivePlan()` :
  ```
  timeoutMs: 60_000,
  ```
  Constante **codée en dur**, **non** paramétrée. Confirmé dans le code actuel (lecture directe).
- **Vérification des limites** : `packages/contracts/src/index.ts:386` (`validateAIRequest`) impose déjà `timeoutMs` dans **1000..300000** ms. Une valeur hors bornes est **refusée par le gateway** avant toute inférence (`INVALID_REQUEST` → `DENY`).

### 3.2 Ce que couvrent réellement les 60 s (distinction des étapes)
Le `timeoutMs` de l'`AIRequest` est consommé **uniquement** ici :
- `packages/governor/src/gateway.ts:101` `AIGateway.request()` : valide, décide (gouverneur), puis **délègue** à `provider.infer(aiRequest)` — **aucun** timer/AbortController propre au gateway.
- `packages/governor/src/providers/ollama.ts:217` `infer()` :
  ```
  const timeoutMs = (req.timeoutMs valide 1000..300000) ? req.timeoutMs : this.config.timeoutMs;
  → transport(POST /api/chat, body={model, messages, stream:false}, timeoutMs)
  ```
- `packages/governor/src/providers/ollama.ts:107` `httpTransport()` : `AbortController` + `setTimeout(() => ac.abort(), Math.max(1000, timeoutMs))` autour d'**un seul** `fetch`.

**Conclusion mesurée** : les 60 s encadrent **un seul échange HTTP** `/api/chat`. Comme Ollama **charge le modèle en VRAM puis génère** dans la **même réponse** quand le modèle n'est pas résident, cette enveloppe **couvre chargement + génération** pour un appel froid. Elle **n'inclut PAS** une attente de disponibilité du service distincte (le chemin planificateur appelle `infer` directement, sans `status`/`discover`/`load` préalable).

### 3.3 Ce qui N'EST PAS couvert par les 60 s (autres timeouts, chemin séparé)
- `OLLAMA_TIMEOUT_MS` (env) → `OllamaConfig.timeoutMs`, **défaut 8000 ms** (`ollama.ts:93`), utilisé pour **`/api/tags`**, **`/api/ps`**, **`load`/`unload`** — **PAS** pour l'inférence du planificateur (car `req.timeoutMs` = 60 000 prime dans `infer()`). **Point décisif** : régler `OLLAMA_TIMEOUT_MS` **ne change pas** le timeout de génération du planificateur.
- L'**admission** gouverneur (slot GPU unique, `MAX_AI_CONCURRENCY=1`) produit `DEFER`/`DENY` **immédiats** (ex. échec F45-C en ~31 ms) : ce **n'est pas** un timeout, mais un refus d'admission — chemin de cause distinct.
- `profile.limits.maxDurationMs` (60000 dans les tests) : budget **d'exécution d'agent** au niveau plan, **sans rapport** avec l'enveloppe HTTP d'inférence. Coïncidence de valeur à ne pas confondre.

### 3.4 Propagation de l'annulation
- Sur timeout HTTP : `ac.abort()` interrompt le `fetch` → `transport` mappe en `OLLAMA_TIMEOUT` (`ollama.ts:108`). Fail-closed, **aucune** réponse fabriquée.
- **Aucun** signal d'annulation piloté par l'appelant (`AbortSignal`) n'est **aujourd'hui** transmis à `gateway.request`/`infer`. Ajouter une annulation externe serait une **nouvelle abstraction** — **non nécessaire** pour l'objectif « timeout configurable » → **hors périmètre**.

### 3.5 Journalisation / instrumentation existante
- `AIGateway.calls` (compteur d'invocations réelles) ; statut planificateur `LLM_TIMEOUT` (`cognitive-planner.ts:818`) ; mapping HTTP **503** (`server.ts:1304`). Aucune télémétrie à créer.

---

## 4. Cause la plus probable (faits mesurés vs hypothèses)

**Faits mesurés** :
- F111-C (suite réelle, `docs/_f111_c_real2.txt`) : traversée complète réussie après **2 tentatives**, `gateway_calls_delta = 1`, **durée de suite ≈ 114 s** (la 1re tentative à froid ayant dépassé 60 s, la 2de à chaud réussie).
- F45 (`FOUNDATION-111-REPORT.md §7`) : inférence réelle `propose` **PASS ≈ 108 s**.
- Première inférence à froid F111 : `OLLAMA_TIMEOUT` à ~60 s (fail-closed).

**Hypothèse (non décomposée par mesure directe ici)** : la part dominante de la latence à froid est le **chargement du modèle en VRAM** (1,27 Go) plutôt que la génération de tokens. Cohérent avec le comportement Ollama, mais le code **ne décompose pas** charge vs génération dans cet échange HTTP unique → **honnêtement** marqué comme hypothèse.

**Cause racine retenue** : enveloppe HTTP unique de 60 s **codée en dur** recouvrant charge+génération d'un modèle froid dont la latence mesurée à froid (~108–114 s) excède 60 s sur ce matériel.

---

## 5. PHASE B — Proposition technique (modification minimale)

Alignée sur le **précédent `KELYOS_PLANNER_MODEL`** : la racine de composition lit l'ENV et passe un champ **optionnel/additif** au planificateur, qui reste **pur**.

### 5.1 Point d'injection de la configuration
- **Nouveau champ optionnel** `timeoutMs?: number` sur `CognitivePlanParams` (`cognitive-planner.ts`, à côté de `modelId?` l.77).
- **Nouveau champ optionnel** `timeoutMs?: number` sur `ReasoningPlanParams` (frontière F80 `reasoning-input-planner.ts`, à côté de `modelId?` l.57), **transmis** à `plannerParams` exactement comme `modelId` (l.158) :
  ```
  ...(params.timeoutMs ? { timeoutMs: params.timeoutMs } : {}),
  ```
- **Cœur du planificateur** (`cognitive-planner.ts:801`) :
  ```
  timeoutMs: params.timeoutMs ?? DEFAULT_PLANNER_TIMEOUT_MS,
  ```
  avec `export const DEFAULT_PLANNER_TIMEOUT_MS = 60_000;` près de `DEFAULT_PLANNER_MODEL` (l.99).
- **Racine de composition** (`server.ts`, là où `runCognitiveAgent` est appelé, l.~1287–1301, même bloc que `modelId: process.env.KELYOS_PLANNER_MODEL`) : lire `process.env.KELYOS_PLANNER_TIMEOUT_MS` via un **petit helper de parse sûr** calqué sur `resolveOllamaConfig` :
  ```
  const n = Number(env.KELYOS_PLANNER_TIMEOUT_MS ?? "");
  timeoutMs: Number.isFinite(n) && n >= 1000 && n <= 300000 ? n : undefined,
  ```
  (`undefined` → le planificateur garde son défaut 60 000.)

### 5.2 Valeur par défaut actuelle et origine
- Actuelle : **60 000 ms**, littéral codé en dur (`cognitive-planner.ts:801`). Origine : choix d'ingénierie F60/F61, **non** issue d'un param ni d'un env.

### 5.3 Nouvelle valeur par défaut proposée
- **Le défaut de CODE reste 60 000 ms** (intentionnel : ne pas relâcher silencieusement une constante de production existante).
- **Valeur recommandée en ENV pour ce matériel** : `KELYOS_PLANNER_TIMEOUT_MS=120000` (2 min), **justifiée** par la latence froide **mesurée** (~108 s F45 ; ~114 s d'emprise F111 avec marge), et **sans danger** car < plafond contrat 300000. Ce n'est **pas** un choix arbitraire : il découle des observations.

### 5.4 Limites min/max et validation
- Bornes : **1000..300000 ms**, **déjà** imposées par `validateAIRequest` (`index.ts:386`). **Aucune** nouvelle autorité de validation ; **aucun** timeout illimité possible (plafond dur 5 min côté contrat).

### 5.5 Comportement si valeur invalide
- ENV non numérique / hors bornes → helper **retombe** sur `undefined` → défaut 60 000 (**pas de crash**, **pas** de valeur démesurée), miroir exact de `resolveOllamaConfig`.
- Si une valeur hors bornes atteignait malgré tout le gateway → `validateAIRequest` renvoie `INVALID_REQUEST` → `DENY` → planificateur `LLM_UNAVAILABLE` (**fail-closed**).

### 5.6 Comportement en cas de timeout
- **Inchangé** : `abort()` → `OLLAMA_TIMEOUT` → verdict gateway `reason: TIMEOUT` → planificateur `LLM_TIMEOUT` → HTTP **503**. La proposition **n'est jamais** validée/convertie/acceptée/exécutée après timeout.

### 5.7 Propagation d'annulation
- Conservée telle quelle (AbortController sur timeout). **Pas** d'ajout de `AbortSignal` appelant (nouvelle abstraction jugée **non indispensable** → interdite par §5).

### 5.8 Fichiers à modifier (proposés, NON appliqués)
1. `services/api/src/cognitive-planner.ts` — constante `DEFAULT_PLANNER_TIMEOUT_MS`, champ `timeoutMs?`, utilisation à la ligne 801.
2. `services/api/src/reasoning-input-planner.ts` — champ `ReasoningPlanParams.timeoutMs?` + transmission à `plannerParams`.
3. `services/api/src/server.ts` — lecture ENV + passage `timeoutMs` dans les params `runCognitiveAgent` (bloc `modelId`).
4. `.env.example` — **documenter** `KELYOS_PLANNER_TIMEOUT_MS` (modèle de configuration, **non** de la production ; **optionnel**, recommandé d'inclure au lot).
- **Hors périmètre mais signalé** : `services/api/src/objective-proposal.ts:160` code **aussi** `timeoutMs: 60_000` en dur (inférence de proposition d'objectif F77). Décision de **cohérence distincte** à valider, non incluse ici (le mandat porte sur le **planificateur**).

### 5.9 Risques de régression
- **Très faibles** : champs **optionnels/additifs**, défaut **inchangé** → comportement **identique** sauf si l'opérateur pose l'ENV. Aucune touche aux chemins de gouvernance. Les tests réels existants **acceptent déjà** `LLM_TIMEOUT` (f91/f102/f111), donc un timeout configurable qui échoue toujours en fail-closed les garde **verts**.

---

## 6. PHASE C — Garde-fous préservés (aucun contournement)

La proposition ne fais **que** la fiabilité temporelle de l'inférence ; elle ne modifie **pas** la gouvernance :
- Ne contourne **pas** `validatePlanProposal` (validation déterministe inchangée).
- Ne touche **pas** les décisions d'acceptation (F81/F88), l'autorisation d'exécution (F83), ni la séparation proposition/acceptation/autorisation/exécution/clôture.
- Ne transforme **jamais** une proposition en plan accepté.
- Ne modifie **pas** l'identité de l'acteur ni l'isolation tenant (`tenantId` vient du principal authentifié uniquement).
- Ne transforme **pas** un timeout en autorisation/résultat vérifié : timeout ⇒ `LLM_TIMEOUT`/503.
- Ne masque **pas** les erreurs modèle ; ne remplace **pas** l'inférence réelle par un mock.
- Réutilise la **seule** frontière `AIGateway` + le **seul** `AIRequest`/`validateAIRequest`.

---

## 7. PHASE D — Plan de tests (préparé, non exécuté)

**Déterministes (rapides, sans GPU)** :
1. `timeoutMs` configurable **transmis** au `AIRequest` du planificateur (param → gateway → provider ; vérifier via un provider d'enregistrement).
2. Valeur **invalide** (non numérique / <1000 / >300000) → **rechute** au défaut 60 000 à la racine de composition ; et, si injectée directement, `INVALID_REQUEST`/`DENY` via `validateAIRequest`.
3. **Timeout respecté** : provider factice qui dépasse le délai → `OLLAMA_TIMEOUT` → `LLM_TIMEOUT` (aucun faux succès).
4. **Erreur de timeout propagée** correctement (statut + absence de `proposal`).
5. **Aucune validation automatique** d'une proposition après timeout (`proposal === null`).
6. **Aucune exécution non autorisée** après timeout (frontières F82/F83/F84 inatteignables).
7. **Non-régression** des suites déterministes existantes (bande F103–F109 + unité).

**Réels (Ollama, lents, slot GPU unique — mesurer, ne pas inventer)** :
8. **À froid** : décharger le modèle (`unload`), puis une inférence de planification réelle ; **mesurer** la latence ; vérifier qu'elle **dé passe** 60 s (reproduction du phénomène) et qu'un `KELYOS_PLANNER_TIMEOUT_MS=120000` permet la `LLM_PROPOSAL_ACCEPTED` **réelle**.
9. **À chaud** : modèle résident (`keep_alive`) → inférence réelle sous la limite → `LLM_PROPOSAL_ACCEPTED`.
10. **Boucle complète F76 → F88** après correction (ré-utiliser le test continu F111), pour démontrer que C passe de PARTIAL à PASS **de façon reproductible**.

**Distinctions exigées pour les tests réels** : service inaccessible / modèle indisponible / timeout / erreur de génération / proposition invalide / génération réussie — **six** verdicts séparés, jamais fusionnés.

**Limites matérielles (honnêtes)** : latencecold ~108–114 s **mesurée** ici ; dépend du GPU (VRAM 1,27 Go), du slot unique et de l'échauffement. Si le froid ne peut être fièrement produit (modèle déjà résident), **déclarer le point non démontré** plutôt que simulé.

---

## 8. PHASE E — Diagnostic Git (lecture seule ; AUCUNE écriture)

| Élément | Observation |
| --- | --- |
| Racine effective du dépôt | `C:/Users/jerem/Desktop/OS2` |
| Commits | **0** (`git rev-list --count HEAD` ⇒ fatal, aucune révision) |
| Fichiers suivis | **0** (`git ls-files` vide) |
| Entrées non suivies | **48** (dossiers réduits au niveau supérieur) |

**Inventaire (catégories)** :
- **Source** : `packages/`, `services/`, `database/`, `scripts/`, `config` (via `services`/`packages`), `tsconfig*.json`, `package.json`, `package-lock.json`.
- **Tests** : `tests/`.
- **Rapports/preuves** : `docs/`, `logs/`.
- **Généré/transitoire** : `services/api/dist`, `packages/*/dist`, `logs/`, captures `_f*_*.txt`, `f29_baseline.txt`, `_scratch_*.mjs` (sondes jetables), `OS2/` (copie **imbriquée** parallèle du projet avec son propre `.venv`, `node_modules`, etc.).
- **Éditeur/outillage** : `.qoder/`, `qoder-plugins/`.

`.gitignore` **actuel** ne retient que **`.env`** et **`node_modules/`** : **`dist/`, `logs/`, `.venv*`, l'arborescence imbriquée `OS2/`, les `_scratch_*`/`_f*_.txt`** ne sont **PAS** ignorés.

**Risques de secrets (sans exposer le contenu)** :
- Un `git add` naïf du périmètre large inclurait la copie imbriquée `OS2/`, laquelle contient `OS2/mcp_token.txt` (jeton) et `OS2/.env`. Le motif `.env` ignore les `.env` **à tout niveau**, mais **`mcp_token.txt` n'est couvert par aucun motif** → **risque d'exposition** si inclu au premier commit.
- À vérifier avant tout add : aucun jeton/clé dans `logs/`, `docs/_f*`, `*.env`, `mcp_token.txt`.

**Stratégie de sauvegarde / premier commit recommandée (chantier distinct, à valider)** :
1. **Étendre `.gitignore` d'abord** : `dist/`, `logs/`, `*.log`, `.venv*/`, le cas échéant `OS2/` (si la copie imbriquée ne doit pas être versionnée), et tout fichier à jeton (`mcp_token.txt`).
2. **Définir le périmètre du 1er commit** : monorepo source (`packages/`, `services/`, `tests/`, `database/migrations/`, `scripts/`, configs, `docs/architecture/`), **hors** générés/transitoires.
3. **Vérifier** l'absence de secrets (`git status --ignored`, contrôle des chemins à jeton) **avant** `add`.
4. **Sauvegarde hors Git** (archive) préalable comme point de retour, tant qu'aucun commit n'existe.

**Aucune** initialisation, `add`, `commit`, suppression, nettoyage ou écriture Git n'a été effectué.

---

## 9. PHASE F — Interdictions respectées

- 0 fichier de production créé/modifié ; 0 test existant modifié ; 0 dépendance installée ; 0 modèle téléchargé ; 0 config système modifiée ; 0 écriture Git ; **0 timeout appliqué** ; 0 nouvelle frontière.
- Toutes les opérations d'inspection étaient **non mutatives** (lecture, `git status`/`rev-list`/`ls-files` en lecture, `Select-String`).

---

## 10. Décisions exigeant une validation expresse

1. **Appliquer** (ou non) la proposition §5 aux trois fichiers de production (+ `.env.example`).
2. **Valeur par défaut en ENV** pour ce matériel (recommandé 120000 ms) — une **décision de production**, pas un correctif improvisé.
3. **Aligner** (ou non) le `timeoutMs` de `objective-proposal.ts:160` hors du périmètre planificateur.
4. **Chantier Git** distinct : extension `.gitignore` + périmètre du premier commit (avec contrôle des secrets).

---

## 11. Verdict (§11)

```
FOUNDATION-112
STATUS = COMPLETE
VERDICT = COMPLETE
TIMEOUT_CURRENT_BEHAVIOR = codé en dur 60_000 ms (cognitive-planner.ts:801), enveloppe unique du POST /api/chat via OllamaProvider.infer(); recouvre charge+génération d'un modèle froid; OLLAMA_TIMEOUT_MS(config 8s) NE gouverne PAS l'inférence du planificateur (req.timeoutMs prime); borne contrat 1000..300000 deja appliquee par validateAIRequest
ROOT_CAUSE = enveloppe HTTP unique de 60s codée en dur recouvrant chargement VRAM + génération d'un modèle froid dont la latence mesurée (~108-114s) dépasse 60s sur ce matériel (hypothèse: charge dominante, non décomposée par mesure)
PROPOSED_CONFIGURATION = champ optionnel/additif CognitivePlanParams.timeoutMs + ReasoningPlanParams.timeoutMs; racine de composition lit KELYOS_PLANNER_TIMEOUT_MS (parse sûr, rechute défaut) calqué sur KELYOS_PLANNER_MODEL/resolveOllamaConfig; timeoutMs: params.timeoutMs ?? DEFAULT_PLANNER_TIMEOUT_MS (60000)
PROPOSED_DEFAULT_TIMEOUT = defaut CODE inchange 60000 ms; valeur ENV recommandee pour ce materiel 120000 ms (justifiee par latence mesuree; < plafond contrat 300000)
PROPOSED_FILES_TO_MODIFY = services/api/src/cognitive-planner.ts; services/api/src/reasoning-input-planner.ts; services/api/src/server.ts; (.env.example documentation)
TEST_PLAN = 7 deterministes (transmission, invalidite, timeout respecté, propagation, no-auto-validate, no-unauthorized-exec, non-regression) + 3 reels (froid, chaud, boucle F76->F88); 6 verdicts reels distingués
REAL_MODEL_TEST_STATUS = NOT_RUN (phase inspection/proposition; tests réels non exécutés ici) — latences réelles citées depuis F111/F45
COLD_START_LATENCY = ~108 s (F45 propose PASS) / ~114 s emprise 2-tentatives (F111-C); 1re inférence à froid > 60 s -> OLLAMA_TIMEOUT (mesuré)
WARM_START_LATENCY = modèle résident (keep_alive): génération sous la limite 60 s -> LLM_PROPOSAL_ACCEPTED observée sur re-essai à chaud (mesuré)
GOVERNANCE_RISKS = aucun: validation/acceptation/autorisation/exécution/isolation tenant non touchées; timeout reste fail-closed (LLM_TIMEOUT/503); aucune conversion proposition->plan; régression estimée TRES FAIBLE (champs optionnels, défaut inchangé; tests existants acceptent déjà LLM_TIMEOUT)
GIT_AUDIT = BLOCKED (0 commit, 0 suivi, 48 non suivis); .gitignore ne couvre que .env+node_modules; dist/logs/.venv/OS2 imbriqué/mcp_token.txt NON ignorés -> risque exposition secret au 1er add; stratégie premier commit proposée (chantier distinct)
PRODUCTION_FILES_MODIFIED = 0
TEST_FILES_MODIFIED = 0
GIT_WRITES = 0
CRITICAL_GAPS = correction non appliquée (en attente de validation); latence froide non décomposée (charge vs génération) hypothesis; test réel NON REEXECDTE dans cette phase
EXPLICIT_APPROVAL_REQUIRED = YES
NEXT_ACTION = valider la proposition §5 (application 3 fichiers + .env.example, valeur ENV 120000) puis exécuter le plan de tests §7 (dont froid/chaud + boucle F76->F88); chantier Git distinct (§8) en parallèle
NEXT_FOUNDATION = FOUNDATION-113 NON ENGAGEE
STOP = YES
```

**Fondation suivante non engagée. La correction n'est PAS appliquée. Arrêt après verdict ; j'attends une validation explicite avant toute implémentation.**
