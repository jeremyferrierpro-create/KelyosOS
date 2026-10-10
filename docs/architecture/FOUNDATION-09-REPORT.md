# FOUNDATION-09 — RAPPORT D'IMPLÉMENTATION
## REAL LOCAL MODEL PROVIDER — OLLAMA

> Périmètre : KELYOS vNext (monorepo TS, workspaces npm) à la racine du workspace.
> Le dossier legacy `OS2/OS2` n'a PAS été touché (règle 9).
> Ce rapport distingue STRICTEMENT : PROVEN (prouvé par exécution) / MEASURED
> (valeur réellement mesurée) / CONTRACT-PROVEN (prouvé par contrat, transport
> injecté, sans réseau) / BLOCKED (bloqué honnêtement) / UNKNOWN (inconnu) /
> NOT IN SCOPE (hors périmètre).

---

## 1. Verdict

**FOUNDATION-09 = COMPLETE** (plan d'implémentation livré et prouvé) —
**inférence locale réelle = BLOCKED** dans cet environnement (Ollama joignable,
0 modèle certifié installé). Le provider Ollama RÉEL existe, la frontière gateway
unique est conservée, le lifecycle et l'inférence réels sont raccordés, les
erreurs sont fail-closed, le timeout est réel, les tests contractuels et
d'architecture passent, et la régression F01→F08 est verte.

Aucune exécution réelle d'un modèle n'est présentée comme prouvée : elle est
honnêtement **BLOCKED** (motif `MODEL_NOT_INSTALLED`), jamais simulée.

---

## 2. Preuves mesurées

| Commande | Résultat | Statut |
|---|---|---|
| `node node_modules/typescript/bin/tsc -b` | `EXIT=0` | PROVEN |
| `node --test tests/unit/*.test.mjs` | 145 tests / 27 suites / 0 FAIL | PROVEN |
| `node --test tests/integration + tests/e2e` | 70 tests / 11 suites / 0 FAIL | PROVEN |
| `node --test tests/database/*.test.mjs` | 52 tests / 39 PASS / 0 FAIL / 13 SKIPPED | PROVEN (skips = DB non configurée) |
| `node scripts/probe-postgres.mjs` | `status=BLOCKED`, `DATABASE_NOT_CONFIGURED` | BLOCKED (honête) |
| Garde architecture `14p` (SINGLE OLLAMA BOUNDARY) | 16/16 gardes vertes | PROVEN |
| Suite `OLLAMA-REAL` (e2e) | 6/6 PASS (branche BLOCKED automatique) | PROVEN |
| Témoin externe `GET /api/tags` | `TAGS_COUNT=0` | MEASURED |
| Témoin externe `GET /api/ps` au boot | 0 modèle résident | MEASURED |
| Total agrégé | **267 tests, 0 FAIL, 13 SKIPPED** | PROVEN |

Delta vs FOUNDATION-08 (242 tests) : **+25** = 18 tests contractuels provider
(unit) + 6 tests OLLAMA-REAL (e2e) + 1 nouvelle garde d'architecture (14p).

---

## 3. Provider Ollama réel

Nouveau module : `packages/governor/src/providers/ollama.ts` — le SEUL
adaptateur backend autorisé « derrière la frontière » (règle 3 + PHASE 15).

- `class OllamaProvider implements LocalModelProvider`, `id = "ollama"`,
  capacités `chat/plan/embedding/vision`.
- **Découverte réelle** (`GET /api/tags`) : distingue les six états
  {Ollama indisponible, joignable+0, joignable+modèles, modèle demandé présent,
  modèle demandé absent} — aucun n'est maquillé en SUCCESS.
- **Inférence réelle** (`POST /api/chat`, `stream:false`) : normalise
  `message.content ?? response` en texte ; les tokens sont rapportés uniquement
  si le backend les a mesurés (`prompt_eval_count` / `eval_count`), sinon
  `usage = null` (UNKNOWN, jamais un nombre inventé).
- **Chargement sans téléchargement** (`POST /api/generate`, `keep_alive:"5m"`) :
  `load()` vérifie d'abord la présence via `status()` ; un modèle absent est
  refusé AVANT tout appel generate (NE JAMAIS tirer/pull un modèle).
- **Libération** (`POST /api/generate`, `keep_alive:0`).
- **Le provider ne décide JAMAIS une politique** : il ne contient aucun
  `isCertified/isLocalAllowed/decide/ResourceGovernor/AIGateway` (prouvé par la
  garde 14p). C'est le Governor qui autorise.
- `queryLoadedModels()` : lecture `GET /api/ps` seule, utilisée par le boot ;
  ne génère/chat/ne charge jamais.

---

## 4. Architecture

Chemin unique, inchangé et confirmé :

```
API → Inference Engine → Governor → AIGateway → LocalModelProvider → Ollama → modèle local
```

- `gateway.ts` conserve la décision de politique et le compteur `calls` ; il
  **délègue** l'IO réelle au provider. `request()` renvoie désormais
  `text`/`usage` normalisés en plus de `outputRef`.
- `AIGateway` expose un getter `providerId` (identité du backend actif).
- Le **constructeur par défaut** utilise le provider RÉEL :
  `provider ?? new OllamaProvider()`. La composition racine
  (`new KelyosRuntime()` → `new AIGateway(governor)`, aucune injection de stub)
  utilise donc le provider réel en production (règle 8).
- Barrel `packages/governor/src/index.ts` : `export * from "./providers/ollama.js"`
  (partage de la frontière unique ; `queryLoadedModels` provient désormais du
  provider, la double-export a été supprimée du gateway).
- Aucun nouveau système parallèle : même RunRegistry, EventStore, DataStorePort,
  ResourceGovernor, ModelRegistry, ModelReservationLedger, AIGateway,
  ExecutionProof, reserveIdempotency (aucun recréé).

---

## 5. Sécurité

- **Config par ENV uniquement** (`OLLAMA_BASE_URL`, `OLLAMA_TIMEOUT_MS`) ;
  `resolveOllamaConfig` ne lit JAMAIS `DATABASE_URL`.
- `normalizeOllamaBaseUrl` fail-closed : uniquement `http/https` ; refuse les
  identifiants embarqués (`OLLAMA_CONFIG_CREDENTIALS_FORBIDDEN`) ; http en clair
  limité à la boucle locale {localhost, 127.0.0.1, ::1, [::1]}, sinon
  `OLLAMA_CONFIG_INSECURE_REMOTE` ; URL invalide → `OLLAMA_CONFIG_INVALID_URL`.
- `describeOllamaConfig` : description expurgée (`scheme/host/port/timeoutMs`
  seulement) — sans chemin, sans identifiant, sans secret.
- **Timeout réel** via `AbortController` (clamp 1000..300000 ms).
- **Prompt transitoire** : `AIRequest.prompt` n'est ni persisté, ni hashé
  (`inferHash` l'exclut), ni loggé, ni renvoyé (prouvé par F09-R1/I1 et F09-R3).
- Erreurs structurées, jamais de fuite de stack ni de détail driver.

---

## 6. Tests

**Contractuels provider** (`tests/unit/foundation-09.test.mjs`, 18 tests,
transport INJECTÉ — jamais de réseau) : config par défaut/ENV, clamp du timeout,
schéma/créden/remote/URL invalides, description expurgée, inférence succès
(texte + usage mesuré + prompt transitoire non renvoyé), usage null, réponse
invalide, taxonomie d'erreurs (MODEL_NOT_INSTALLED/PROVIDER_SERVER_ERROR/
PROVIDER_HTTP_ERROR/PROVIDER_INVALID_JSON/OLLAMA_TIMEOUT/OLLAMA_UNAVAILABLE),
ping bénin sans prompt, découverte (présent/absent/indisponible), load sans pull,
load installé, unload, queryLoadedModels read-only, providerId gateway (réel
"ollama" par défaut + stub injecté). → **CONTRACT-PROVEN**.

**Gardes d'architecture** (`tests/unit/architecture.test.mjs`, 16 gardes 14a→14p) :
14a/14n étendues pour autoriser `providers/ollama.ts` ; **nouvelle 14p
SINGLE OLLAMA BOUNDARY** : seul gateway.ts+ollama.ts parlent Ollama ; le provider
ne porte aucune politique ; seul le gateway construit `OllamaProvider` ; l'inference-engine ne touche jamais Ollama directement.

---

## 7. Tests Ollama réels

Suite **`OLLAMA-REAL`** (`tests/e2e/foundation-09.test.mjs`, 6 tests) — auto-
détection de l'état du backend (PHASE 10), exécution réelle si et seulement si un
modèle certifié est présent, sinon BLOCKED honête :

- `F09-Z1` : le runtime est câblé au provider RÉEL (`/api/ai/state.provider == "ollama"`).
- `F09-Z2` : ZERO-MODEL-AT-BOOT confirmé (boot 0 modèle résident, gatewayCalls 0 ;
  témoin externe `/api/ps` = 0).
- `F09-R1` : inférence réelle honête. Dans CET environnement (Ollama joignable,
  0 modèle certifié) → **BLOCKED** (`MODEL_NOT_INSTALLED`), `aiGateway=NOT_CALLED`,
  gatewayCalls inchangé, `output=null`. Si un modèle certifié était installé →
  exactement UNE inférence mesurée (branche MEASURED du test).
- `F09-R2` : un modèle CANDIDATE reste DENIED fail-closed AVANT le provider réel.
- `F09-R3` : le prompt transitoire ne fuit jamais.
- `F09-R4` : régression — le plan demande F07 reste `aiGateway=NOT_CALLED`.

**BLOCKED ≠ FAIL et BLOCKED ≠ PASS** : la suite passe en attestant du BLOCKED
honnête ; elle n'affirme PAS qu'un modèle a réellement produit du texte.

---

## 8. NO-LLM-FIRST

AUCUN appel modèle au boot ni dans les plans déterministes. Le plan demande F07
reste NOT_CALLED (F09-R4). Les routes L0/L1/L4 et CLARIFY/REFUSE ne touchent
jamais la gateway. **PROVEN**.

---

## 9. ZERO-MODEL-AT-BOOT

`start()` n'appelle que `queryLoadedModels()` (lecture `/api/ps` seule) : aucun
pull, load, warmup, generate ou chat au démarrage. Boot proof :
`zeroModelAtBoot=true`, `modelsLoaded=[]`, `gatewayCallsAtBoot=0`. Témoin externe
`/api/ps` vide au boot. **PROVEN + MEASURED**.

---

## 10. SINGLE-GATEWAY

Toute la communication Ollama passe par la frontière `gateway.ts` et son unique
adaptateur autorisé `providers/ollama.ts`. Aucune `fetch` dans server.ts,
inference-engine, runtime, tools, data, router (gardes 14n/14p). Le gateway
délègue et ne duplique pas l'IO. **PROVEN (scan source statique)**.

---

## 11. SINGLE-SLOT

`MAX_LOCAL_AI_CONCURRENCY = 1` : l'unique `ModelReservationLedger` (un seul
instantié, garde 14o) pilote le cycle legacy ; aucune bifurcation. `/api/ai/state`
expose `reservation.maxConcurrency=1`. **PROVEN**.

---

## 12. PostgreSQL

`probe:db` → **BLOCKED** (`DATABASE_NOT_CONFIGURED`, aucun `DATABASE_URL`). Suite
`test:database` : 39 PASS / 13 SKIPPED (skips = base absente, non un échec). Le
stockage s'appuie sur le port injecté ; FOUNDATION-09 n'introduit aucune
migration (réutilisation des événements `ai.*` existants). **BLOCKED** pour la
persistance réelle.

---

## 13. Legacy OS2

`OS2/OS2` (dossier legacy imbriqué) **intact** — aucun fichier modifié dans ce
périmètre. **PROVEN**.

---

## 14. Fichiers créés

- `packages/governor/src/providers/ollama.ts` — provider Ollama RÉEL (269 l.).
- `tests/unit/foundation-09.test.mjs` — 18 tests contractuels (transport injecté).
- `tests/e2e/foundation-09.test.mjs` — suite `OLLAMA-REAL` (6 tests).
- `docs/architecture/FOUNDATION-09-REPORT.md` — ce rapport.
- `docs/architecture/kelyos_vnext_foundation_09.json` — livrable JSON.

---

## 15. Fichiers modifiés

- `packages/contracts/src/index.ts` — `AIRequest.prompt?` (transitoire) ;
  `LocalModelProvider.infer()` retour élargi `text?`/`usage?` (rétro-compatible).
- `packages/governor/src/gateway.ts` — délègue à `OllamaProvider` (défaut réel) ;
  propage `text`/`usage` ; getter `providerId` ; `LOCAL_MODEL_ENDPOINT` dérivé de
  `OLLAMA_DEFAULT_BASE_URL`.
- `packages/governor/src/index.ts` — barrel expose `providers/ollama.js`.
- `services/api/src/inference-engine.ts` — passe le prompt transitoire ; capte
  `gw.text`/`gw.usage` ; `provider = deps.gateway.providerId` (plus de
  `"local-endpoint"` codé en dur).
- `services/api/src/server.ts` — `/api/ai/state` expose `provider` (lecture seule).
- `tests/unit/architecture.test.mjs` — gardes 14a/14n étendues + garde 14p ajoutée.

---

## 16. UNKNOWN / BLOCKED

- **BLOCKED** : inférence locale RÉELLE (0 modèle certifié installé) — motif
  `MODEL_NOT_INSTALLED`. Déverrouillage : installer un modèle certifié puis
  relancer la suite `OLLAMA-REAL`.
- **BLOCKED** : persistance PostgreSQL (aucun `DATABASE_URL`).
- **UNKNOWN** : VRAM mesurée (aucune mesure réelle effectuée ; l'estimation du
  registre n'est PAS une valeur mesurée).
- **CONTRACT-PROVEN** (et non exécution réelle) : le chemin de SUCCÈS de
  l'inférence (provider → gateway → engine → API) est prouvé avec un transport
  injecté ; il ne prétend pas qu'un modèle a tourné.

---

## 17. Limités / Hors périmètre (NOT IN SCOPE)

Voice, Vision, RAG, Agents, CRM, ERP, Production, UI, WebGPU, nouveaux modèles,
benchmarks : **NON démarrés** (règle 10). Installation de logiciels/modèles :
**NON** (règle 11). Aucun fallback silencieux cloud (OpenAI/Anthropic/WebLLM) :
**AUCUN** (règle 7). FOUNDATION-10 : **NON démarrée**.

---

## 18. Verdict final

**FOUNDATION-09 = COMPLETE.** Le provider Ollama réel est implémenté, la
frontière gateway unique est conservée, le lifecycle et l'inférence sont
raccordés au backend réel via un chemin unique et fail-closed, la configuration
est strictement ENV/expurgée, les erreurs et le timeout sont réels, les tests
contractuels (18) + OLLAMA-REAL (6) + gardes (16/16) passent, et la régression
F01→F08 reste verte (267 tests, 0 FAIL). L'inférence locale réelle demeure
honnêtement **BLOCKED** tant qu'aucun modèle certifié n'est installé ; le
post-condition de succès réel est **CONTRACT-PROVEN**, jamais simulée.

---

## 19. STOP

**STOP = TRUE.** Mission FOUNDATION-09 terminée. FOUNDATION-10 et tout plan
subséquent (Voice/Vision/RAG/Agents/CRM/ERP/Production/UI) ne sont PAS démarrés.
