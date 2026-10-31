# Tasks — persistance Missions/Artefacts gouvernée + espace éditable (feature 015)

**Statut global** : T001 → T024 **exécutées**. Portes vertes, preuve live 100 % OK.
**Note** : comme pour la feature 014, le plan et le modèle de données sont **repliés** dans
`spec.md` (§ Architecture / § Entités) — pas de `plan.md` ni `data-model.md` séparés, pour ne pas
dupliquer un design déjà exécuté et mesuré.

## Phase 1 — Mesure avant écriture

- [x] **T001** Lire les deux routes legacy (`/api/missions`, `/api/artifacts`) : **aucune** résolution de session, **aucune** portée, **aucun** filtre tenant.
- [x] **T002** Mesurer les clés étrangères réelles : `missions.project_id → projects(id)` CASCADE ; `artifacts.project_id → projects(id)` CASCADE ; `artifacts.mission_id → missions(id)` SET NULL.
- [x] **T003** Mesurer les colonnes des deux tables et **tous** les comptes : `projects=0`, `missions=0`, `artifacts=0`, `kernel_projects=0`, `kernel_tenants=1`, `kernel_principals=1`, `kernel_credentials=1`.
- [x] **T004** Établir la liste **exhaustive** des écrivains de ces deux tables : exactement deux fichiers de route. Aucune autre écriture (ni script, ni job).
- [x] **T005** Constater la **régression de la feature 014** : `ensureDefaultProject()` rend un identifiant de `kernel_projects`, refusé par la FK legacy de `missions.project_id` → la persistance des missions était **cassée**.
- [x] **T006** Rejeter la sonde destructive : le pilote Neon HTTP n'a **pas** de transaction inter-appels (`BEGIN`/`ROLLBACK` séparés sont sans effet) → mesure refaite en **lecture seule**.

## Phase 2 — Migration additive (0016, écrite à la main)

- [x] **T007** Écrire `drizzle/0016_govern_missions_artifacts.sql` : `tenant_id` + `kernel_project_id` sur les deux tables, quatre `CREATE INDEX IF NOT EXISTS`, deux blocs `DO` promouvant `tenant_id` en `NOT NULL` **seulement** s'il ne reste aucune ligne orpheline. **Aucune** colonne retirée, aucune contrainte réécrite.
- [x] **T008** Écrire `scripts/apply-0016.mjs` sur la discipline de `apply-0015.mjs` : refus de rejouer un hachage déjà enregistré, application instruction par instruction, enregistrement au journal, **vérification réelle** (colonnes, nullabilité, FK, index).
- [x] **T009** Appliquer : **10** instructions OK, `tenant_id` en `NOT NULL` sur les deux tables, quatre FK nommées créées, quatre index présents, journal **10**.
- [x] **T010** Déclarer `tenantId`/`kernelProjectId` et les quatre index dans `src/lib/db/schema.ts`.

## Phase 3 — Dépôts tenant-first

- [x] **T011** `src/lib/persistence/mission-repository.ts` : tenant en **premier paramètre** ; projection explicite où `projectId` **est** `kernelProjectId` ; `projectInTenant` ; `startedAt` renseigné **seulement** si la mission ne naît pas « en attente » (avant : toujours).
- [x] **T012** `src/lib/persistence/artifact-repository.ts` : tenant en premier paramètre ; checksum SHA-256 calculé **côté serveur** ; `missionInTenant`/`artifactInTenant` ; `deleteArtifact` rend la clé de stockage pour permettre la purge objet **après** la suppression.

## Phase 4 — Routes gouvernées

- [x] **T013** Réécrire `/api/missions` : `baseContext`→`runGuarded`, `assertTrustedOrigin` sur `POST`, `resolveAuth`/`requireScope`, `mustParse(MissionCreateSchema)`, `PaginationSchema`, validation UUID du filtre, `404` si l'espace n'est pas dans le tenant.
- [x] **T014** Réécrire `/api/artifacts` : mêmes gardes ; `mission:read`/`mission:write` **réutilisées** (un artefact est la production d'une mission — aucun vocabulaire de portées inventé) ; `409` sur identifiant déjà pris ; miroir objet et purge conservés mais déplacés **après** les gardes.

## Phase 5 — Client et magasin

- [x] **T015** Créer `src/lib/persistenceClient.ts` : types de transport, décodeurs **stricts**, `PersistenceClientError` (`code`, `status`, `correlationId`), cinq opérations, mappers `fromRemoteMission`/`fromRemoteArtifact`/`toRemoteSubtask` **déplacés** ici.
- [x] **T016** Réduire `src/lib/api.ts` à ce qu'il sert encore (stockage, paramètres) en **réexportant** types et mappers — plus de client legacy concurrent.
- [x] **T017** Recâbler `src/store/useKelyos.ts` : hydratation par `listRemoteMissions`/`listRemoteArtifacts`, échec **journalisé** et état local conservé ; persistance sans test de nullité trompeur.

## Phase 6 — Espace de travail éditable

- [x] **T018** `ProjectUpdateInputSchema` (`name`/`description`/`status`, au moins un champ) + `updateProject(tenantId, id, patch)` ; **slug immuable** par décision (un renommage change l'étiquette, pas l'identité).
- [x] **T019** `PATCH /api/projects` : garde d'origine → `project:write` → UUID → `mustParse` → `404` si étranger/inexistant.
- [x] **T020** `src/lib/projects/projects-view.ts` (**pur**) : `projectStatusLabel`, `formatProjectDate` (mois français en dur, UTC, `—` si illisible), `buildProjectsView`, `validateProjectName` (doublon **accent/casse-insensible**, exclusion de l'espace en cours d'édition).
- [x] **T021** `src/components/apps/Workspaces.tsx` : lister/créer/renommer/archiver/supprimer, confirmation en **deux temps**, `role="alert"`, `aria-live`, libellés `sr-only`, boutons désactivés pendant l'action ; enregistrement dans `apps.ts` + `registry.tsx` (« Espaces »).

## Phase 7 — Preuves

- [x] **T022** Tests : `src/app/api/missions/route.test.ts` (**14**), `src/app/api/artifacts/route.test.ts` (**15**), `src/lib/persistenceClient.test.ts` (**15**), `src/lib/projects/projects-view.test.ts` (**11**), `src/app/api/projects/route.test.ts` (**22**, dont **8** nouveaux pour `PATCH` et la disparition du test « pas de PATCH ») → **63** nouveaux tests.
- [x] **T023** `scripts/verify-persistence-live.ts` — **34 assertions, 100 % OK** sur Neon réel : T-A (401 sur les cinq verbes), T-B (mission liée à un espace **réel** acceptée, `kernel_project_id` = espace, `tenantId` client absent de la sortie), T-C (sans espace → `projectId: null`), T-D (artefact lié, contenu de 5 742 caractères **intact**, `checksum === sha256(content)`), T-E (B ne voit rien de A ; rattachement à la mission ou à l'espace de A → `404`), T-F (403 sans `mission:*`), T-G (404 indistinct + survie de l'artefact de A), T-H (suppression nominale puis 0), T-I (**les colonnes legacy `project_id` sont restées NULLES**), NET (0 résidu, 3 tenants supprimés).
- [x] **T024** Suite complète : **1125 passed / 22 skipped / 0 failed** (91 fichiers) ; `tsc --noEmit` **EXIT 0**.
- [x] **T025** Vif HTTP sur `127.0.0.1:3000` (serveur de dev réel, **sans** cookie) : `GET /api/missions` → **401** `unauthorized` ; `GET /api/artifacts` → **401** ; `GET /api/projects` → **401** ; `POST /api/missions` → **401** ; `POST`/`DELETE /api/artifacts` → **401** ; `POST /api/missions` avec `sec-fetch-site: cross-site` → **403** `forbidden` (« Origine de requête non autorisée. ») **avant** résolution d'identité. Chaque refus porte son `correlationId`.

## Portes

| porte | résultat |
|-------|----------|
| `tsc --noEmit` | **EXIT 0** |
| `vitest run` (complet) | **1125 passed / 22 skipped / 0 failed** (91 fichiers, +63 vs feature 014) |
| Preuve live Neon | **34 / 34** assertions, résidu **0** (rejouée deux fois, 100 % OK) |
| Vif HTTP `127.0.0.1:3000` (sans cookie) | `GET`/`POST` missions, `GET`/`POST`/`DELETE` artefacts → **401** `unauthorized` ; `POST` cross-site → **403** `forbidden` avant résolution |
| Migration | **10** instructions appliquées, journal **10**, `tenant_id` `NOT NULL` sur les deux tables |
| `drizzle/meta/_journal.json` | **inchangé** (aucun `drizzle-kit generate`) |
| Non-régression | `runGovernedOrchestrated` / `state-machine.ts` / LOT 16 **intacts** |

## Écarts et limites déclarés

- **Preuve navigateur du parcours « Espaces » : NON_PROVEN.** Le chemin authentifié est prouvé **en process** avec de vrais cookies et la base réelle ; aucune session navigateur ne m'a été fournie et je n'en ai pas demandé. C'est une preuve d'**écran** manquante, pas une preuve de code manquante.
- **Miroir objet > 64 Ko** : exercé uniquement si le stockage objet est configuré ; échec **assumé non critique** et journalisé (la base reste source de vérité).
- **Sonde de mesure supprimée** : le script de mesure read-only a été retiré après usage (aucun outil de diagnostic jetable laissé dans le dépôt).
- **Journal Drizzle `0009`/`0010`/`0012`** : incohérence **antérieure**, toujours documentée, toujours **non réparée** — rejouer un passé non mesuré serait plus risqué que l'incohérence.
- Aucune relance automatique, aucun commit, aucun push.
