# FOUNDATION-06-REPORT — TOOL PLANE + OPERATOR DÉTERMINISTE (NO LLM)

> Mission : KELYOS-VNEXT-FOUNDATION-06. Date : 2026-10-02.
> Langue : français. Workspace réel : `c:\Users\jerem\Desktop\OS2`.
> Échelle d'affirmation : PROVEN / MEASURED / IMPLEMENTED / BLOCKED / UNKNOWN / NOT IN SCOPE.
> Règle absolue : aucun stub/simulation présenté comme fonctionnalité réelle ; aucun PASS fabriqué ;
> aucun test existant affaibli. `DATABASE_URL` est un SECRET : il n'apparaît nulle part ici,
> dans aucun log, dans aucun fichier du vNext. `OS2/OS2` est traité comme LEGACY IMMUTABLE.

---

## 1. Objectif

Construire le véritable OPERATOR / TOOL PLANE déterministe de KelyOS vNext, et rendre le pipeline

`USER/API → NORMALIZER → INTENT ROUTER → APPLICATION ENGINE → TOOL REGISTRY → POLICY → APPROVAL GATE → TOOL EXECUTOR → RUN REGISTRY → EVENT STORE → EXECUTION PROOF`

suffisamment **générique** pour accueillir plus tard CRM/ERP/Production/Voice/Vision/RAG/Agents/UI,
**sans implémenter aucun de ces domaines**. FOUNDATION-06 ne reconstruit pas ce qui existe (F01→F05) :
il formalise la porte d'entrée unique du plan outils (l'Operator), le contrat d'outil, le moteur de
risque L0–L4, la découverte, les timeouts, et durcit les garde-fous architecturaux.

## 2. État initial (§0)

`FOUNDATION-01 → 05 : COMPLETE`. Avant toute écriture, l'état des lieux a été fait **sur le code réel** :

- `tsc -b` baseline : **PROPRE (0 erreur)**.
- `npm test` baseline (sans `DATABASE_URL`) : **144 tests / 26 suites / 131 PASS / 0 FAIL / 13 SKIPPED**.
- `npm run probe:db` : **BLOCKED** — `DATABASE_NOT_CONFIGURED` (aucun `DATABASE_URL` dans cet environnement).
- `npm run test:database` (sans env) : **52 / 39 PASS / 0 FAIL / 13 SKIPPED** — DATABASE-REAL-01..13 auto-skip.
- Ce qui existait déjà et n'a **pas** été reconstruit : `ToolDefinition`, `ToolRegistry`, `ToolExecutor`,
  `RunRegistry` (7 états), `EventStore` (13 types), `ApprovalStore`, `DataStore`/`PgDataStore`,
  `reserveIdempotency`, `ExecutionProof`, `mapErrorCode`, le routeur déterministe, `sanitizeForLog`.

## 3. Architecture implémentée

Une **porte d'entrée unique** est ajoutée au plan outils. Chemin obligatoire :

```
route HTTP fine
  → ToolPlaneOperator  (orchestre : découverte, version, risque, délégation)
    → ToolRegistry     (autorité unique des définitions)
      → ToolExecutor   (SEULE voie d'exécution : tenant, policy, permission, approval,
                        idempotency-policy, timeout, run lifecycle, events)
        → RunRegistry → EventStore → ExecutionProof
```

- L'**Operator** (`packages/tools/src/operator.ts`) ne lance **jamais** un handler, n'écrit **jamais**
  de SQL, ne crée **jamais** de Run/Event lui-même. invariant respecté : **OPERATOR ≠ TOOL EXECUTOR**.
- Les routes et le moteur applicatif n'appellent **plus directement** `executor.execute` : ils passent
  par `operator.execute` (guardes statiques 14j/14k/14l).

## 4. Changements

1. Contrat d'outil unique **étendu** (additif) au lieu d'être dupliqué : `requiredPermissions`,
   `timeoutMs`, `idempotencyPolicy`, `riskClass` (override). Aucune seconde définition d'outil.
2. **RiskEngine déterministe** L0–L4 (`classifyRisk`), déduit des métadonnées + contexte, jamais d'un LLM.
3. **Découverte** (`registry.listDescriptors/describe/schema`, Operator `discover/describe/schema`) :
   métadonnées sûres, schéma d'entrée, version, permissions, risque ; **n'exécute jamais** ;
   exclut `handler`, `allowedTenants`, `networkAccess`, `filesystemAccess`.
4. **Nouveaux garde-fous fail-closed** dans l'exécuteur : permission (§5), politique d'idempotence (§12),
   validité + respect du timeout (§13) avec code `TOOL_TIMEOUT`.
5. **Operator** formalisé comme porte unique ; câblé dans `buildStores` ; routes redirigées.
6. **ExecutionProof élargie** (§11) : toolId, statut final, timestamps, idempotencyKey, résultat — lus
   depuis les lignes persistées (jamais inventées).
7. **Outils de fondation** ajoutés : `tool.get`, `tool.schema`, `system.echo`, `system.identity`.
8. **API** : routes de découverte `GET /api/tools/:id` et `GET /api/tools/:id/schema`.

## 5. ToolDefinition

Contrat unique dans `packages/tools/src/types.ts`. Représente désormais : `id` (toolId), `version`,
`description`, `inputSchema`, `outputSchema`, `riskLevel` (READ/WRITE/SENSITIVE/DESTRUCTIVE/EXTERNAL),
`requiredPermissions` (NOUVEAU), `allowedTenants` (tenantPolicy), `idempotencyPolicy` (NOUVEAU),
`timeoutMs` (NOUVEAU), `capabilities`, `deterministic`, `requiresApproval` (approvalRequired),
`riskClass` (NOUVEAU, override). L'`executor` (handler) reste hors de la définition publique.
**ToolRegistry est l'autorité unique** ; aucun outil n'est exécuté sans passer par Registry/Executor.

## 6. ToolRegistry

`ToolRegistry` reste l'autorité : `register/resolve/has/list/validateInput` inchangés ; ajout de
`listDescriptors/describe/schema` (projections sûres via `toolDescriptor`). La résolution reste une
lookup pur + contrôle d'allowlist tenant (`TOOL_FORBIDDEN_TENANT`), **sans LLM, sans réseau**.

## 7. Operator

`ToolPlaneOperator` (nouveau). Responsabilités tenues (§8) : recevoir une intention déterminée,
résoudre l'outil (via Registry), contrôler la **version** (`isVersionCompatible`, fail-closed),
classifier le **risque**, pré-valider (`validate`, sans exécution), **déléguer** l'exécution au
`ToolExecutor`, observer le résultat, retourner un `OperatorOutcome` enrichi de `riskClass`.
Il ne exécute pas de handler, n'appelle pas de modèle, ne fait pas de SQL, ne contourne Registry/Policy/
ApprovalStore, ne crée pas de second EventStore/RunRegistry. **Preuve : garde statique 14k PASS.**

## 8. ToolExecutor

SEULE voie d'exécution. Séquence enrichie mais **identique sur le chemin succès** (les événements
`run.created→…→run.completed` sont **inchangés**, pour ne pas casser `X1`/`F05-01`) :
identité tenant → run (+ idempotence runId) → résolution → validation schéma → policy fs/net →
**permission (5b, NOUVEAU)** → approval (6) → **idempotency-policy (6b, NOUVEAU)** →
**validité timeout (6c, NOUVEAU)** → exécution **avec garde de temps** (`runWithTimeout`, `TOOL_TIMEOUT`).
Toute deniable voie reste fail-closed et produit trace run + événements.

## 9. Policy

Les politiques fs/net existantes restent en place (`POLICY_DENY_FILESYSTEM`/`POLICY_DENY_NETWORK`).
La **permission** est une politique supplémentaire : `requiredPermissions ⊆ permissions accordées`,
sinon `PERMISSION_DENIED` (projeté `FORBIDDEN` par `mapErrorCode`). Aucun bypass.

## 10. Approval

`ApprovalStore` **existant** réutilisé (aucun store parallèle). Stati vérifiés PENDING/RESOLVED
(APPROVED/REJECTED)/EXPIRED. Contraintes tenues : lien tenant/outil, expiration déterministe,
double résolution refusée (`APPROVAL_SETTLED`), approval d'un autre tenant refusée, approval falsifiée
(absence d'`approvalId`) refusée, approval expirée refusée. **Preuves : F06-06, F06-07, X4/X5/X6.**

## 11. Run lifecycle

`RunRegistry` **préservé** (7 états ; aucun état inventé). **STOP ≠ CANCEL** maintenu : STOP reste une
commande d'arrêt (présentation), CANCEL reste la seule transition d'autorité. Transitions testées (§9) :
cancel running → CANCELLED (F06-11), cancel pending (CREATED→CANCEL_REQUESTED→CANCELLED) — R4, cancel
completed/failed (terminal) → refus, already-cancelled → `ILLEGAL_TRANSITION` (F06-11 + H7 + R3).

## 12. EventStore

`EventStore` reste **source unique** ; **aucun type d'événement ajouté** et **aucun nom dupliqué**
(conformément à §10 : « utiliser les types déjà présents »). Le vocabulaire §10 est couvert par les
types existants : `run.created`, `run.started` (=`run.queued`+`run.started`), `tool.requested`
(=`tool.selected`), `tool.started`/`tool.completed`/`tool.failed` (validation incluse),
`approval.requested`/`approval.resolved`, `run.completed`/`run.failed`/`run.cancelled`.
Chaque événement conserve tenant/runId/traceId/sequence/type/payload contrôlé. **Preuve : F06-10/F06-11.**

## 13. ExecutionProof

Dérivée **uniquement** des lignes persistées (`store.getRun` + `store.listEvents`) ; `buildProof`
renvoie `null` si illisible (fail-closed, jamais fabriquée). Élargie (§11) pour vérifier :
`runId, tenantId, traceId, toolId, status, eventTypes/eventSeq, result, idempotencyKey,
createdAt/startedAt/finishedAt, finalized`. Une information absente reste `null`/absente, jamais inventée.
**Preuve : F06-01 (proof finalisée, toolId/status/timestamps), F06-09 (proof.idempotencyKey).**

## 14. Idempotence

Idempotence PostgreSQL de F05 **conservée** (`reserveIdempotency`, runId déterministe). Cas prouvés :
même tenant+tool+clé → même run/replay (F06-09, F05-04) ; clé identique/payload différent →
`IDEMPOTENCY_CONFLICT` (F05-05) ; tenant différent → isolation (F06-08, F05-11) ; clés différentes →
runs distincts (F05-06) ; concurrence → un seul run (F05-12). **Nouveau (§12)** : `idempotencyPolicy`
par outil ; `'required'` sans clé → `IDEMPOTENCY_KEY_REQUIRED` (fail-closed), testé en unité.

## 15. Security

Chaque chemin vérifie tenant, trace, permissions, policy, risque, approval, validation d'entrée —
**fail-closed**. Aucune route n'atteint un executor directement (garde 14j). Scans implémentés :
aucun appel `ToolExecutor` hors Operator/moteur ; SQL isolé dans DataStore/postgres ; **aucun appel
Ollama/cloud** dans le plan outils (garde 14g étendu à `operator.ts`) ; **aucun secret hardcodé**
(`DATABASE_URL` jamais copié/affiché, `sanitizeForLog` réutilisé) ; aucun bypass policy/approval.

## 16. Observabilité

Le plan outils expose : `traceId, runId, toolId, tenantId, duration` (timestamps run), `status`,
`errorCode`. Les sorties HTTP sont **redactées** via `sanitizeForLog` **existant** (aucune seconde
fonction de redaction). Jamais loggés : `DATABASE_URL`, password, API keys, tokens, secrets.

## 17. API

Serveur **unique** sur :4101, non dupliqué. Routes restées **fines** (aucun SQL, aucun accès provider
direct, aucun LLM). Endpoints existants inchangés. Ajouts : `POST /api/tools/:id/execute` et
`POST /api/runs` dorénavant via l'Operator ; `GET /api/tools/:id` (métadonnées) et
`GET /api/tools/:id/schema` (schéma). Option `permissionResolver` pour activer le gate de permission.

## 18. Tests

- `tsc -b` : **0 erreur** (PROVEN, exécuté).
- `npm test` : **179 tests / 30 suites / 166 PASS / 0 FAIL / 13 SKIPPED** (MEASURED). Delta vs baseline :
  **+35 tests / +35 PASS** = unité tool-plane-06 (20) + E2E foundation-06 (12) + gardes architecture (3).
  **Aucun test existant supprimé ni affaibli.**
- Nouveaux fichiers : `tests/unit/tool-plane-06.test.mjs` (risque L0–L4, découverte sans exécution,
  version/permission/idempotency-policy/timeout), `tests/e2e/foundation-06.test.mjs` (F06-01..12 sur HTTP réel).
- `tests/unit/architecture.test.mjs` : gardes **14j** (Operator = porte unique ; routes/moteur n'appellent
  pas `executor.execute`), **14k** (Operator n'exécute ni handler ni SQL, délègue au ToolExecutor),
  **14l** (autorités uniques câblées exactement une fois), et `operator.ts` ajouté aux scans 14c/14g.

## 19. PostgreSQL

Statut : **BLOCKED** dans cet environnement (aucun `DATABASE_URL`). Conformément à §21, le serveur réel
n'a **pas** été simulé ni remplacé par un faux succès. Le plan déterministe est prouvé sur le backend
**mémoire** (contractuellement identique, port unique `DataStorePort`). Les suites `tests/database`
(39 PASS contractuels ; DATABASE-REAL-01..13 SKIPPED) restent **sans régression**. FOUNDATION-06
**n'ajoute aucune migration** et ne modifie ni `0001`, `0002`, `0003` (leurs checksums sont déjà appliqués).
Pour lever le BLOCKED : fournir un PostgreSQL autorisé via `DATABASE_URL`, puis relancer
`npm run probe:db` / `npm run test:database`.

## 20. NO-LLM

**PROVEN** : `runtime.gateway.calls === 0` sur toute la chaîne F06 (witness primaire in-process) ;
witness externe **PROVEN** dans cet environnement : `GET /api/ps` Ollama joignable avec **0 modèle chargé**
(affiché par F06-12). Le LLM reste une capacité facultative L2 non intégrée ici. Aucun outil, l'Operator,
ni l'exécuteur ne référencent governor/gateway/ollama/`/api/chat`/`/api/generate` (gardes 14c/14g/14i).

## 21. Architecture scans

Garde-fous statiques exécutés et **PASS** : ToolRegistry autorité unique ; aucun routeur ne contourne
Operator/moteur (14j) ; aucun outil n'appelle Ollama/cloud (14g incl. operator.ts) ; ToolExecutor seule
voie d'exécution (14k exige la délégation) ; SQL isolé (14h) ; ApprovalStore/EventStore/RunRegistry/
ToolRegistry/ToolExecutor/Operator chacun câblé **exactement une fois** (14l) ; NO-LLM pour le plan
déterministe (14i). Ces tests **échouent** si une future modification introduit un bypass.

## 22. Régressions

Aucune régression sur F01→F05 : `tsc -b` propre ; suite complète **131 → 166 PASS**, **0 FAIL** aux deux
états, **13 SKIPPED** inchangés (les DATABASE-REAL s'auto-skipent sans env). Aucun compteur en baisse.
Chemin d'événements du plan outils **inchangé** sur le succès (les assertions `X1`/`F05-01` passent telles
quelles). Comportement existant préservé : le `permissionResolver` par défaut est permissif, donc
`billing.void_draft` et les flux d'approbation F02/F03/F05 se comportent comme avant.

## 23. Limites

- **Backend applicatif** : la preuve live de `ExecutionProof`/idempotence élargie porte sur le backend
  **mémoire** (parité contractuelle via le port unique). La colonne `result`/`idempotency_key` des runs
  est déjà persistée côté PostgreSQL (0002) ; FOUNDATION-06 ne change pas le schéma.
- **Permission par défaut permissive** : le gate n'est strict que si un `permissionResolver` est injecté
  (test F06-05). En production, le resolving d'identités→permissions relève d'une phase ultérieure.
- **Timeout** : borné par `timeoutMs` déclaré par outil ; un handler qui ignore l'annulation peut finir
  son travail en arrière-plan après `TOOL_TIMEOUT` (aucune annulation coercitive du handler, hors périmètre).

## 24. UNKNOWN

- Intégrité `OS2/OS2` par empreinte SHA256 : **NON RE-VÉRIFIÉE ICI** (dépôt git absent ; aucune écriture
  dans `OS2/OS2/` n'a été effectuée — cf. §26 fichiers). Classé **UNKNOWN** faute d'outil git, pas FAIL.

## 25. BLOCKED

- **PostgreSQL réel** (`probe:db`, `DATABASE-REAL-01..13`) : **BLOCKED** — `DATABASE_NOT_CONFIGURED`.
  Aucune donnée PostgreSQL fabulée.

## 26. Fichiers créés

| Fichier | Motif |
|---|---|
| `packages/tools/src/operator.ts` | NEW — ToolPlaneOperator (porte unique, §8) |
| `tests/unit/tool-plane-06.test.mjs` | NEW — risque/découverte/gates Operator (20 tests) |
| `tests/e2e/foundation-06.test.mjs` | NEW — F06-01..12 sur HTTP réel (12 tests) |
| `FOUNDATION-06-REPORT.md` | NEW — ce rapport |
| `docs/architecture/kelyos_vnext_foundation_06.json` | NEW — livrable machine-readable |

## 27. Fichiers modifiés

| Fichier | Op | Motif |
|---|---|---|
| `packages/contracts/src/index.ts` | MOD | `ExecutionProof` élargie (§11, additif optionnel) |
| `packages/tools/src/types.ts` | MOD | `ToolDefinition` (permissions/timeout/idempotencyPolicy/riskClass) + `classifyRisk`/`toolDescriptor`/`isVersionCompatible`/`RISK_CLASSES`/`IDEMPOTENCY_POLICIES` |
| `packages/tools/src/registry.ts` | MOD | découverte `listDescriptors`/`describe`/`schema` (§4) |
| `packages/tools/src/executor.ts` | MOD | gate permission, idempotency-policy, timeout + `TOOL_TIMEOUT`, `permissionsFor` |
| `packages/tools/src/builtin.ts` | MOD | outils `tool.get`/`tool.schema`/`system.echo`/`system.identity` ; `billing.void_draft` permission |
| `packages/tools/src/index.ts` | MOD | exports Operator/risque/découverte |
| `services/api/src/application-engine.ts` | MOD | dépendance `operator`, `buildProof` élargie, `mapErrorCode` (nouveaux codes) |
| `services/api/src/server.ts` | MOD | `buildStores` Operator + `permissionResolver` ; routes via Operator ; routes découverte ; `toolErrorStatus` |
| `tests/unit/architecture.test.mjs` | MOD | gardes 14j/14k/14l + `operator.ts` dans 14c/14g |

## 28. Dépendances

**Aucune dépendance ajoutée** (ni installée, ni téléchargée). Clean-room : aucun code d'Aria/Hermes/
OpenClaw/JARVIS copié ; aucun modèle installé/téléchargé ; aucun benchmark ; aucun appel cloud ; aucun
secret copié. Fondamentaux Node/TypeScript uniquement.

## 29. Verdict

**FOUNDATION-06 : COMPLETE** (périmètre déterministe). Le Tool Plane + Operator est opérationnel et
générique, sans système parallèle : contrat d'outil unique, RiskEngine L0–L4 déterministe, découverte
sans exécution, gates fail-closed (permission, idempotency-policy, timeout), Operator ≠ ToolExecutor,
Run lifecycle/STOP≠CANCEL/préservés, EventStore source unique, ExecutionProof persistée élargie,
idempotence conservée + politique par outil, sécurité/arch scans en place, NO-LLM PROVEN, aucune
régression F01→F05, aucun domaine hors périmètre commencé.

**États de preuve :**
- `tsc -b = 0 erreur` → **PROVEN**
- `npm test 0 fail` (166 PASS) → **PROVEN / MEASURED**
- ToolRegistry / Operator / ToolExecutor / Policy / Approval / Run / EventStore / ExecutionProof /
  tenant isolation / idempotence / fail-closed / NO-LLM / absence de bypass → **PROVEN** (via F06 E2E +
  unités + gardes 14j/14k/14l)
- PostgreSQL réel (DATABASE-REAL) → **BLOCKED** (honnête)
- Intégrité git `OS2/OS2` par empreinte → **UNKNOWN** (dépôt absent ; aucune écriture effectuée)
- CRM/ERP/Production/Voice/Vision/RAG/Agents/UI → **NOT IN SCOPE**

## 30. STOP

**STOP STRICT à FOUNDATION-06.** Aucun enchaînement vers FOUNDATION-07. Aucune implémentation Voice /
Vision / RAG / CRM / ERP / Production / agents / UI. `OS2/OS2` non modifié. Aucun secret exposé.
FIN DE FOUNDATION-06. STOP.
