FOUNDATION-41

STATUS = COMPLETE
VERDICT = A
CODE_CHANGE = ADDITIVE (PROJECT payload + one sanctioned runtime slice + routes + 32nd guard)
PROJECT_IR = RUNTIME-PROVEN
GOVERNANCE = RUNTIME-PROVEN (risk/approval plane; ResourceGovernor NOT_EXERCISED by design — no model call)
HUMAN_VALIDATION = RUNTIME-PROVEN (real ApprovalStore PENDING→APPROVED/REJECTED transitions)
ARTIFACT = RUNTIME-PROVEN (single F22 buildArtifact, DOCUMENT artifact from PROJECT IR)
RENDERER = CONTRACT-PROVEN / UNWIRED (F23 renderArtifact stays descriptor-only + guard 14z unwired; real Markdown/HTML produced by a runtime deterministic serializer in the slice)
SERVING = RUNTIME-PROVEN (4 real HTTP routes on the ONE existing server, memory backend)
EXECUTION_PROOF = RUNTIME-PROVEN (real, reconstructed from run + append-only events; non-null proven end-to-end)
PERSISTENCE = RUNTIME-PROVEN (memory, ONE DataStorePort); DURABLE-PROVEN = BLOCKED (no live PostgreSQL in this environment)
SECURITY = RUNTIME-PROVEN (cross-tenant rejected, unauthorized validation rejected, XSS-escaped HTML, invalid-IR fail-closed, no secrets persisted)
TESTS = GREEN (26 new: 14 unit + 10 HTTP integration + 2 DB-gated-skipped)
GUARDS = 32/32 (31 unchanged + 14af; 14y relaxed to a single sanctioned consumer)
REGRESSION = CLEAN (tsc EXIT 0; full suite 1097 pass / 0 fail / 28 skipped; one precondition allowlist extended and documented)
NOT_PROVEN = LLM-driven specification enrichment (deterministic draft only; never mocked)
BLOCKED = PostgreSQL durable proof (DATABASE_NOT_CONFIGURED; DB suite skips honestly)
DEFERRED = browser UI slice, CRM/ERP/Figma/Voice/PC-control/agents/self-evolution, FOUNDATION-42
NEXT_PHASE = NOT STARTED (STOP after this report)
STOP = TRUE

---

## 1. Ce qui a réellement été implémenté

Le vertical slice **Option C** décidé en FOUNDATION-40 est implémenté de bout en bout et **réellement exécutable** :

```
USER REQUIREMENT
  → PROJECT IR            (buildProjectIr + validateIr — payload additif du ONE KelyosIr)
  → GOVERNANCE            (classifyRisk → L3, ApprovalStore, ToolExecutor gates — tous RÉUTILISÉS)
  → HUMAN VALIDATION      (ApprovalStore PENDING → APPROVED/DENIED : vraie transition d'état liée au run)
  → SPECIFICATION         (draft déterministe, SANS LLM — enrichissement LLM DEFERRED, jamais simulé)
  → DOCUMENT ARTIFACT     (buildArtifact — SEULE autorité F22, artifactType DOCUMENT, sourceIrType PROJECT)
  → RENDER + SERVE        (sérialiseur Markdown déterministe + projection HTML XSS-safe, côté runtime)
  → EXECUTION PROOF       (RunRegistry + EventStore → ExecutionProof RÉUTILISÉE, non-null)
```

Aucune nouvelle autorité : un seul `KelyosIr`, un seul `validateIr`, un seul `hashContent`, un seul
`Artifact`, un seul `DataStorePort`, un seul `RunRegistry`/`EventStore`/`ApprovalStore`/`ToolExecutor`,
une seule `ExecutionProof`. PROJECT est un **irType additif** validé **à travers** `validateIr`, jamais à côté.

## 2. Fichiers modifiés / créés

**Créés**
- `packages/contracts/src/project.ts` — contrat PROJECT (payload additif, `validateProjectIr`, `buildProjectIr`, `PROJECT_STATUSES`). Dépend uniquement de `intelligence.js`/`validator.js`/`context.js`.
- `services/api/src/project-vertical.ts` — **unique consommateur runtime sanctionné** du plan PROJECT + Artifact : cycle de vie `createProject`/`validateProject`/`getProject`/`getProjectArtifact`, outil `project.materialize` (approval-gated, SENSITIVE→L3), sérialiseur Markdown/HTML. Aucun LLM/réseau/fs/db/env/horloge/aléa ; exécution **uniquement** via l'`ToolPlaneOperator` injecté.
- `tests/unit/foundation-41.test.mjs` — 14 tests (IR, gouvernance, artifact, rendu, sécurité XSS).
- `tests/integration/foundation-41-http.test.mjs` — 10 tests HTTP bout-en-bout (dont ExecutionProof non-null + sécurité).
- `tests/database/foundation-41.test.mjs` — 2 tests PG-gated (skippés honnêtement sans serveur).

**Modifiés**
- `packages/contracts/src/intelligence.ts` — ajout de `"PROJECT"` au `IR_TYPES` unique.
- `packages/contracts/src/index.ts` — barrel `export * from "./project.js"`.
- `packages/contracts/src/artifact.ts` — `ARTIFACT_SOURCE_IR_TYPES` additif `+ "PROJECT"`.
- `services/api/src/server.ts` — enregistrement de l'outil dans `buildStores`, `projectDeps`, et 4 routes (`POST /api/projects`, `POST /api/projects/:id/validate`, `GET /api/projects/:id`, `GET /api/projects/:id/artifact`).
- `tests/unit/architecture.test.mjs` — guard **14af** (32ᵉ, unicité de l'autorité PROJECT) + relaxation de **14y** (un seul consommateur sanctionné).
- `tests/unit/foundation-17.test.mjs` — allowlist des couches de composition `validator.js` **étendue** à `project.ts` (correction de précondition documentée, §5 ci-dessous).

## 3. Preuves d'exécution

- `node node_modules/typescript/bin/tsc -b` → **EXIT 0** (monorepo complet, services/api + contracts inclus).
- Suite `unit + integration + e2e` → **1125 tests, 1097 pass, 0 fail, 28 skipped**.
- Guard suite `architecture.test.mjs` → **32/32** pass, 0 fail.
- `H3` (intégration HTTP) observe en réel : `create → VALIDATION_REQUIRED` (approval PENDING, `artifact = null`),
  `validate APPROVED → EXECUTED` avec `artifact.artifactId`, `executionRunId`, et une **ExecutionProof non-null** :
  `status = COMPLETED`, `finalized = true`, `toolId = project.materialize`, `eventTypes` contenant `tool.completed`.
- `H2` prouve §7 : avant transition humaine, `GET .../artifact` renvoie **409 ARTIFACT_NOT_READY** — aucun artefact
  « approuvé » sans validation réelle.
- Backend mémoire = **RUNTIME-PROVEN** ; la persistance passe par l'UNIQUE `DataStorePort`.

## 4. Tests (§14 couverts)

- **PROJECT IR** : valide/invalide, schéma, invariant tenant, hash retapé, statut hors-vocabulaire, irType trompé.
- **Gouvernance** : outil enregistré sur le registre standard, `requiresApproval`, `classifyRisk = L3`, idempotency required.
- **Artifact** : production DOCUMENT depuis PROJECT IR, traçabilité `sourceIrId/sourceIrType`, échec sur IR invalide.
- **Validation humaine** : proposed→validation_required→approved→executed, deny→denied, transition impossible (re-validate → 400).
- **Exécution** : exécution gouvernée complète, ExecutionProof générée, aucune preuve sur run échoué (DENIED).
- **Sécurité** : cross-tenant refusé (404), validation sans acteur refusée (403 ACTOR_MISSING), tenant manquant (403),
  requirement vide refusé (400), HTML échappé (aucun `<script>` brut persisté/servi).
- **HTTP** : création, lecture, validation, récupération d'artefact Markdown + HTML.

## 5. Problèmes découverts & corrections de précondition

1. **DOCUMENT IR imposait un mensonge `sourceFormat:"PDF"`** → résolu en construisant l'**artefact** DOCUMENT
   directement depuis l'IR PROJECT via `buildArtifact` (qui autorise toute `IR_TYPES` source), sans passer par le
   contrat d'extraction `document.ts`. Aucune chaîne statique : le contenu est sérialisé depuis le payload.
2. **`buildSpecArtifact` laissait passer une altération de payload** : `buildArtifact` ne re-valide que le root via
   `validateIr` (qui ne re-binding pas le hash du payload PROJECT). Correction : appel explicite de
   `validateProjectIr` en tête de `buildSpecArtifact` → fail-closed réel à la frontière artefact (test ART2).
3. **Permet l'unicité d'import `validator.js` (F17)** : `project.ts`, comme F19/F20/F21/F22/F26, **compose** l'autorité
   `validateIr`. Laallowlist du test existant a donc été **étendue** à `project.ts` — extension additive strictement
   documentée, aucun test affaibli/supprimé/skipé (invariant « barrel + couches de composition seulement » préservé).

## 6. Limitations (honnêtes)

- **LLM DEFERRED** : la spécification est un draft **déterministe** dérivé de la requirement. Aucun appel modèle,
  aucun mock présenté comme réel. Par suite l'**AI ResourceGovernor** n'est pas exercé (zéro admission modèle), ce qui
  est conforme au « ZERO LLM » du slice.
- **RENDERER** : le contrat F23 `renderArtifact` (descriptor-only, guard 14z « must stay unwired ») n'est **pas** câblé ;
  la production réelle Markdown/HTML est un sérialiseur déterministe côté **runtime** (module de la slice), pas un second
  contrat renderer. §9 explicitement : « respecter le contrat réel plutôt que la description » → le plan contract
  Renderer/Adapter reste unique et non câblé.
- **PostgreSQL** : **BLOCKED** dans cet environnement (`DATABASE_NOT_CONFIGURED`). Le test DB-gated existe et skip
  honnêtement ; la durabilité PROJECT repose sur le même `DataStorePort`/colonne `runs.result` que les preuves
  DATABASE-REAL existantes → **CONTRACT-PROVEN**, pas **DURABLE-PROVEN** ici.
- **UI navigateur** : aucune refonte de Home (F38 validée). La démonstration passe par les routes HTTP + la suite de
  tests ; une page vanilla minimale est **DEFERRED**.

## 7. Démonstration manuelle (≈2 min, mémoire backend)

```
# boot
node services/api/dist/server.js            # http://127.0.0.1:4101

# 1-2. requirement → PROJECT (gouverné)
curl -s -XPOST localhost:4101/api/projects -H 'content-type: application/json' \
  -d '{"tenantId":"tenant-A","actorId":"user-1","requirement":"Boutique e-commerce produits artisanaux"}'
# → validationState = VALIDATION_REQUIRED, approvalId, artifact = null

# 3-4. état gouverné + validation requise
curl -s "localhost:4101/api/projects/<projectId>?tenantId=tenant-A"
curl -s "localhost:4101/api/projects/<projectId>/artifact?tenantId=tenant-A"     # 409 ARTIFACT_NOT_READY

# 5-6-7. validation humaine → spécification → artifact (via transition réelle)
curl -s -XPOST localhost:4101/api/projects/<projectId>/validate -H 'content-type: application/json' \
  -d '{"tenantId":"tenant-A","actorId":"user-1","decision":"APPROVED"}'
# → validationState = EXECUTED + proof non-null (COMPLETED)

# 8-9-10. ouvrir l'artefact + preuve + traces
curl -s "localhost:4101/api/projects/<projectId>/artifact?tenantId=tenant-A&format=html"
curl -s "localhost:4101/api/projects/<projectId>/artifact?tenantId=tenant-A&format=markdown"
curl -s "localhost:4101/api/runs/<executionRunId>/events?tenantId=tenant-A"       # tool.completed, etc.
```
Aucune étape simulée.

## 8. Livrables

- `docs/architecture/FOUNDATION-41-REPORT.md` (ce fichier)
- `docs/architecture/kelyos_vnext_foundation_41.json`
- Code : `packages/contracts/src/project.ts`, `services/api/src/project-vertical.ts` (+ barrels/server/guards)
- Tests : `tests/unit/foundation-41.test.mjs`, `tests/integration/foundation-41-http.test.mjs`, `tests/database/foundation-41.test.mjs`
- Guard 14af (32ᵉ) + 14y relaxé ; allowlist F17 étendue (documentée).

## 9. Verdict final

**FOUNDATION-41 = A.** Le vertical slice complet `Requirement → PROJECT IR → validation IR → governance
(risk/approval) → human validation → specification → artifact → render → served artifact → ExecutionProof` est
**réellement démontré** de bout en bout sur le backend mémoire, avec : une seule autorité (guard 14af), aucun
contournement du Governor (aucun appel modèle — ZERO LLM respecté), aucun mock déguisé, aucun secret exposé,
aucune régression (suite verte, guards 32/32), et des classifications de preuve honnêtes
(PostgreSQL **BLOCKED**, LLM/UI **DEFERRED**). STOP : aucune FOUNDATION-42.
