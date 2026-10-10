# FOUNDATION-13 — RESOURCE & MODEL GOVERNOR
## SPÉCIFICATION FORENSIQUE (READ-ONLY) & ARCHITECTURE

**Phase** : FOUNDATION. Mode : STRICT / FORENSIC / EVIDENCE-FIRST / READ-ONLY.
**Périmètre exclusif** : définir le **Resource & Model Governor** de KelyOS vNext.
**Aucun code. Aucune installation. Aucun modèle téléchargé.** Deux livrables
uniquement : le présent MD + `kelyos_vnext_foundation_13.json`.

**STOP GLOBAL** levé uniquement pour cette mission, **re-activé à la fin (§25)**.

Le code réel est la seule source de vérité. Niveaux de preuve employés :
**PROVEN** (existant dans le code vNext, vérifié par lecture + gardes) /
**OBSERVED** (constaté par exécution/observation directe) / **INFERRED** (déduit
d'une structure cohérente, non mesuré) / **UNKNOWN** (non établi). Pour le
registre de modèles : **DECLARED / MEASURED / ALLOWED / BLOCKED / UNKNOWN**.

> Constat structurant : le Governor **n'est pas à concevoir ex nihilo**. Un plan
> Governor **déjà implémenté** (`packages/governor` + `services/api/ai-engine.ts`
> + `services/api/inference-engine.ts` + contrats + gardes d'architecture) existe
> depuis FOUNDATION-01..09. Cette mission **audite le réel**, **formalise les
> invariants déjà PROVEN**, et **spécifie les lacunes** restantes pour une future
> phase CODE. Elle ne prétend pas qu'un appel futur existe.

---

## 1. CONTEXTE VALIDÉ (acquisition précédente)

- **FOUNDATION-05** — Application Execution Core : NO-LLM-first, exécution
  déterministe, `ApplicationCommand`, `ExecutionProof`, idempotence, `ApprovalStore`,
  `EventStore`, `RunRegistry`, `DataStorePort`. **PROVEN** (code + suites).
- **FOUNDATION-12** — persistance PostgreSQL réelle et durable (runs, events,
  idempotence, approvals, résultats, ExecutionProof reconstructible, isolation
  tenant) ; transition MEMORY → POSTGRESQL **PROVEN**. **PROVEN**.
- FOUNDATION-01..09 ont déjà posé le plan Governor (voir §5).
- **Règle** : ne pas modifier F05/F12 sauf anomalie directement nécessaire à cette
  mission. Cette mission est **lecture seule** : **aucune** modification.

## 2. CONTRAINTE MATÉRIELLE (référence)

Machine de référence (déclarée par la mission) : HP Z4 G4, Xeon W-2125, ~34 Go
RAM, **NVIDIA Quadro P2000, 5120 MiB VRAM**, Windows 11 Pro, **Ollama Windows
natif**, WSL2 abandonné comme runtime IA.

Politique d'environnement imposée : `OLLAMA_NUM_PARALLEL=1`,
`OLLAMA_MAX_LOADED_MODELS=1`.

Ancrage code (**PROVEN**) : `packages/governor/src/registry.ts` porte déjà
`VRAM_TOTAL_MIB = 5120`, `VRAM_CAP_MIB = 4600`, `MAX_LOCAL_AI_CONCURRENCY = 1`,
`MAX_LOADED_MODELS = 1`, `QUEUE_MAX = 20`. Le cap 4600 GiB reflète une **marge
WDDM** sur les 5120 MiB physiques (commentaire registry). La marge est une
**valeur de politique**, pas une vérité universelle (§9 la rend paramétrable).

Objectif : KelyOS ne doit **jamais** provoquer volontairement une concurrence GPU
incompatible avec la machine. **Invariant respecté par construction** : le
Governor occupe un **seul** créneau (`MAX_LOCAL_AI_CONCURRENCY = 1`).

## 3. PRINCIPE ARCHITECTURAL — NO-LLM-FIRST

KelyOS est **NO-LLM-FIRST** : un appel LLM **n'est pas** une étape obligatoire.
Une opération est d'abord **classifiée** avant tout accès IA.

Taxonomie **déjà PROVEN** dans le code, alignée sur deux enums uniques (aucune
taxonomie parallèle) :
- `TASK_CLASSES` = `L0_DIRECT`, `L0_DATA`, `L1_LOCAL`, `L2_LOCAL_AI`,
  `L3_EXTERNAL_AI`, `L4_HUMAN_APPROVAL` (`contracts/index.ts:7-15`).
- `DEMAND_LEVELS` = `L0_DIRECT`, `L1_DETERMINISTIC_TOOL`, `L2_LOCAL_AI`,
  `L3_EXTERNAL_AI`, `L4_DENIED` (`contracts/index.ts:393-400`).
- Projection level→TaskClass **sans parallélisme** dans
  `classifier.ts:51-57` (`LEVEL_TO_TASK_CLASS`).

La classification **déterministe sans modèle** est **PROVEN** :
`classifyAiDemand()` (`packages/governor/src/classifier.ts`) décide le niveau
d'après des signaux purs (capabilité, outil disponible, politique, tenant,
sensibilité, consentement, disponibilité ressource, permission externe, validité
trace/run). Elle **ne référence jamais l'endpoint**, **n'exécute rien**, et
**fail-closed** (tenant/run/trace manquant ou politique refusée ⇒ `L4_DENIED`).

Exemples de la mission mappés sur le réel :
- « Quelle heure est-il ? » ⇒ capabilité `time`/`clock`/`date` dans
  `DIRECT_CAPABILITIES` (`classifier.ts:14-24`) ⇒ **L0_DIRECT**, `aiRequired=false`,
  **aucun LLM**. **PROVEN**.
- « Crée le client Jean Dupont » ⇒ extraction/router déterministe si structure
  claire (L0/L1 via outil déterministe) ; sinon L2. **PROVEN** (mécanisme),
  **INFERRED** (qualité de la route dépend du futur routage sémantique).
- « Analyse les causes probables de la baisse de marge… » ⇒ capabilité `analyze`
  dans `AI_CAPABILITIES` (`classifier.ts:37-48`) ⇒ **L2_LOCAL_AI** (ou L3 si
  externe consenti) ⇒ **Governor obligatoire**. **PROVEN**.

## 4. OBJECTIF — PORTE UNIQUE VERS LES RESSOURCES IA COÛTEUSES

Le Governor est **l'unique porte d'entrée** vers les ressources IA coûteuses.
Aucun composant IA futur ne doit : charger un modèle, choisir un modèle GPU,
lancer une inférence concurrente, ignorer les budgets, contourner le Governor.

**État réel** : cet objectif est **déjà largement PROVEN** par le code + les
**gardes d'architecture** (`tests/unit/architecture.test.mjs`) :
- **14n** : seule `gateway.ts` + son adapter autorisé `providers/ollama.ts`
  peuvent appeler `fetch()`. Tout `fetch` ailleurs = bypass ⇒ l'audit fail.
- **14a** : le littéral d'endpoint (`11434` / `LOCAL_MODEL_ENDPOINT`) n'est
  autorisé que comme constante d'accès gateway/provider + allowlist security.
- **14m** : classifier / lifecycle / reservation / registry / governor /
  ai-engine **ne référencent jamais** l'endpoint, ne font **aucun IO**, ne
  détiennent **aucun** handle gateway/provider.
- **14g** : le plan outils (`packages/tools`, `packages/data`) n'importe jamais
  governor/gateway/ollama et n'utilise jamais `fetch`.
- **14f** : un endpoint model arbitraire fourni par l'utilisateur est rejeté
  (`ENDPOINT_NOT_ALLOWLISTED`, `security/index.ts:47-51`).

**Indépendance du domaine métier** : **PROVEN** — le Governor ne dépend
d'aucune entité CRM/ERP/métier ; il ne connaît que des **capabilities**, des
**modèles déclarés**, et des **budgets**.

## 5. AUDIT DU CODE EXISTANT — CARTOGRAPHIE COMPLÈTE

Cible : le **vNext** (racine `c:\Users\jerem\Desktop\OS2\` : `packages/*`,
`services/*`), **pas** le legacy `OS2/OS2`. Classification de chaque famille.

### 5.1 Appels LLM / inférence
| Élément | Source | Niveau |
|---|---|---|
| `AIGateway.request()` → décision Governor puis `provider.infer()` (SEUL chemin) | `governor/src/gateway.ts:101-161` | **PROVEN** |
| Compteur `gateway.calls` incrémenté **uniquement** sur ALLOW→infer | `gateway.ts:57,146` | **PROVEN** |
| Inférence Ollama réelle `POST /api/chat` (non-stream) | `providers/ollama.ts:217-256` | **PROVEN (code)** / **OBSERVED unavailable** (F11 : Ollama joignable, **0 modèle installé** ⇒ `MODEL_NOT_INSTALLED`) |

### 5.2 Appels Ollama / endpoint
| Élément | Source | Niveau |
|---|---|---|
| `OLLAMA_DEFAULT_BASE_URL = http://localhost:11434` (unique source) | `providers/ollama.ts:27` | **PROVEN** |
| `/api/tags` (discover), `/api/ps` (résidents), `/api/generate` (load/unload keep_alive), `/api/chat` (infer) | `providers/ollama.ts:166-256` | **PROVEN** |
| `queryLoadedModels()` lecture seule au boot (jamais generate/chat/load) | `providers/ollama.ts:261-268`, `runtime/index.ts:66-76` | **PROVEN** |
| Validation endpoint fail-closed (schéma/credentials/remote HTTP non-loopback rejetés) | `providers/ollama.ts:73-85` | **PROVEN** |

### 5.3 Références à des modèles
| Élément | Source | Niveau |
|---|---|---|
| `MODEL_REGISTRY` (4 entrées : `lfm2.5-2.6b-q4_k_m`, `nomic-embed-text`, `moondream:1.8b`, `llama3.1:8b`) | `registry.ts:40-99` | **DECLARED / PROVEN** (les `estimatedVramMiB` sont des **estimations**, jamais des mesures) |
| `FORBIDDEN_LOCAL_MODELS` (6 ids, dont `llama3.1:8b`) | `registry.ts:101-108` | **PROVEN** |
| `certification` ∈ CERTIFIED/CANDIDATE/UNLISTED ; promotion exige `CertificationEvidence` | `registry.ts:16-34,171-188` | **PROVEN** |
| `measuredVramMiB()` renvoie toujours `{value:null, source:"UNKNOWN"}` (aucune mesure) | `registry.ts:195-201` | **PROVEN** (honnêteté : estimation ≠ mesure) |

### 5.4 GPU / VRAM
| Élément | Source | Niveau |
|---|---|---|
| `VRAM_TOTAL_MIB=5120`, `VRAM_CAP_MIB=4600` ; refus si `estimatedVramMiB > VRAM_CAP_MIB` | `registry.ts:7-8,129,138` | **PROVEN** |
| `getState().vramUsedMiB` = estimation du modèle résident (`estimateVram`) | `governor.ts:53,61-64` | **INFERRED** (estimation de planification, pas mesure runtime) |
| Distinction model size / KV cache / context / overhead runtime / allocation GPU / concurrence | §8 (à spécifier) | **UNKNOWN** (non séparé dans le code : seul `estimatedVramMiB` global existe) |

### 5.5 AI timeouts
| Élément | Source | Niveau |
|---|---|---|
| `OLLAMA_DEFAULT_TIMEOUT_MS = 8000` (reads) | `providers/ollama.ts:29` | **PROVEN** |
| `OLLAMA_TIMEOUT_MS` env (borne 1000..300000) | `providers/ollama.ts:92-93` | **PROVEN** |
| `AIRequest.timeoutMs` (validé 1000..300000) + transport AbortController dur | `contracts:77,331` ; `providers/ollama.ts:107-131,220-223` | **PROVEN** |

### 5.6 Tailles de contexte
| Élément | Source | Niveau |
|---|---|---|
| `ModelEntry.contextSizeTokens` (nullable, sinon **UNKNOWN**, jamais inventé) | `registry.ts:31-32,63,91` | **DECLARED / PROVEN** (champ) |
| Budget de contexte **par requête** + stratégie de réduction | §14 | **UNKNOWN / NON IMPLÉMENTÉ** (aucun `ContextBudget` dans `packages/*` — grep négatif) |

### 5.7 Concurrence
| Élément | Source | Niveau |
|---|---|---|
| `MAX_LOCAL_AI_CONCURRENCY = 1` ; créneau exclusif ; `MODEL_SWAP_EXCLUSIVE_BUSY` / `SLOT_BUSY` | `governor.ts:126-140` ; `reservation.ts:112-130` | **PROVEN** |
| Séparation task / inference / model-residency / audio / CPU concurrency | §13 | **UNKNOWN** (seule la concurrence GPU=1 est modélisée ; pas d'axes audio/CPU distincts) |

### 5.8 Queues
| Élément | Source | Niveau |
|---|---|---|
| File du Governor (`QueueEntry[]`), `QUEUE_MAX=20`, `DEFER` + `queuePos` + `retryAfterMs` | `governor.ts:33-41,126-135` | **PROVEN** (en **mémoire** uniquement, non durable) |
| File de réservation (ledger, `DEFERRED`, queuePos=1) | `reservation.ts:112-130` | **PROVEN** |

### 5.9 Appels externes AI
| Élément | Source | Niveau |
|---|---|---|
| Interface `ExternalAIProvider.request(redactedPrompt, ctx)` | `contracts:236-240` | **PROVEN (contrat)** |
| Chemin `FALLBACK_EXTERNAL` ; si `!external` ⇒ `EXTERNAL_PROVIDER_NOT_CONFIGURED` **fail-closed** ; sinon prompt transmis **[redacted]** | `gateway.ts:118-138` | **PROVEN** (**aucun appel cloud réel** jamais effectué) |

### 5.10 Accès direct à un provider (interdits)
| Élément | Source | Niveau |
|---|---|---|
| Seul `providers/ollama.ts` touche le réseau derrière `gateway.ts` | gardes **14a/14n/14m/14g/14f** | **PROVEN** (par tests d'architecture) |

### 5.11 Ce qui pourrait devenir AI-capable (surface d'entrée actuelle)
| Route | Source | Niveau |
|---|---|---|
| `POST /api/ai/demand` ⇒ `evaluateAiDemand` (classification + réservation, **jamais** infer) | `server.ts:465-481`, `ai-engine.ts` | **PROVEN** |
| `POST /api/ai/infer` ⇒ `runControlledInference` (chaîne gouvernée gateway) | `server.ts:499-517`, `inference-engine.ts:1-48` | **PROVEN** |
| `GET /api/ai/state` ⇒ `governor.getState()` | `server.ts:482-495` | **PROVEN** |
| `GET /api/ai/models` ⇒ `gateway.discoverModels()` | `server.ts:518-525` | **PROVEN** |
| `POST /api/orchestration/run`, `/api/runs` ⇒ **aiGateway NOT_CALLED** (déterministe) | `orchestration.ts`, `application-engine.ts` | **PROVEN** |

**Cartographie totale** : le Governor existe et est **frontière unique PROVEN**.
Les lacunes réelles sont §8 (budgets composés), §10 (admission par mesure), §13
(axes de concurrence non-GPU), §14 (budget de contexte + réduction), §11 (provider
externe non configuré).

## 6. AUDIT DES CAPACITÉS SANS IA (à préserver L0)

Ensembles **déjà PROVEN** dans `classifier.ts` :
- `DIRECT_CAPABILITIES` (`classifier.ts:14-24`) : `clock, time, date,
  system.health, health, status, run.get, run.list, tool.list` ⇒ **L0_DIRECT**,
  sans modèle **ni** étape d'outil.
- `DETERMINISTIC_TOOL_CAPABILITIES` (`classifier.ts:27-34`) : `math, calculate,
  convert, evaluate, echo, identity` ⇒ **L1_DETERMINISTIC_TOOL** (outil
  déterministe, jamais un modèle).
- Capabilité inconnue hors ces ensembles et hors `AI_CAPABILITIES` ⇒
  **`UNKNOWN_CAPABILITY_DENY`** (L4) — **jamais** d'escalade silencieuse vers un
  LLM. **PROVEN** (`classifier.ts:138-140`).

Règle absolue respectée par la conception : **ne pas remplacer une capacité
déterministe par un LLM** ; si un outil déterministe sert déjà la capabilité, le
classifier **descend** au niveau L0/L1 (`classifier.ts:124-134`). Date/heure/
calcul/conversion/CRUD/validation/routage/permission/santé/DB/preuve relèvent de
L0/L1 (garantis par le ToolRegistry déterministe F05/F12). Les capacités
filesystem contrôlé/workflows/règles métier/recherche structurée restent L0/L1
tant qu'un outil déterministe les sert. **PROVEN** pour le mécanisme de garde ;
**INFERRED** pour les capacités CRUD/métier à venir (hors périmètre F13).

## 7. MODÈLE DE CAPACITÉ IA — CONTRAT ABSTRAIT (`AIRequest`)

**À spécifier (non codé ici)**. Le contrat existe déjà partiellement
(`contracts/index.ts:72-90`) : `AIRequest extends ExecutionContext` porte
`requestId, task (AITask), modelId, priority, timeoutMs, idempotencyKey,
dataClass, prompt? (transient), allowCloudFallback?, explicitOptIn?, redacted?`.
`ExecutionContext` apporte tenant/run/trace.

La **séparation minimale** exigée par la mission, mappée sur le réel + les champs
à ajouter pour la phase CODE :
| Concept mission | Statut actuel | Action future |
|---|---|---|
| task | `task: AITask` **PROVEN** | — |
| capability | portée par `AiDemand.capability` **PROVEN** ; absente d'`AIRequest` | propager capability dans `AIRequest` |
| provider | `LocalModelProvider`/`ExternalAIProvider` **PROVEN** | — |
| model | `modelId` **PROVEN** | — |
| context budget | **ABSENT** | ajouter `contextBudget` (voir §8/§14) |
| output budget | **ABSENT** | ajouter `maxOutputTokens` |
| latency budget | partiel : `timeoutMs` + `latencyClass` (dans `AiDemand`) | relier latencyClass → timeout effectif |
| resource budget | partiel : `dataClass`, priorité | ajouter `resourceBudget` (VRAM/RAM) |
| tenant | `ExecutionContext.tenantId` **PROVEN** | — |
| run | `AiDemand.runId` **PROVEN** | propager dans `AIRequest` |
| trace | `ExecutionContext.traceId` **PROVEN** | — |

Ce **contrat n'est pas codé dans cette phase** ; il est spécifié.

## 8. RESOURCE BUDGET

**À spécifier.** Le Governor doit représenter au minimum : VRAM budget, RAM
budget, context budget, max output tokens, timeout, concurrency, model residency,
priority, fallback policy.

Existant **PROVEN** : `timeoutMs` (borné), `priority` (3 niveaux :
`voice-interactive`, `operator-plan`, `batch-ingest`, `contracts:76`),
`concurrency` = 1 (`registry.ts:9-10`), `model residency` = 1 (`MAX_LOADED_MODELS`),
`fallback policy` (§12), VRAM **globale** via `estimatedVramMiB`/`VRAM_CAP_MIB`.

**Règle absolue** (mission §8) : **ne pas utiliser uniquement la taille du
fichier modèle comme mesure de sécurité.** Il faut **distinguer** : model size,
KV cache, context, runtime overhead, GPU allocation, concurrency.

État réel : seul un `estimatedVramMiB` **agrégé** existe. Les six dimensions
ci-dessus **ne sont pas séparées** ⇒ **UNKNOWN / NON IMPLÉMENTÉ**. Spécification
pour la phase CODE — `ResourceBudget` structuré :
```
ResourceBudget {
  vram:    { residentModelWeightMiB, kvCacheMiB, contextMiB,
             runtimeOverheadMiB, gpuAllocationMiB }   // décompose le total
  ram:     { hostMiB }                                // RAM système (~34 Go réf.)
  context: { maxContextTokens }                      // §14
  output:  { maxOutputTokens }                       // budget de sortie
  timeout: { inferenceMs }                           // déjà PROVEN (borne)
  concurrency: { gpu = 1, task, cpu, audio }          // §13, gpu seul borné
  residency: { maxLoadedModels = 1 }                  // déjà PROVEN
  priority / fallbackPolicy                           // §12
}
```
La **somme** (`vram.*` + marge) est confrontée à un **cap paramétrable**
(§9), pas à la seule taille de poids. `measuredVramMiB()` reste **UNKNOWN**
jusqu'à mesure réelle : l'estimation ne **vaut** jamais mesure.

## 9. POLITIQUE P2000

Politique initiale pour **5120 MiB VRAM**, **déjà partiellement PROVEN** :
`VRAM_TOTAL_MIB=5120`, `VRAM_CAP_MIB=4600` (marge WDDM ~520 MiB), un seul modèle
résident (`MAX_LOADED_MODELS=1`), une seule inférence GPU active
(`MAX_LOCAL_AI_CONCURRENCY=1`), `estimatedVramMiB > VRAM_CAP_MIB ⇒ DENY`.
Modèles locaux petits autorisés ; **aucune paire de modèles GPU** (swap exclusif,
`governor.ts:132-133`) ; **aucun chargement automatique d'un modèle lourd**
(see §12) ; `isLocalAllowed` **fail-closed** pour un modèle inconnu
(`registry.ts:124-131`).

**Exigence mission** : la politique doit être **paramétrable**, ne **pas**
hardcoder 3.5 GiB (ni 4600) comme vérité universelle. Action future : rendre
`VRAM_CAP_MIB` (et la marge) **configurables via environnement/politique**, avec
**marge de sécurité** explicite et **validation bornée** (à l'image de
`resolveOllamaConfig` qui valide `OLLAMA_TIMEOUT_MS`). Actuellement les caps sont
des **constantes exportées** (**OBSERVED** en dur) ⇒ à extraire en configuration.

## 10. MODEL REGISTRY (`ModelProfile`)

Registre **déclaratif déjà PROVEN** (`registry.ts` `ModelEntry`) : `modelId, task,
estimatedVramMiB, status, localAllowed, provider, capabilities,
contextSizeTokens, licenseClass, certification, availability, allowedTenants`.

États à distinguer (mission §10) — **déjà modélisés** :
- **DECLARED** : présent au registre avec estimation (ex. les 4 entrées).
- **MEASURED** : preuve de mesure réelle (`CertificationEvidence`) —
  **actuellement AUCUN modèle n'est MEASURED** (`measuredVramMiB → UNKNOWN`),
  et **rien n'est installé** sur Ollama (F11 **OBSERVED** : 0 modèle).
- **ALLOWED** : `isLocalAllowed = true` (CERTIFIED_DEFAULT sous le cap).
- **BLOCKED** : `FORBIDDEN_LOCAL_MODELS` / `status = EXTERNAL_ONLY` / dépasse cap.
- **UNKNOWN** : modèle absent du registre ⇒ **fail-closed DENY**
  (`MODEL_UNKNOWN_DENY`).

Exemples étudiés par la mission : `qwen3:0.6b`, `qwen2.5:3b`, `llama3.2:3b`,
`phi3:mini`. **Constat honnête** : **aucun de ces quatre ids n'est présent** dans
`MODEL_REGISTRY` ni dans `FORBIDDEN_LOCAL_MODELS` aujourd'hui. Leur statut réel =
**UNKNOWN** (non déclarés) ⇒ **DENIED fail-closed** par la porte actuelle. Pour la
phase CODE, ils doivent être ajoutés en **DECLARED** (avec `estimatedVramMiB`
= **estimation**, **jamais** une affirmation de compatibilité P2000) puis promus
**ALLOWED** **uniquement** après **MEASURED** (évidence de VRAM mesurée). **Il est
INTERDIT d'affirmer qu'un modèle respecte la P2000 sans mesure réelle** — la
mission ne doit donc **ni installer ni télécharger** de modèle (respecté :
lecture seule).

## 11. PROVIDER STRATEGY

Abstraction **déjà PROVEN** : `LocalModelProvider` (infer + discover?/status?/
load?/unload?, `contracts:265-280`) et `ExternalAIProvider`
(`contracts:236-240`). Le système décide **LOCAL / EXTERNAL / NO_AI** :
- **NO_AI** : niveaux L0/L1 ⇒ aucun provider touché (**PROVEN**, aiGateway
  NOT_CALLED).
- **LOCAL_OLLAMA** : L2 ⇒ `OllamaProvider` derrière `AIGateway` (**PROVEN**).
- **EXTERNAL_PROVIDER** : L3 ⇒ `FALLBACK_EXTERNAL`, **conditionné** à
  `allowCloudFallback && explicitOptIn && redacted && dataClass ∈
  {PUBLIC, INTERNAL}` (`governor.ts:96-108`). **Aucun cloud réel** : sans
  provider externe câblé ⇒ `EXTERNAL_PROVIDER_NOT_CONFIGURED` fail-closed
  (**PROVEN**). Indépendance métier : **PROVEN**.

## 12. FALLBACK

Règles **déjà PROVEN** : `LOCAL → EXTERNAL` (uniquement si opt-in explicite,
sinon DENY) ; refus de type `PRIVACY_GATE_DENY` pour données
CONFIDENTIAL/SENSITIVE (`governor.ts:101-106`). `LOCAL → NO_AI / CLARIFY` est
assuré en amont par le classifier (L0/L1/L4) plutôt qu'un LLM.

**INTERDICTION absolue** (mission) : `LOCAL → chargement automatique d'un modèle
plus lourd` (« GPU insuffisant → essayons plus gros »). **PROVEN par
construction** : `isLocalAllowed` ne promeut **jamais** un modèle ; un dépassement
de cap ⇒ `MODEL_EXCEEDS_VRAM_CAP` ⇒ **DENY/DEFER**, jamais un rechargement
d'un modèle supérieur. `loadModel()` ne **pull** jamais (only-installed,
`providers/ollama.ts:181-197`). La future politique de fallback doit rester :
**sur-poids ⇒ DENY ou CLARIFY ou EXTERNAL consenti**, jamais escalate GPU.

## 13. CONCURRENCE

Politique **explicite** et **partiellement PROVEN** : **GPU concurrency = 1**
(`MAX_LOCAL_AI_CONCURRENCY=1`), créneau **exclusif**, file `QUEUE_MAX=20`,
`DEFER` + `retryAfterMs` (`governor.ts:126-135`).

Axes à **étudier séparément** (mission §13) — **NON modélisés** aujourd'hui, à
spécifier pour la phase CODE (statut **UNKNOWN**) :
- **task concurrency** — plusieurs tâches simultanées (orquestre F10) ;
- **inference concurrency** — verrou GPU = 1 (seul axe **PROVEN**) ;
- **model residency** — `MAX_LOADED_MODELS=1` (**PROVEN**) ;
- **audio concurrency** — **NOT IN SCOPE** F13 (Voice interdit) ;
- **CPU concurrency** — non borné explicitement (**UNKNOWN**).

Règle de clarté : **ne pas confondre** plusieurs tâches simultanées avec
plusieurs inférences GPU simultanées. Cas F15.E : deux demandes IA ⇒ deux
**tâches** possibles (réservables/queue), **une seule inférence GPU** à la fois
(**PROVEN** : la 2ᵉ reçoit `DEFER`/`SLOT_BUSY`, jamais une 2ᵉ inférence
concurrente).

## 14. CONTEXT MANAGEMENT (`ContextBudget`)

**À spécifier — LACUNE RÉELLE**. Aucun `ContextBudget` ni stratégie de réduction
dans `packages/*` (grep négatif **OBSERVED**). Éléments à identifier :
historique conversationnel, RAG, documents, résultats d'outils, system prompt,
instructions d'agent.

Stratégie de réduction **ordonnée** à spécifier (phase CODE) :
1. **sélectionner** (ne retenir que les segments utiles au run/tenant) ;
2. **compresser** (densification) ;
3. **tronquer** (fenêtre bornée par `maxContextTokens`, cf. `contextSizeTokens`
   du registre) ;
4. **résumer** (via un niveau gouverné, jamais illimité) ;
5. **refuser** si budget dépassé (`CONTEXT_BUDGET_EXCEEDED` ⇒ DENY/CLARIFY,
   jamais un dépassement silencieux).

Invariant : **le contexte ne doit jamais croître sans limite.** Le budget
contexte rejoint `ResourceBudget.context` (§8). Aujourd'hui seul
`contextSizeTokens` (par modèle, nullable/**UNKNOWN**) existe ⇒ **NON IMPLÉMENTÉ**
pour la gestion active. **NOT IN SCOPE F13** : RAG (interdit) — mentionné comme
source de contexte à budgéter plus tard, sans conception RAG ici.

## 15. CAS CONCRET À MODÉLISER (mappés au réel)

| Cas | Attendu | Verdict Governor réel | Niveau |
|---|---|---|---|
| A. « Quelle heure est-il ? » | NO_AI | classifier ⇒ **L0_DIRECT**, `aiRequired=false` | **PROVEN** |
| B. « Crée un client » | déterministe si assez d'infos | L0/L1 via outil déterministe ; L2 seulement si extraction impossible | **PROVEN (mécanisme)** / INFERRED (route) |
| C. « Analyse ces données commerciales » | AI possible | `analyze` ⇒ **L2_LOCAL_AI** ⇒ Governor obligatoire | **PROVEN** |
| D. « Analyser un document de 100 pages » | context budgeting obligatoire | **LACUNE** : `ContextBudget` §14 non implémenté ⇒ à coder | **UNKNOWN** (à spécifier) |
| E. Deux demandes IA simultanées | 2 tâches, 1 inférence GPU | 2ᵉ ⇒ `DEFER`/`SLOT_BUSY` ; une seule `infer()` | **PROVEN** |
| F. Tâche IA dépasse budget local | EXTERNAL ou CLARIFY, jamais chargement sauvage | cap dépassé ⇒ `MODEL_EXCEEDS_VRAM_CAP` DENY ; external si opt-in ; **jamais** escalate GPU | **PROVEN** |

## 16. AUTORITÉ (le Governor n'est PAS une couche d'autorisation)

**PROVEN** : le Governor décide **quelle ressource IA est techniquement autorisée**
(putets, VRAM, concurrency), **jamais** « ce que l'utilisateur a le droit de
faire ». Les permissions restent dans l'Execution Core / Operator / Security
existants (F05/F12). Séparation préservée : **PresentationIdentity ⊥
AuthorityContext**. Le Governor ne tient aucun rôle d'approbation métier : les
approbations sont dans `ApprovalStore` (F05/F12, **PROVEN**), et `L4` du
classifier est une **dénégation de ressource/ressenti de sécurité**, pas une
permission utilisateur. Le Governor ne doit **jamais** absorber les permissions.

## 17. OBSERVABILITÉ

Événements **déjà partiellement PROVEN** dans `ai-engine.ts` (`EventStore`) :
`ai.demand.created`, `ai.demand.decided`, `ai.demand.denied`,
`ai.demand.deferred`, `ai.model.loading`, `ai.model.ready`,
`ai.resource.reserved`, `ai.model.released` (**PROVEN**).

Vocabulaire mission à couvrir (certains = phase CODE) : `AI_REQUESTED`,
`AI_SKIPPED` (L0/L1), `AI_DENIED_RESOURCE`, `AI_QUEUED`, `AI_STARTED`,
`AI_COMPLETED`, `AI_TIMEOUT`, `AI_FALLBACK`, `AI_PROVIDER_FAILED`, `MODEL_LOAD`,
`MODEL_UNLOAD`. **PROVEN** pour les jalons demandés ; **à ajouter** les événements
fin-d'inference (`AI_TIMEOUT`, `AI_PROVIDER_FAILED`, `MODEL_UNLOAD`) dans la
chaîne controlée.

Sécurité : **aucun secret dans les logs**. `sanitizeForLog` masque les clés
secrètes (`security/index.ts:69-84`) ; le `prompt` est **transient** — jamais
persisté/journalisé/haché/renvoyé (`contracts:80-84`, `providers/ollama.ts:14-16,
226`). **Jamais** journaliser API keys / `DATABASE_URL` / tokens / prompts
sensibles en clair. **PROVEN**.

## 18. FAILURE MODES (FAIL-CLOSED)

Comportements **déjà PROVEN** pour la ressource/permission :
| Condition | Résultat | Niveau |
|---|---|---|
| Ollama indisponible | `OLLAMA_UNAVAILABLE` (discover→[], status fail-closed) | **PROVEN** |
| Modèle absent | `MODEL_NOT_INSTALLED` (404 mappé honnêtement) | **PROVEN** |
| Modèle trop lourd | `MODEL_EXCEEDS_VRAM_CAP` ⇒ DENY | **PROVEN** |
| VRAM insuffisante | DENY (`estimatedVramMiB > cap`) | **PROVEN** |
| Timeout | `OLLAMA_TIMEOUT` (AbortController) | **PROVEN** |
| Provider externe indisponible | `EXTERNAL_PROVIDER_NOT_CONFIGURED` (fail-closed) | **PROVEN** |
| Contexte trop grand | `CONTEXT_BUDGET_EXCEEDED` | **NON IMPLÉMENTÉ** (§14) |
| File saturée | `QUEUE_FULL_RETRY_LATER` (`retryAfterMs`) | **PROVEN** |
| Tâche annulée | STOP ≠ CANCEL (F10/F11) ; libération du créneau | **PROVEN** |
| Tenant invalide | `TENANT_MISSING` ⇒ DENY (aucun run) | **PROVEN** |

Règle : **FAIL-CLOSED** pour ressources et permissions. **Aucun** `catch {
return fakeSuccess }` — les codes d'erreur sont structurés
(`OLLAMA_ERROR_CODES`, `providers/ollama.ts:32-44`). **PROVEN**.

## 19. AUDIT DES ARCHITECTURES EXISTANTES (concepts uniquement, aucune copie)

`D:\ALL_JARVIS\` **OBSERVED présent** (lecture seule, arborescence superficielle).
Projets constatés (dossiers + fichiers `LICENSE` en racine) :
`aria`, `hermes-agent-main`, `jarvis`, `jarvis-ai-assistant`,
`jarvis-assistant-vocal`, `jarvis_ai`, `JARVIS_V10.2`,
`openclaw-vocal-assistants`, `project-jarvis`.

**Licences** : **seule `aria` a une licence vérifiée** dans ce workspace
(**Apache-2.0**, via `docs/architecture/KELYOS-ARIA-FORENSIC.md`, échelle
KEEP_CONCEPT/ADAPT_CONCEPT/REBUILD_CONCEPT/REJECT/UNKNOWN/**LICENSE_BLOCKED**).
Les autres projets ont un fichier `LICENSE` **présent (OBSERVED)** mais **non lu**
ici ⇒ statut **UNKNOWN** tant que FORENSIC-01 (règles de licence établies) n'est
pas re-vérifié projet par projet. Règle héritée (mission) : **MIT** ⇒ code
potentiellement réutilisable **après vérification** ; **GPL** ⇒ clean-room /
concepts uniquement sauf décision juridique explicite ; **sans licence / licence
personnelle** ⇒ concepts uniquement. **Ne copier aucun code** : **respecté**
(cette phase est lecture seule ; aucun code externe absorbé).

Comparaison **conceptuelle** des briques Governor :
- **aria** (Apache-2.0) : interface `Brain` (simulated|api|local) ≈ notre
  `LocalModelProvider`/`ExternalAIProvider` ; **déjà satisfait** par KelyOS
  (concept only, aucun code pris). Aria **REJETÉ** pour l'exécution sans
  approbation (`new Function`) — incompatible avec notre posture fail-closed.
- **openclaw-vocal-assistants** / **jarvis-assistant-vocal** : concernent la
  **voix** ⇒ **NOT IN SCOPE** (Voice interdit). Leurs files/audio concurrency
  ne sont **pas** adoptées ici ; §13 les garde comme axe **UNKNOWN** futur.
- **hermes-agent-main / JARVIS_V10.2 / jarvis*** : agents/planification ⇒
  **NOT IN SCOPE** (Aucun nouvel agent). Seuls **concepts** de residency/queue
  peuvent inspirer la future phase CODE — jamais une copie.
- Leçon Governor : les systèmes audités tendent à **charger/appeler un modèle
  implicitement**. KelyOS fait l'inverse : **AUCUN** chargement/inférence sans
  (1) classification déterministe, (2) sanction Governor, (3) créneau exclusif,
  (4) frontier unique (garde 14n). Cette discipline est **PROVEN** dans notre
  code et doit rester.

## 20. TEST STRATEGY (invariants, pas de permutation)

Petite suite ciblée (future phase CODE). **Ne pas** créer des centaines de tests
artificiels. Invariants G1..G10 :
- **G1 NO_AI path** — capabilité L0/L1 ⇒ `aiGateway=NOT_CALLED`, aucun provider.
  (**déjà couvert** par gardes + E2E F05/F10/F11).
- **G2 resource denial** — modèle inconnu/trop lourd ⇒ DENY fail-closed
  (`registry.ts` + `governor.ts`) ; **PROVEN** par la logique, à verrouiller.
- **G3 single GPU inference** — 2 demandes ⇒ 1 `infer()`, 2ᵉ `DEFER`
  (`MAX_LOCAL_AI_CONCURRENCY=1`).
- **G4 model admission** — CANDIDATE/UNLISTED **jamais** promu sans
  `CertificationEvidence` (`certifyModel` refuse sans preuve).
- **G5 context budget** — dépassement ⇒ `CONTEXT_BUDGET_EXCEEDED` (dépend §14,
  **à coder**).
- **G6 external fallback** — opt-in requis ; sans provider ⇒
  `EXTERNAL_PROVIDER_NOT_CONFIGURED`, jamais d'appel cloud.
- **G7 cancellation** — STOP ≠ CANCEL ; libère le créneau sans convertir en
  CANCELLED.
- **G8 tenant propagation** — tenant/run/trace obligatoires ; manquant ⇒
  `TENANT_MISSING`/`RUN_MISSING`/`TRACE_MISSING` DENY.
- **G9 authority separation** — Governor ne statue pas la permission métier
  (test : verdict ressource ≠ autorisation utilisateur).
- **G10 deterministic without AI** — une mission déterministe (F11/F12) reste
  exécutable Governor en place, `aiGateway=NOT_CALLED` (non-régression).

Quelques E2E représentatifs : A/B/C/E/F de §15. **Interdit** : explosion de
tests de permutation.

## 21. CRITÈRE DE SIMPLICITÉ

**PROVEN** : le plan Governor est **unique** et **non dupliqué** :
- **une seule** frontière réseau (`gateway.ts` + `providers/ollama.ts`, garde 14n) ;
- **un seul** `ResourceGovernor` (instancié une fois par runtime, `runtime/index.ts:53-54`) ;
- **un seul** `ModelReservationLedger` partagé par le plan demand et le plan
  inférence (`server.ts:211`, `inference-engine` réutilise `ledger`) ;
- **une seule** machine à états de cycle de vie (`lifecycle.ts`) ;
- **aucune** taxonomie parallèle (levels → TaskClass par projection unique).

Interdictions mission — **toutes tenues** : pas de nouvelle architecture
parallèle ; pas de multi AI gateways ; pas de multi model managers ; pas de
multi queues non justifiées ; pas de tests historiques inutiles ; pas de wrappers
temporaires ; pas de patch machine-spécifique ; **pas de chemin absolu
utilisateur** (le code Governor n'utilise que l'endpoint loopback fixe
`localhost:11434`, jamais de chemin `C:\Users\...`). Toute abstraction a une
**responsabilité unique**.

## 22. DOCUMENTATION (livrables)

Uniquement :
- `docs/architecture/FOUNDATION-13-RESOURCE-MODEL-GOVERNOR.md` (ce document),
- `docs/architecture/kelyos_vnext_foundation_13.json`.

**Aucun code. Aucune installation. Aucun modèle téléchargé.** **Respecté.**

## 23. GIT / INTÉGRITÉ

- **Constat AVANT** (**OBSERVED**, vérifié) : la racine du workspace vNext
  `c:\Users\jerem\Desktop\OS2\` **n'est PAS un dépôt git** (`git rev-parse` ⇒
  `fatal: not a git repository`). Le dossier **legacy immuable** est
  `C:\Users\jerem\Desktop\OS2\OS2` ; les seuls `.git` présents y sont **legacy** :
  `C:\Users\jerem\Desktop\OS2\OS2\.git` et
  `C:\Users\jerem\Desktop\OS2\OS2\thinking-orbs\.git`. Par suite, `git status`/`HEAD`/
  `diff` **ne sont pas disponibles** pour le vNext : la vérification git
  avant/après est **NOT AVAILABLE** (§23 non applicable au vNext), **pas** un échec.
- **Intégrité alternative** : le legacy `OS2/OS2` doit rester **IMMUTABLE**. La
  mission étant **lecture seule** (aucune écriture, aucun `npm install`, aucune
  migration, aucun `.env` touché), l'immutabilité est **préservée par
  construction** ; vérification par **SHA256** du `.env` hérité **avant = après**.
- **Aucun** `git reset` / `clean` / `commit` / `push` effectué.

## 24. VERDICT

**B — SPECIFICATION READY WITH LIMITATIONS.**

La spécification du Governor est **assez précise pour une future phase CODE** :
les invariants centraux (porte unique, NO-LLM-first, classification déterministe,
créneau GPU exclusif = 1, fallback sans escalate, fail-closed, frontière réseau
unique, observabilité redactée, autorité ⊥ permission) sont **déjà PROVEN** dans
le code. **Limitations nécessitant des mesures/exécution futures** :
- **§8/§14** : `ResourceBudget` composé et `ContextBudget` + stratégie de
  réduction **non implémentés** (à coder) ;
- **§9** : caps VRAM **hardcodés** en constantes ⇒ à rendre **paramétrables** ;
- **§10** : admission **MEASURED** exige de **réelles mesures** runtime
  (VRAM/KV/contexte) — **interdites** en F13 (aucune installation) ;
- **§11** : provider **externe** non câblé (fail-closed) ;
- **§13** : axes de concurrence non-GPU (task/cpu/audio) non séparés ;
- **§19** : licences des projets `D:\ALL_JARVIS` autres qu'`aria` = **UNKNOWN**
  tant que FORENSIC-01 n'est pas re-vérifié projet par projet.

Ce n'est **ni A** (des items requis sont non implémentés/non mesurés), **ni C**
(pas de contradiction de responsabilités — le plan est unique et cohérent), **ni
D** (les contraintes sont établies par le code réel).

## 25. STOP

**STOP = TRUE.** Les deux livrables sont produits. **Aucune phase CODE** n'est
commencée. **Ne pas** démarrer Voice, Vision, RAG, Agents, CRM, ERP, Production,
UI. La phase suivante doit être **explicitement autorisée** après revue de
FOUNDATION-13. Le **STOP GLOBAL** est **ré-activé**.
