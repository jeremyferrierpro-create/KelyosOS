# Feature Specification : persistance Missions/Artefacts GOUVERNÉE + espace de travail éditable

**Feature Branch**: `015-persistance-missions-artefacts-gouvernee`
**Created**: 2026-10-29
**Status**: implémentée, testée, prouvée en live — **PROVEN-LIVE** (voir `specs/REGISTRE.md` § P050)
**Origine**: deux dettes déclarées par la feature 014 — (a) `/api/missions` et `/api/artifacts`, « même faille, un cran plus bas », écrivaient sans session ni tenant alors que `useKelyos` y passe à **chaque mission** ; (b) l'espace de travail n'était **pas éditable à l'écran**.

> **Note méthodologique (écart assumé).** L'implémentation a précédé ces artefacts. La demande
> portait sur la fermeture d'une faille mesurée, et le premier geste imposé était la **mesure du
> terrain** (clés étrangères, colonnes, nombre de lignes, écrivains réels). Cette spec est écrite
> juste après, à partir des faits mesurés et du code livré — **aucun FR n'a été inventé pour
> justifier après coup** : chaque exigence décrit une garantie effectivement tenue, reliée à un
> test ou à une assertion live. Le plan et le modèle de données sont **repliés** dans les
> § Architecture et § Entités (pas de `plan.md`/`data-model.md` séparés).

## Contexte et terrain mesuré (2026-10-29)

| Mesure | Valeur constatée |
|--------|------------------|
| `GET /api/missions` sans cookie | **200** + missions de **tous** les tenants |
| `POST /api/missions` sans cookie | **200**, création possible par n'importe qui |
| `GET /api/artifacts` sans cookie | **200** + artefacts de **tous** les tenants |
| `POST`/`DELETE /api/artifacts` sans cookie | **200**, écriture et suppression libres |
| Portée exigée | **aucune** ; tenant | **aucune colonne** |
| Colonnes réelles de `missions` | `id, project_id, title, goal, plan, status, current_agent, started_at, completed_at, created_at` |
| Colonnes réelles de `artifacts` | `id, project_id, mission_id, title, type, file_path, content, version, metadata, created_at` |
| Clés étrangères | `missions.project_id → projects(id)` CASCADE ; `artifacts.project_id → projects(id)` CASCADE ; `artifacts.mission_id → missions(id)` SET NULL |
| Lignes | `projects` **0**, `missions` **0**, `artifacts` **0**, `kernel_projects` **0** |
| Écrivains de ces deux tables | **exactement deux** : `src/app/api/missions/route.ts`, `src/app/api/artifacts/route.ts` |
| Noyau | `kernel_tenants` **1**, `kernel_principals` **1**, `kernel_credentials` **1** |
| Journal Drizzle | **9** enregistrements après la 0015, **10** après application de la 0016 |

*Source des lignes : le comportement HTTP des routes legacy est établi par **lecture des handlers**
(aucune garde, aucun filtre) ; les colonnes, clés étrangères et comptes de lignes sont **mesurés en
base** par une sonde en lecture seule ; les écrivains sont établis par recherche exhaustive.*

**Cause racine** : ces deux routes datent d'avant le noyau gouverné. Elles n'ont jamais été
migrées quand le reste du runtime est passé à `runGuarded`, si bien que la **production** des
missions (ce que l'opérateur obtient de son travail) était la seule donnée encore lisible et
écrite par tout le monde.

**Régression réelle découverte par la mesure** : depuis la feature 014, `ensureDefaultProject()`
rend un identifiant de `kernel_projects`. Or `missions.project_id` porte une clé étrangère vers la
table **legacy** `projects` : l'insertion aurait été **refusée** en base. La persistance des
missions était donc cassée, pas seulement non gouvernée — ce que la mesure a établi **avant**
d'écrire.

## User Scenarios

### US1 — La production d'une mission appartient à son tenant (P1)

1. **Given** aucune session, **When** un client appelle `GET /api/missions`, **Then** `401` dans l'enveloppe gouvernée, **aucune** donnée.
2. **Given** une session sans `mission:read`, **When** il liste, **Then** `403`, le dépôt n'est jamais appelé.
3. **Given** une session avec `mission:read`, **When** il liste, **Then** `200`, uniquement les missions **de son tenant**.
4. **Given** deux tenants A et B, **When** A crée une mission, **Then** B ne la voit **jamais**.
5. **Given** une mission créée avec un espace réel, **When** on la relit en base, **Then** le lien vit dans `kernel_project_id` et la colonne legacy `project_id` est **restée NULLE**.

### US2 — Un artefact ne se rattache qu'à ce qui est à soi (P1)

1. **Given** une session avec `mission:write`, **When** il enregistre un artefact lié à **son** espace et à **sa** mission, **Then** `200`, contenu **intégral**, checksum SHA-256 conforme.
2. **Given** une mission d'un autre tenant, **When** il y rattache un artefact, **Then** `404` — aucun lien inter-tenant n'est écrit.
3. **Given** l'espace d'un autre tenant, **When** il y rattache un artefact, **Then** `404`.
4. **Given** un identifiant d'artefact déjà pris **dans son tenant**, **When** il enregistre, **Then** `409` — pas d'écrasement silencieux.
5. **Given** un artefact d'un autre tenant, **When** il le supprime, **Then** `404`, et l'artefact de l'autre tenant **survit**.

### US3 — L'espace de travail devient visible et éditable (P1)

1. **Given** une session ouverte, **When** il ouvre l'application « Espaces », **Then** il voit ses espaces (nom, slug, état, date de création) ou une **liste vide honnête**.
2. **Given** un nom valide, **When** il crée un espace, **Then** la liste se met à jour sans rechargement.
3. **Given** un espace existant, **When** il le renomme, **Then** le nouveau nom s'affiche et le **slug ne change pas** (l'identité de l'espace n'est pas son étiquette).
4. **Given** un espace actif, **When** il l'archive, **Then** l'état passe à « Archivé » et reste **réversible**.
5. **Given** un espace, **When** il demande la suppression, **Then** une **confirmation en deux temps** est exigée ; seule la seconde confirmation supprime.
6. **Given** un nom déjà porté par un autre espace, **When** il valide, **Then** le refus est **local et explicite** (accents et casse ignorés), sans appel réseau.

## Edge Cases

- Session expirée ou révoquée → `401`, jamais une liste vide trompeuse.
- Filtre `projectId`/`missionId` qui n'est pas un UUID → `invalid_input`.
- `limit` hors bornes (`0`, `999`) → `invalid_input`.
- Écriture **cross-site** → `403` **avant** résolution d'identité.
- Mission **sans** espace → `projectId: null`, jamais un espace inventé.
- Contenu d'artefact supérieur à 64 Ko → miroir objet **best-effort** ; un échec du miroir ne fait pas échouer l'enregistrement, la base reste source de vérité.
- Purge objet après suppression → best-effort ; la suppression en base fait foi.
- Hydratation refusée au démarrage → dégradation **journalisée**, état local conservé (jamais « aucune mission » présenté comme un fait).
- Renommage à l'identique de l'espace en cours d'édition → **pas** un doublon.
- Action en cours → boutons désactivés, aucune double soumission.

## Requirements

**Fonctionnels**

- **FR-001** : les cinq verbes (`missions` GET/POST, `artifacts` GET/POST/DELETE) exigent une session résolue serveur ; sans session → `401`.
- **FR-002** : `GET` exige `mission:read`, les écritures `mission:write` ; les artefacts réutilisent les portées `mission:*` (production d'une mission), **aucun vocabulaire inventé**.
- **FR-003** : le tenant provient **exclusivement** de la session ; `mustParse` ne retient que le contrat, donc un `tenantId` client **n'existe pas** en aval.
- **FR-004** : le `projectId` reçu est un identifiant de `kernel_projects`, **vérifié dans le tenant** avant écriture ; étranger ou inexistant → `404`. En lecture, le filtre tenant s'applique toujours : un identifiant tiers rend une liste vide.
- **FR-005** : le lien d'espace est écrit dans `kernel_project_id` ; la colonne legacy `project_id` n'est **jamais** écrite ni exposée (invariant de gel).
- **FR-006** : toutes les lectures filtrent sur `tenant_id` ; index `(tenant_id, created_at)` sur les deux tables.
- **FR-007** : pagination bornée (`1..100`, défaut `50`) ; filtre non-UUID refusé avant tout accès au dépôt.
- **FR-008** : les écritures sont protégées par la garde d'origine, **avant** toute résolution d'identité.
- **FR-009** : un artefact ne peut être lié qu'à une mission **du tenant** ; un identifiant déjà pris dans le tenant → `409`.
- **FR-010** : le checksum est calculé **côté serveur** sur le contenu stocké ; le contenu est conservé **intégralement** (aucune troncature).
- **FR-011** : les gros artefacts sont miroités en stockage objet **best-effort**, et purgés **après** la suppression en base — ces effets ne changent jamais l'issue de l'écriture.
- **FR-012** : la sortie est une **projection explicite** : jamais `tenant_id`, jamais `created_by`.
- **FR-013** : toute réponse porte l'enveloppe gouvernée (`ok`, `data`/`error.code`, `correlationId`).
- **FR-014** : migration **additive et idempotente** ; aucun DDL destructif ; `NOT NULL` promu **seulement** s'il ne reste aucune ligne orpheline.
- **FR-015** : le client navigateur ne manipule **aucun** bearer (cookie HttpOnly) ; un refus **lève** un code typé, il ne rend jamais `null` ; une ligne malformée fait échouer **tout** le lot.
- **FR-016** : l'espace de travail est **éditable à l'écran** : lister, créer, renommer, archiver, supprimer — chaque action passant par la route gouvernée.
- **FR-017** : le renommage valide le nom **avant** l'appel (non vide, ≤ `PROJECT_NAME_MAX`, doublon détecté en ignorant accents et casse) ; le **slug reste immuable**.
- **FR-018** : la suppression exige une **confirmation en deux temps** ; l'archivage est **réversible** ; aucune action destructive silencieuse.
- **FR-019** : l'hydratation dégradée est **journalisée** et l'état local conservé ; l'échec n'est jamais présenté comme une base vide.
- **FR-020** : **aucune régression** de `runGovernedOrchestrated`, `state-machine.ts` ni du journal LOT 16 ; aucun commit, aucun push.

**Hors périmètre (déclaré)**

- Synchronisation temps réel du miroir objet avec la base (le miroir reste best-effort).
- Cascade applicative de suppression espace → missions/artefacts (les FK `ON DELETE CASCADE` de `kernel_project_id`/`tenant_id` font le nécessaire).
- Réparation du journal Drizzle pour `0009`/`0010`/`0012` (antérieur, laissé en l'état).
- Preuve **navigateur** du parcours « Espaces » (voir § Limites).

## Entités

**Mission (dans le tenant)** — `id` (uuid), `tenant_id` (FK `kernel_tenants`, `ON DELETE CASCADE`, `NOT NULL`), `kernel_project_id` (FK `kernel_projects`, `ON DELETE CASCADE`, nullable), `project_id` (legacy, **gelé**, jamais écrit), `title`, `goal`, `plan`, `status`, `current_agent`, `started_at`, `completed_at`, `created_at`. Index `(tenant_id, created_at)` et `(tenant_id, kernel_project_id)`.

**Artefact (dans le tenant)** — `id` (uuid), `tenant_id` (FK `kernel_tenants`, `ON DELETE CASCADE`, `NOT NULL`), `kernel_project_id` (FK `kernel_projects`, `ON DELETE CASCADE`, nullable), `mission_id` (FK `missions`, `ON DELETE SET NULL`), `project_id` (legacy, **gelé**), `title`, `type`, `file_path`, `content`, `version`, `metadata`, `created_at`. Index `(tenant_id, created_at)` et `(tenant_id, mission_id)`.

**Vue exposée au client** — mission : `id, projectId, title, goal, plan, status, currentAgent, startedAt, completedAt, createdAt`. Artefact : `id, projectId, missionId, title, type, filePath, content, version, metadata, createdAt`. Rien d'autre.

## Architecture (repliée)

1. **Dépôts tenant-first** `src/lib/persistence/{mission-repository,artifact-repository}.ts` : le tenant est le **premier paramètre** de chaque fonction (`listMissions(tenantId, …)`, `createMission(tenantId, …)`, `saveArtifact(tenantId, …)`, `deleteArtifact(tenantId, id)`), si bien qu'une requête oubliée sans filtre **ne compile pas**. `projectId` en sortie **est** `kernelProjectId` ; les gardes `projectInTenant`/`missionInTenant`/`artifactInTenant` n'existent que pour refuser un lien étranger.
2. **Routes gouvernées** `/api/missions` et `/api/artifacts` : `baseContext` → `runGuarded`, `assertTrustedOrigin` sur les écritures, `resolveAuth(sessionBearer(req), defaultStore())`, `requireScope`, `mustParse`, `PaginationSchema`. Miroir objet et purge conservés, déplacés **après** les gardes.
3. **Client navigateur** `src/lib/persistenceClient.ts` : mêmes primitives que `projectsClient` (same-origin, cookie HttpOnly, décodage strict, erreurs typées `PersistenceClientError`). `src/lib/api.ts` ne garde que stockage/paramètres et **réexporte** types et mappers.
4. **Magasin** `src/store/useKelyos.ts` : hydratation par le client gouverné, dégradation journalisée ; persistance de mission et d'artefact sans test de nullité trompeur.
5. **Édition d'espace** : `PATCH /api/projects` (`name`/`description`/`status`, slug immuable) + `updateWorkspaceProject` + `projectStatusLabel`/`formatProjectDate`/`buildProjectsView`/`validateProjectName` (purs, testables sans navigateur) + `Workspaces.tsx` (application « Espaces »).

## Success Criteria

- **SC-001** : les cinq verbes sans session → `401`, **0** donnée servie.
- **SC-002** : **0** fuite inter-tenant sur la lecture, la création, le rattachement et la suppression (prouvé A↔B↔C).
- **SC-003** : **0** `tenantId` client honoré ; **0** écriture dans les colonnes legacy `project_id` (mesuré en base).
- **SC-004** : contenu d'artefact **intégral** et checksum **conforme** (`sha256(content)` recalculé).
- **SC-005** : `tsc --noEmit` EXIT 0 ; suite complète **0 échec** (1125 passés / 22 ignorés, 91 fichiers).
- **SC-006** : preuve live sur base réelle : **100 %** des assertions, **0** résidu de tenants de test.
- **SC-007** : l'espace de travail est **visible et éditable** à l'écran (lister, créer, renommer, archiver, supprimer), chaque action passant par la route gouvernée.

## Assumptions

- Les portées `mission:read`/`mission:write` sont déjà accordées en base aux principaux opérateurs (aucun élargissement nécessaire pour les artefacts).
- Le client navigateur est **same-origin** et dispose du cookie de session ; il n'existe pas de client tiers autorisé.
- La base mesurée est vierge de missions/artefacts : la promotion `NOT NULL` de `tenant_id` est donc déterministe ; sur une base portant d'anciennes lignes, la migration **n'échoue pas** et ces lignes restent invisibles (filtre tenant) sans réécriture du passé.

## Limites honnêtes

- Le chemin **authentifié** est prouvé **en process** contre la base réelle avec de vrais cookies de session (aucune session navigateur ne m'a été fournie). La preuve **navigateur** du parcours « Espaces » reste **NON_PROVEN** : c'est une preuve d'**écran** manquante, pas une preuve de code manquante.
- En revanche, le **refus** est prouvé **sur le fil** (serveur de dev réel, sans cookie) : `GET`/`POST` missions, `GET`/`POST`/`DELETE` artefacts et `GET` projets → **401** `unauthorized` ; `POST` cross-site → **403** `forbidden` **avant** résolution d'identité, chaque refus portant son `correlationId`.
- Le miroir objet au-delà de 64 Ko n'est exercé que si le stockage objet est configuré ; son échec est **assumé non critique** et journalisé.
