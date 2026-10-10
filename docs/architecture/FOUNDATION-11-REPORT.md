# FOUNDATION-11 — VALIDATION RUNTIME & GATE D'EXÉCUTION IA LOCALE

**Phase** : consolidation/vérification (PAS une phase de fonctionnalité).
**Objectif** : prouver que la base FOUNDATION-01 → FOUNDATION-10 forme un runtime
vérifiable de bout en bout, via de vraies requêtes HTTP et le chemin gouverné unique,
en respectant NO-LLM-FIRST et l'immuabilité de l'héritage `OS2/OS2`.

**Niveaux de preuve utilisés** : PROVEN (prouvé par test réel) / MEASURED (mesuré sur
l'environnement live) / CONTRACT-PROVEN (prouvé par contrat + garde d'architecture) /
BLOCKED (bloqué par l'infrastructure, résultat VALIDE) / UNKNOWN / NOT IN SCOPE.

Règle absolue : **BLOCKED ≠ FAIL et BLOCKED ≠ PASS**. Aucun PASS simulé.

---

## 1. VERDICT

La base vNext est **vérifiable de bout en bout sur HTTP réel**. Les 10 gates (A–J)
sont couvertes par des tests réels. Boot zéro-modèle, mission déterministe verticale,
idempotence HTTP, invariants STOP≠CANCEL, modes de défaillance fail-closed,
observabilité sans fuite, et gardes d'architecture sont **PROUVEZ**. La découverte
Ollama est **MESURÉE** (serveur joignable, 0 modèle). L'inférence locale réelle est
**BLOCKED / MODEL_NOT_INSTALLED** (aucun modèle certifié installé) — résultat honnête
et valide, non simulé. La preuve PostgreSQL de l'idempotence est **BLOCKED-DATABASE**
(DATABASE_URL absent). Régression : **0 FAIL**.

**Verdict global : VALIDATION RÉUSSIE avec limitations d'infrastructure documentées.**

## 2. BASELINE FOUNDATION-10

- Build : `tsc -b` → EXIT 0.
- Tests : `316 tests / 63 suites / 303 pass / 0 fail / 13 skipped`.
- Chaîne gouvernée unique déjà en place (F01–F10) : API → InferenceEngine →
  Governor → AIGateway → OllamaProvider → Ollama ; orchestration F10 sans LLM.
- `.env` héritage imbriqué `OS2/OS2` : SHA256
  `C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C`.

## 3. AUDIT INITIAL (PHASE A — code RÉEL, pas les rapports)

Lecture complète du chemin d'exécution IA et du plan de données :
- `packages/governor/src/gateway.ts` : AIGateway = **seule frontière** vers les
  modèles ; possède le compteur `calls` (incrémenté uniquement sur ALLOW→infer,
  jamais sur discover/status/load/unload) ; provider par défaut = vrai `OllamaProvider`.
- `packages/governor/src/governor.ts` : `MAX_LOCAL_AI_CONCURRENCY=1`, `MAX_LOADED_MODELS=1`,
  `decide` → ALLOW/DENY/DEFER/FALLBACK_EXTERNAL ; porte privacy + opt-in externe.
- `packages/governor/src/registry.ts` : `lfm2.5-2.6b-q4_k_m` CERTIFIED ; `llama3.1:8b`
  CANDIDATE/EXTERNAL_ONLY ; `measuredVramMiB` toujours UNKNOWN (aucune sur-déclaration).
- `packages/governor/src/reservation.ts` : `ModelReservationLedger` à **slot unique**,
  libère sur succès ET échec.
- `packages/governor/src/providers/ollama.ts` : IO réel unique (discover `/api/tags`,
  status, load/unload `/api/generate`, infer `/api/chat`, `/api/ps`) ; **ne télécharge jamais**.
- `services/api/src/inference-engine.ts` : `runControlledInference` (gates 0→4) ; le
  prompt est transitoire, jamais persisté/haché/loggé.
- `services/api/src/orchestration.ts` : `runOrchestration` NO-LLM, `aiGateway="NOT_CALLED"`,
  tenant serveur (`resolveTenant`), idempotence durable `${goalId}:${stepId}`, STOP
  = contrôle de cycle (jamais CANCEL).
- `services/api/src/server.ts` : routes HTTP réelles ; `API_PORT=4101` ; zéro SQL dans
  les routes ; backend = PostgreSQL si `DATABASE_URL`, sinon mémoire.

Conclusion d'audit : **toute l'infrastructure existe déjà** ; F11 n'ajoute aucune feature.

## 4. MODIFICATIONS

Aucune modification du code de production. Uniquement de la **vérification** :
- Ajout de tests d'intégration/E2E (voir §5).
- Ajout d'UNE garde d'architecture nécessaire (`14r`).

## 5. FICHIERS CRÉÉS / MODIFIÉS

**Créés** :
- `tests/integration/foundation-11.test.mjs` — GATE D (F11-05a/b/c), 3/3 PASS.
- `tests/e2e/foundation-11.test.mjs` — GATES A/B/C/E/F/G/H (F11-01..F11-10), 12/12 PASS.

**Modifiés** :
- `tests/unit/architecture.test.mjs` — ajout de la garde `14r` (17→18 tests, 18/18 PASS).

**Interdits / non touchés** :
- `OS2/OS2/**` (héritage) : **lecture seule**, jamais modifié.
- Aucune modification de ExecutionPolicy, registre, profil PowerShell, config Node,
  npm global, ni téléchargement/installation de modèle.

## 6. BOOT RÉEL (GATE A)

**PROVEN** via `startService(0)` (même chemin HTTP que l'entrée autonome) + GET `/api/health` :
- `API_PORT === 4101` (port vNext configuré par défaut).
- `boot.zeroModelAtBoot === true`, `boot.modelsLoaded.length === 0`.
- `boot.gatewayCallsAtBoot === 0`, `boot.llmGenerateCallsAtBoot === 0`.
- `governor.residentModel === null`.
Aucune inférence / chargement / téléchargement / warmup / LLM implicite au boot.
Témoin externe `/api/ps` : **0 modèle résident** (MEASURED), confirmant que le serveur
ne charge rien lui-même.

## 7. E2E DÉTERMINISTE (GATE B)

**PROVEN** via POST `/api/orchestration/run` (HTTP réel). Chaîne verticale complète :
HTTP → API → orchestration → décision → opérateur → ToolRegistry → ToolExecutor →
EventStore → DataStore → ExecutionProof.
- s1 `math.evaluate "20+22"` → value 42.
- s2 `math.evaluate` avec **dépendance de DONNÉES réelle** : son champ `expression`
  provient de `$steps.s1.output.expression` (sortie persistée de s1), remplaçant son
  gabarit `0*0` → value 42. (NB : la valeur numérique `output.value` ne peut alimenter
  directement un paramètre `expression` car le schéma d'outil exige une chaîne — la
  dépendance de données est donc démontrée via le champ texte persisté, ce qui reste
  une consommation réelle producteur→consommateur.)
- Status `COMPLETE` → HTTP 200 ; `aiGateway="NOT_CALLED"` sur tout le parcours.
- Identité complète propagée : tenant/traceId/goalId/planId/parentRunId.
- Journal `orchestration.observation` + cycle de vie du run via GET `/api/runs/:id/events`.
- Compteur Gateway **inchangé** pendant toute la mission.

## 8. IDEMPOTENCE (GATE C)

**PROVEN sur le backend courant du service** via HTTP réel :
- Même `idempotencyKey` envoyé deux fois : 1re = exécution (`replay ≠ true`), 2e =
  `replay === true`, **même `parentRunId`**, aucune réexécution destructive.
- Compte `store.runs` : augmente à la 1re exécution, **inchangé** au rejeu (aucun
  doublon d'événement ni de run).
**BLOCKED-DATABASE pour la preuve PostgreSQL** : `DATABASE_URL` absent. Jamais simulé ;
le test reflète honnêtement le backend réellement câblé (mémoire ici).

## 9. STOP / CANCEL (GATE D)

**PROVEN** (`tests/integration/foundation-11.test.mjs`, autorités réelles) :
- F11-05a : STOP après la 1re étape → status `STOPPED`, décision `STOP`, s1 `COMPLETED`,
  s2 `PENDING`, **aucune étape `CANCELLED`** ; run parent laissé `RUNNING` (preuve
  exploitable) ; journal conservé (observations persistées), **aucun `run.cancelled`**.
- F11-05b : machine d'états fail-closed — aucun état terminal n'a de transition
  sortante ; `STOP`/`STOPPED` ne sont pas des états d'étape ; `CANCELLED` n'est
  atteignable depuis `COMPLETED`/`FAILED`.
- F11-05c : `CANCELLED` n'est obtenu QUE par le chemin explicite
  `requestCancel`/`confirmCancel` — chemin **distinct** de STOP.
STOP n'étant pas déclenchable par HTTP (crochet du pilote), la preuve se fait au
niveau INTÉGRATION — niveau honnête.

## 10. GOVERNOR

**CONTRACT-PROVEN** : `ResourceGovernor` unique (injecté par la racine de composition),
concurrency locale = 1, modèles chargés = 1, `decide` refuse non-certifié/hors local
sans opt-in. Aucun contournement démontré par les gardes 14l/14o/14q/14r.

## 11. GATEWAY

**PROVEN / CONTRACT-PROVEN** : `AIGateway` = seule frontière ; le compteur `calls`
n'augmente que sur le chemin ALLOW→`provider.infer`. Découverte (`/api/ai/models`),
demande (`/api/ai/demand`) et orchestration laissent `calls` **inchangé** — vérifié par
les gates E, G et B sur HTTP réel.

## 12. OLLAMA (GATE E)

**MEASURED** : endpoint `http://localhost:11434` **joignable**.
- `/api/tags` : **0 modèle installé**.
- `/api/ps` : **0 modèle résident**.
- Via Gateway `/api/ai/models` : `installed=[]`, cohérent avec le témoin externe.
- VRAM **mesurée** = UNKNOWN (par design, jamais inventée).
Aucune installation, aucun téléchargement. La découverte n'est pas une inférence
(compteur Gateway inchangé).

## 13. INFÉRENCE LOCALE (GATE F)

**BLOCKED / MODEL_NOT_INSTALLED** (résultat VALIDE, auto-gaté) :
- Aucun modèle CERTIFIED installé → POST `/api/ai/infer` sur `lfm2.5-2.6b-q4_k_m`
  renvoie **HTTP 503 `BLOCKED`**, `aiGateway="NOT_CALLED"`, `output=null`, compteur
  Gateway **inchangé** : la frontière n'est jamais atteinte sans modèle réel.
- Le test F11-10 est **auto-gaté** : si un modèle certifié était réellement installé,
  il exigerait exactement UNE inférence mesurée (`provider="ollama"`, `calls+1`, sortie
  texte réelle, durée mesurée, slot unique). Ici, branche BLOCKED honnête.
- Chemin gouverné unique API→InferenceEngine→Governor→Gateway→OllamaProvider→Ollama
  **CONTRACT-PROVEN** par les gardes 14n/14o/14p/14r et la suite F09 OLLAMA-REAL.

## 14. OBSERVABILITÉ (GATE H)

**PROVEN** :
- Chaque événement porte `tenantId`, `runId`, `traceId`, `seq` (séquence monotone).
- `ExecutionProof` reconstruite : runId/tenantId/traceId/eventSeq/eventTypes/finalized.
- Rédaction : aucun payload HTTP (santé, événements, résultat) ne contient
  `DATABASE_URL`, `postgres://`, `password`, `apiKey`/`api_key`, `token=` ; le `taskId`
  est `[REDACTED]` ; le prompt transitoire n'est jamais echoïé.

## 15. SÉCURITÉ

**PROVEN / CONTRACT-PROVEN** :
- Tenant **serveur-contrôlé** (`resolveTenant`) : un `actorId` vide → refus (400 REFUSED),
  jamais un tenant fourni par le client.
- Aucun fallback cloud silencieux (`FALLBACK_EXTERNAL` sans provider = erreur explicite,
  jamais appelé sur les chemins testés).
- Pas de contournement de la Gateway, pas de route de chargement de modèle HTTP
  (`/api/ai/load` → 404), prompt/secret non loggés (`sanitizeForLog`).

## 16. ARCHITECTURE — GUARDS (GATE I)

**PROVEN** (`tests/unit/architecture.test.mjs`, 18/18). Gardes statiques (scans source) :
- `14a`/`14n` : endpoint modèle + `fetch` confinés à la Gateway/provider.
- `14l`/`14o` : autorités uniques câblées une fois ; un seul `ModelReservationLedger`.
- `14q` : orchestration NO-LLM / autorité unique.
- **`14r` (ajoutée en F11)** : exactement UN runtime d'orchestration + UN runtime
  d'inférence contrôlée ; les routes ne contiennent **aucun SQL** et **n'importent
  jamais le driver `pg`** ; la route orchestration appelle le moteur unique.
- La garde `14r` est volontairement bornée pour ne PAS signaler les valeurs par défaut
  légitimes de `ai-engine.ts` (`?? new ModelReservationLedger()` / `?? new ResourceGovernor()`),
  l'injection des singletons étant garantie par `14l`/`14o`.

## 17. TESTS

| ID | Gate | Fichier | Résultat | Preuve |
|----|------|---------|----------|--------|
| F11-01 | A | e2e | PASS | PROVEN (HTTP réel) |
| F11-02 | A | e2e | PASS | PROVEN |
| F11-03 | B | e2e | PASS | PROVEN |
| F11-04 | C | e2e | PASS | PROVEN (backend courant) / BLOCKED-DATABASE (PostgreSQL) |
| F11-05a/b/c | D | integration | 3× PASS | PROVEN |
| F11-06a..e | G | e2e | 5× PASS | PROVEN |
| F11-07 | H | e2e | PASS | PROVEN |
| F11-08 | I | unit (arch) | PASS (14r) | CONTRACT-PROVEN |
| F11-09 | E | e2e | PASS | MEASURED |
| F11-10 | F | e2e | PASS | BLOCKED/MODEL_NOT_INSTALLED (auto-gaté) |
| (J) client→API→runtime→persistance→HTTP | J | e2e (tout) | PASS | PROVEN |

E2E : 12/12. Intégration F11 : 3/3. Architecture : 18/18.

## 18. RÉGRESSION (§19)

- Build `tsc -b` : **EXIT 0**.
- Suite complète (`npm test` via le wrapper `npm.cmd` déjà présent) :
  **332 tests / 71 suites / 319 pass / 0 fail / 13 skipped**.
- Delta vs baseline : **+16 tests** (12 E2E + 3 intégration + 1 garde `14r`),
  **+8 suites**, **+16 pass**, **0 FAIL**, skips inchangés (13).
- Aucune régression ; ajouts uniquement.

## 19. BLOCKED

- **BLOCKED / MODEL_NOT_INSTALLED** : inférence locale réelle — aucun modèle certifié
  installé (0 modèle via `/api/tags`). Résultat VALIDE et honnête.
- **BLOCKED-DATABASE** : preuve PostgreSQL de l'idempotence — `DATABASE_URL` absent.
  Jamais simulé ; la suite PG s'auto-skippe (13 skipped).

## 20. UNKNOWN

- **VRAM mesurée** par modèle : UNKNOWN par design (`measuredVramMiB` jamais inventé).
- Comportement d'inférence réelle avec un modèle présent : NON OBSERVÉ ici (aucun modèle
  installé) — la branche "PASS-MESURÉ" de F11-10 reste NON DÉCLENCHÉE, pas un échec.

## 21. LIMITES

- Validation exécutée sur backend **mémoire** (absence de `DATABASE_URL`).
- Inférence locale non exécutée (modèle absent) : le chemin gouverné est prouvé par
  contrat/gardes + suite F09, et par la branche BLOCKED honnête en F11.
- `npm` en PowerShell échoue via `npm.ps1` (exécution de scripts refusée par l'hôte) —
  problème de **WRAPPER SHELL**, non du runtime Kelyos ; contourné sans modification
  machine via `npm.cmd` (batch) et `node`. Le runtime et les tests tournent intégralement.

## 22. LICENCES

Aucune dépendance nouvelle ajoutée ; aucune licence modifiée. Héritage `OS2/OS2`
intacte. licences des paquets vNext inchangées (monorepo local `@kelyos/*`).

## 23. PREUVES

- SHA256 `.env` héritage : `C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C`
  (identique au baseline F10 → **immuable**).
- Mesures live : `/api/tags` count=0 ; `/api/ps` resident=0 ; `DATABASE_URL_SET=False`.
- tsc -b EXIT=0 ; suite 332/71/319/0/13 ; F11 e2e 12/12 ; F11 integration 3/3 ; arch 18/18.

## 24. CE QUI N'EST PAS DANS LE SCOPE (NOT IN SCOPE)

Voice/STT/TTS, Vision/RAG, Agents/VoiceBus/VisionBus/AgentRegistry, CRM/ERP, UI,
WebGPU, nouveaux modèles, nouveau planificateur/orchestrateur. ARIA : conceptuel uniquement.

## 25. MATRICE GATES → COUVERTURE

| Gate | Objet | Statut |
|------|-------|--------|
| A | Boot réel HTTP zéro-modèle | PROVEN |
| B | Mission déterministe verticale | PROVEN |
| C | Idempotence HTTP | PROVEN (courant) / BLOCKED-DATABASE (PG) |
| D | STOP ≠ CANCEL | PROVEN |
| E | Découverte Ollama | MEASURED |
| F | Inférence locale (si modèle) | BLOCKED/MODEL_NOT_INSTALLED (auto-gaté) |
| G | Modes de défaillance fail-closed | PROVEN |
| H | Observabilité + confidentialité | PROVEN |
| I | Gardes d'architecture | PROVEN (14r) |
| J | Test HTTP à échelle réelle | PROVEN |

## 26. VÉRITÉ DES NIVEAUX DE PREUVE

Chaque affirmation ci-dessus porte son niveau. Aucun BLOCKED n'a été converti en PASS.
La découverte et l'inférence sont rapportées telles que mesurées sur la machine live.

## 27. VERDICT FINAL & STOP

**Verdict : FOUNDATION-11 — VALIDATION RÉUSSIE.** La base F01→F10 est vérifiable de
bout en bout sur HTTP réel, avec limitations d'infrastructure documentées honnêtement
(BLOCKED ≠ FAIL/PASS). Régression saine, héritage immuable, aucune sur-architecture.

**STOP = TRUE.** Ne pas démarrer FOUNDATION-12 ni Voice/STT/TTS/Vision/RAG/Agents/
CRM/ERP/Production/UI/WebGPU/nouveaux modèles.
