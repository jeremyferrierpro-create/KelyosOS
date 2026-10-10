# RAPPORT FOUNDATION-07 — AI DEMAND & RESOURCE GOVERNOR

> Périmètre : couche déterministe de gouvernance de la demande IA, posée sur le
> plan Governor/Gateway/Registry déjà existant (F01→F06), sans système parallèle.
> Échelle d'affirmation : PROVEN / MEASURED / IMPLEMENTED / BLOCKED / UNKNOWN / NOT IN SCOPE.
> Règle absolue : aucun stub/simulation présenté comme fonctionnalité réelle ; aucun PASS
> fabriqué ; aucun BLOCKED transformé en PASS ; aucun UNKNOWN transformé en CERTIFIED sans
> mesure ; `DATABASE_URL` est un SECRET (jamais copié/affiché/committé).
> Langue du rapport : français. Date : 2 octobre 2026.

---

## 1. Résumé exécutif

FOUNDATION-07 introduit le **plan de demande IA déterministe** : étant donné une
`AiDemand`, la chaîne répond « cette demande a-t-elle réellement besoin d'une IA ? »,
et si oui « à quel niveau, avec quel modèle, quelles ressources, peut-on réserver
maintenant, différer, refuser, ou utiliser un fournisseur externe explicitement
autorisé ». Tout est **déterministe et fail-closed**. Aucun appel de modèle n'est
effectué par ce plan : le classificateur classe, le Governor/ledger **réserve puis
libère** la ressource pour prouver le port unique (single-slot), et la trace
`ai.*` + l'`ExecutionProof` sont enregistrées sur les autorités existantes. Le
`aiGateway` retourné est littéralement `NOT_CALLED`.

Statut : **FOUNDATION-07 : COMPLETE** (périmètre déterministe). Constructions
PROVEN/IMPLEMENTED, tests vérifiés sans régression, PostgreSQL **BLOCKED**
honnêtement (aucun `DATABASE_URL`), VRAM mesurée **UNKNOWN** (aucune mesure réelle),
Ollama **non démarré / zéro modèle au boot** (témoin externe UNKNOWN si hors ligne).

## 2. État initial (baseline F06 re-vérifiée)

- `tsc -b` : exit 0, 0 erreur (re-capturé au démarrage de F07).
- `npm test` baseline F06 : **179 tests / 30 suites / 166 PASS / 0 FAIL / 13 SKIPPED**.
- `npm run probe:db` : **BLOCKED** — `DATABASE_NOT_CONFIGURED`.
- `npm run test:database` : **52 / 39 PASS / 0 FAIL / 13 SKIPPED**.
- Autorités uniques préexistantes, conservées : `ToolRegistry`, `ToolExecutor`,
  `RunRegistry`, `EventStore`, `ApprovalStore`, `DataStorePort`, `ResourceGovernor`,
  `AIGateway` (seul détenteur de l'endpoint réseau), `ExecutionProof`, idempotence
  `reserveIdempotency`.

## 3. Fichiers créés

- `packages/governor/src/classifier.ts` — classificateur de demande IA déterministe.
- `packages/governor/src/lifecycle.ts` — machine d'états du cycle de vie modèle.
- `packages/governor/src/reservation.ts` — registre de réservation single-slot.
- `services/api/src/ai-engine.ts` — orchestrateur du plan de demande IA.
- `database/migrations/0004_ai_demand_events.sql` — migration additive des événements `ai.*`.
- `tests/unit/foundation-07.test.mjs` — tests unitaires F07 (28 tests).
- `tests/e2e/foundation-07.test.mjs` — tests E2E F07 sur HTTP réel (6 tests).

## 4. Fichiers modifiés

- `packages/contracts/src/index.ts` — contrats `AiDemand`/`AiDemandDecision`,
  niveaux `L0..L4`, validateurs (`+119` lignes), réutilisation de `TaskClass`/`DataClass`.
- `packages/governor/src/registry.ts` — registre enrichi (certification, fournisseur,
  capacités, disponibilité, `estimateVramMiB`, `measuredVramMiB`) sans casser F01.
- `packages/governor/src/index.ts` — baril d'exports (classifier/lifecycle/reservation).
- `packages/data/src/events.ts` — 9 types d'événements `ai.*` ajoutés à `RUN_EVENT_TYPES`.
- `services/api/src/server.ts` — branchement `aiEngine` + routes `POST /api/ai/demand`
  et `GET /api/ai/state` (réutilise les autorités existantes).
- `tests/database/contract.test.mjs` — assertions M1/M2/M3/M6 mises à jour pour inclure
  `0004_ai_demand_events` (longueurs 3→4), dans la foulée du précédent F05→0003.
- `tests/unit/architecture.test.mjs` — gardes **14m** et **14n** (voir §19).

## 5. Architecture générale

Deux flux canaux stricts, sans raccourci :
1. Déterministe : `Intent Router → Operator/Application Engine → ToolRegistry/ToolExecutor`.
2. Demande IA : `Intent Router → AI Demand Classifier → Resource Governor → Model Gateway → modèle`.

Le plan F07 (classifier + ledger + ai-engine) est **hors réseau** : seul `gateway.ts`
(préexistant) détient l'endpoint. Le Governor reste l'**autorité unique des ressources
IA** ; le Model Gateway l'**unique voie d'accès modèle**. Le Governor ne devient pas un
second `ToolExecutor` : il ne choisit jamais d'outil, ne fait jamais d'inférence.

## 6. Contrat AI Demand

`AiDemand` : `demandId, tenantId, runId, traceId, capability, requestedLevel, reason,
inputClass, outputClass, sensitivity (NONE|LOW|HIGH), latencyClass
(interactive|standard|batch), estimatedTokens:number|null, estimatedVramMiB:number|null,
externalAllowed, externalOptIn?, redacted?, createdAt`. `validateAiDemand` valide la
forme (`INVALID_DEMAND`) ; `validateAiDemandContext` exige tenant/run/trace
(`TENANT_MISSING`/`RUN_MISSING`/`TRACE_MISSING`). Aucune taxonomie parallèle : `TaskClass`
et `DataClass` existants sont réutilisés.

## 7. Classification déterministe (L0–L4)

Niveaux : `L0_DIRECT`, `L1_DETERMINISTIC_TOOL`, `L2_LOCAL_AI`, `L3_EXTERNAL_AI`,
`L4_DENIED`. Ordre du classificateur, purement déterministe :
1. Verrou de contexte (tenant/run/trace) → sinon `L4_DENIED`.
2. Verrou de forme → `L4_DENIED`.
3. Politique de déni (`policyAllowLocal:false` → `POLICY_DENIED_LOCAL`).
4. Directs (`clock`,`time`,`date`,`system.health`,`run.get`,`tool.list`…) → `L0_DIRECT`.
5. Outils déterministes (`math`,`convert`,`echo`,`identity`…) → `L1_DETERMINISTIC_TOOL`.
6. Capacité IA connue (`summarize`,`analyze`,`generate`,`code`,`embed`,`vision`…).
7. Capacité inconnue → déni, jamais deviné (`UNKNOWN_CAPABILITY_DENY`).
8. Consentement/ confidentialité externe → `PRIVACY_GATE_DENY`/`EXTERNAL_OPTIN_REQUIRED`/`L3_EXTERNAL_AI`.
9. Sinon IA locale → `L2_LOCAL_AI`.

`aiRequired` = `(level === L2_LOCAL_AI || level === L3_EXTERNAL_AI)` (sauf override
 explicite). Une demande déterministe n'appelle **jamais** un LLM.

## 8. Model Registry (certification + honnêteté VRAM)

- `CERTIFIED` : `lfm2.5-2.6b-q4_k_m`, `nomic-embed-text`, `moondream:1.8b`.
- `CANDIDATE` : `llama3.1:8b` — reste `EXTERNAL_ONLY`/localAllowed `false` pour la
  porte runtime F01, et ne peut **jamais** être promus `CERTIFIED` implicitement
  (`certifyModel` lève `MODEL_CERTIFICATION_REFUSED` sans preuve valable).
- Disponibilité VRAM de tous : `UNKNOWN`. `estimateVramMiB()` = estimation de
  planification ; `measuredVramMiB()` retourne **toujours** `{ value:null, source:"UNKNOWN" }`
  car aucune mesure runtime réelle n'a été exécutée. Une estimation n'est jamais une mesure.

## 9. Resource Governor (autorité unique)

Réutilise le `ResourceGovernor` F01 inchangé pour la décision ressource
(`ALLOW`/`FALLBACK_EXTERNAL`/`DEFER`/`DENY`). `MAX_LOCAL_AI_CONCURRENCY = 1`,
`MAX_LOADED_MODELS = 1`. Le Governor ne devient pas un second `ToolExecutor` : il ne
sélectionne aucun outil, n'exécute aucune inférence ; l'`ai-engine` lui délègue la
décision ressource puis pilote la réservation via le ledger.

## 10. Model Reservation (ledger single-slot)

Chaîne `REQUEST → VALIDATE → RESERVE → LOAD → EXECUTE → RELEASE`. Le ledger
(`ModelReservationLedger`) : échec fail-closed si contexte manquant (`DENIED`), rejoue
l'idempotence (`byKey`), occupe le port unique en `BUSY` (`RESERVED`), diffère le
second demandeur local exclusif (`DEFERRED`, `SLOT_BUSY`/`MODEL_SWAP_EXCLUSIVE_BUSY`).
`execute()` est **tenant-gated** (`TENANT_DENY`) et libère le port via `try/finally`
aussi bien en succès (`EXECUTED_OK`) qu'en erreur (`EXECUTED_ERROR`) : le port n'est
**jamais** laissé bloqué. Identifiant déterministe `resv_${sha256(tenant|key|model)}`.

## 11. Model Lifecycle (machine d'états)

`UNLOADED → LOADING → READY → BUSY → RELEASING → UNLOADED`, plus `FAILED`.
Transitions autorisées strictement définies ; `canTransition`/`assertTransition`
refusent toute transition illégale (`ILLEGAL_LIFECYCLE_TRANSITION`). Exemple prouvé :
`UNLOADED → BUSY` est refusé ; `reserve()` avant chargement lève l'erreur.

## 12. Model Gateway (unicité)

Le `gateway.ts` F01 reste l'**unique frontier réseau**. Aucune route n'appelle Ollama
directement ; aucun module de gouvernance F07 n'accède à l'endpoint. Ollama n'est
**jamais auto-démarré** ; **zéro modèle au boot**. Garde statique 14n : seul `gateway.ts`
emploie `fetch(` vers le réseau à travers toutes les racines.

## 13. External AI (opt-in uniquement)

Aucun appel cloud automatique. `L3_EXTERNAL_AI` n'est accordé que si
`externalAllowed` **et** `externalOptIn` explicites, **et** données non sensibles /
redigées. Sinon : `EXTERNAL_OPTIN_REQUIRED` ou `PRIVACY_GATE_DENY` (données `HIGH`
sur fournisseur externe). La route d'évaluation n'exécute pas d'inférence externe :
elle classe et (si autorisée) réserve/libère la ressource.

## 14. Sécurité (tenant / run / trace, fail-closed)

Verrou d'identité fail-closed : sans tenant, **aucun run n'est créé** et la réponse est
`UNAUTHORIZED` (HTTP 401, `runId:null`). Run et trace liés côté serveur. La réservation
est tenant-bound (exécution inter-tenant refusée `TENANT_DENY`). Aucun bypass de
politique/approbation. Aucun secret (`DATABASE_URL`, clés, tokens) affiché ou loggé
(`sanitizeForLog` réutilisé).

## 15. EventStore (événements ai.*)

Neuf types ajoutés à `RUN_EVENT_TYPES` : `ai.demand.created`, `ai.demand.decided`,
`ai.demand.denied`, `ai.demand.deferred`, `ai.resource.reserved`, `ai.model.loading`,
`ai.model.ready`, `ai.model.busy`, `ai.model.released`. Aucune table/EventStore parallèle :
les événements sont apposés sur le flux `run_events` existant, liés run/tenant/trace.

## 16. Migration PostgreSQL 0004 (additive)

`0001` épingle `run_events.type` par une contrainte CHECK (13 types). L'ajout des
`ai.*` exige une migration **additive** : `0004_ai_demand_events.sql` élargit la CHECK
`run_events_type_check` à un sur-ensemble (13 + 9 = 22 types), sans jamais supprimer de
ligne, enveloppée `BEGIN/COMMIT` et insérée dans `schema_migrations`. Les suites
`contract.test.mjs` (M1/M2/M3/M6) reflètent fidèlement la chaîne de 4 migrations.
`DATABASE_URL` absent → l'application réelle sur PostgreSQL reste **BLOCKED**.

## 17. ExecutionProof

L'`ai-engine` assemble une preuve **strictement** à partir des lignes run + événements
persistées (`getRun`/`listEvents`), en réutilisant le **même** contrat `ExecutionProof`
(type unique, aucune duplication). Elle expose `eventSeq`, `eventTypes`, `finalized`,
`status`, `idempotencyKey`, etc. Si relecture impossible → `null` (fail-closed).

## 18. Idempotence

Réutilise `reserveIdempotency` (scope `ai_demand`) avec un `runId` déterministe
`run_${sha256(tenant|scope|key)}`. Rejeu si settlement antérieur (aucun double
événement, aucun second run) ; `IDEMPOTENCY_CONFLICT` si même clé/demande différente ;
`CONFLICT` si évaluation antérieure encore en cours. Prouvé en unité (F07-26) et E2E.

## 19. Gardes d'architecture (statiques)

- **14m** : les modules de gouvernance F07 (classifier/lifecycle/reservation/registry/
  governor/ai-engine) ne référencent **jamais** `ollama`, `11434`, un endpoint, `fetch`
  ni l'`AIGateway` ; l'`ai-engine` doit figer `aiGateway:"NOT_CALLED"`.
- **14n** : la frontière réseau est **unique** — seul `gateway.ts` emploie `fetch(`
  à travers toutes les racines du monorepo.
- Gardes F01 préexistantes (14a/14c/14g/14i/14j/14k/14l) conservées sans régression.

## 20. Tests unitaires F07

`tests/unit/foundation-07.test.mjs` — **28 tests / 6 suites / 28 PASS / 0 FAIL** :
contrat (F07-01/01b), classification déterministe (F07-02..10, F07-22/23), registre
(F07-11/12/13), cycle de vie (F07-18), ledger single-slot (F07-14..17, 27, idempotence,
déni de contexte manquant), moteur IA trace+preuve+idempotence (F07-25/26, déni,
tenant manquant).backend mémoire = mêmes autorités que la prod, aucun système parallèle.

## 21. Tests E2E F07

`tests/e2e/foundation-07.test.mjs` — **6 tests / 6 PASS** sur HTTP réel :
F07-20 (zéro modèle au boot, gateway non appelée ; témoin externe Ollama `/api/ps`
PROVEN si joignable, sinon UNKNOWN), F07-24/25 (trace `ai.*` + `ExecutionProof` +
réserve puis libération, `NOT_CALLED`, port rendu libre, `maxConcurrency=1`),
F07-28 (régression : L0 déterministe clôturé sans réservation), déni fail-closed
(400 `INVALID_INPUT`), tenant manquant (401, aucun run), rejeu idempotent.

## 22. Gates G-F07-01..12

| Gate | Verdict | Preuve |
|------|---------|--------|
| G-F07-01 NO-LLM-FIRST | PASS | `aiGateway:"NOT_CALLED"` partout ; `gatewayCalls:0` |
| G-F07-02 ZERO-MODEL-AT-BOOT | PASS (local) / UNKNOWN (témoin externe) | `boot.modelsLoaded=[]`, `zeroModelAtBoot=true`, `gatewayCallsAtBoot=0` |
| G-F07-03 SINGLE-GATEWAY | PASS | garde 14n : seul `gateway.ts` `fetch` |
| G-F07-04 SINGLE-SLOT | PASS | `maxConcurrency=1`, `DEFER` si busy, libération sur erreur |
| G-F07-05 FAIL-CLOSED | PASS | déni sans exécution ; F07-06/07/08/09 |
| G-F07-06 TENANT-BOUND | PASS | `TENANT_DENY` inter-tenant ; 401 sans tenant, 0 run |
| G-F07-07 RUN-BOUND | PASS | run/trace liés ; événements run-scopés |
| G-F07-08 TRACE-BOUND | PASS | `TRACE_MISSING` fail-closed |
| G-F07-09 EXTERNAL-OPT-IN | PASS | `EXTERNAL_OPTIN_REQUIRED`/`PRIVACY_GATE_DENY` |
| G-F07-10 NO-ARIA-COPY | PASS | aucune copie ARIA ; conception déterministe neuve |
| G-F07-11 NO-PARALLEL-SYSTEM | PASS | réutilises RunRegistry/EventStore/DataStorePort/Governor/Proof/Idempotency |
| G-F07-12 REGRESSION-F01-F06 | PASS | suites F06→F01 encore vertes ; F07 additif |

## 23. PostgreSQL

Statut : **BLOCKED** dans cet environnement (aucun `DATABASE_URL`). Conformément à la
mission, aucun serveur n'est installé ni simulé. La logique contractuelle est prouvée
sur le backend **mémoire** (même port `DataStorePort`). La migration `0004` est écrite
et validée en statut additif ; son application réelle reste à exécuter dès qu'un
PostgreSQL autorisé est fourni. `probe:db` : BLOCKED. `test:database` : 39 PASS
contractuels, 13 SKIPPED (DATABASE-REAL-01..13).

## 24. Ollama

Ollama n'est **jamais** démarré par le plan F07 et aucun modèle n'est chargé au boot.
Le témoin externe `/api/ps` (lecture seule) est **UNKNOWN** quand le serveur est hors
ligne — jamais converti en PASS. Aucun appel réseau sortant depuis les modules F07.

## 25. Matériel (VRAM)

Aucune VRAM réelle n'a été mesurée : `measuredVramMiB()` = `UNKNOWN` partout. Les
estimations du registre (`estimateVramMiB`) sont des valeurs de planification et ne
préjugent pas de la certification. Aucun `CERTIFIED` n'a été accordé sur la base d'une
estimation. Hardware : **UNKNOWN** (non mesuré).

## 26. ARIA / legs

**NO-ARIA-COPY** : aucun code ARIA (legacy) n'a été copié. Le plan F07 est une
construction déterministe neuve reposant sur les primitives F01→F06 du monorepo vNext.
Le répertoire legacy `OS2/OS2` est **INTACT** : aucun fichier modifié sous le legs.

## 27. Régression F01→F06

`npm test` complet (périmètre) : **215 tests / 37 suites / 202 PASS / 0 FAIL / 13 SKIPPED**.
Delta vs baseline F06 (179/30/166/0/13) : **+36 tests / +36 PASS / +7 suites**
= unité F07 (28) + E2E F07 (6) + gardes architecture (2). Toutes les suites F01→F06
demeurent vertes ; F07 est strictement additif. `tsc -b` : 0 erreur.

## 28. Risques

- Réserve sans exécution : le plan prouve le port mais n'exécute pas l'inférence ; le
  chemin d'exécution réel reste à brancher en phase ultérieure, sous la même porte.
- Tenant lu depuis la demande dans la route d'évaluation (phase déterministe) ; le durcissement
  côté serveur résolu (resolveTenant) reste à unify en phase ultérieure.
- Application PostgreSQL réelle non exercée (BLOCKED) : la migration 0004 devra être rejouée
  sur vraie base pour valider la CHECK élargie.

## 29. Inconnus et limites

- VRAM mesurée : **UNKNOWN**. Ollama/charge modèle runtime : **UNKNOWN** (hors ligne).
- Inférence locale/externe réelle : **NOT IN SCOPE** (le plan classe/réserve/libère, n'infère pas).
- Hors scope déclaré : Voice/Vision/RAG/CRM/ERP/Production/UI, agents autonomes, multi-agent,
  planneur LLM, mémoire vectorielle, UI chat, WebGPU, STT/TTS.

## 30. Verdict final

- **FOUNDATION-07 : COMPLETE** (périmètre déterministe).
- BUILD : `tsc -b` exit 0, 0 erreur.
- TESTS : 215 tests / 37 suites / **202 PASS** / **0 FAIL** / 13 SKIPPED.
- Gates G-F07-01..12 : **PASS** (ZERO-MODEL-AT-BOOT : PASS local, témoin externe UNKNOWN).
- NO-LLM : PROVEN. SINGLE-GATEWAY : PROVEN. SINGLE-SLOT : PROVEN.
- TENANT/RUN/TRACE-BOUND : PROVEN. EXTERNAL-OPT-IN : PROVEN.
- RÉGRESSION F01→F06 : PASS. `OS2/OS2` INTACT. ARIA NO-COPY : PROVEN.
- POSTGRESQL : **BLOCKED** (aucun `DATABASE_URL`). OLLAMA : NON DÉMARRÉ / ZÉRO MODÈLE.
- HARDWARE/VRAM : **UNKNOWN**. LIMITES : aucune inférence exécutée par ce plan.
- PROCHAINE PHASE : FOUNDATION-08 (**non commencée**).
- **STOP : TRUE.**
