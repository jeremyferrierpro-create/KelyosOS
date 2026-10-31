# Tasks — socle Projet/Workspace gouverné (feature 014)

**Statut global** : T001 → T021 **exécutées**. Portes vertes, preuve live 100 % OK.
**Note** : contrairement aux features 006–013, le plan et le modèle de données sont **repliés**
dans `spec.md` (§ Entités / § Architecture) — cette feature ne livre pas de `plan.md` ni de
`data-model.md` séparés, pour ne pas dupliquer un design déjà exécuté et mesuré.

## Phase 1 — Mesure avant écriture (la demande explicite)

- [x] **T001** Mesurer le journal Drizzle réel : `drizzle/meta/_journal.json` ne contient **que 5** entrées (0000→0004) alors que `drizzle/` contient des fichiers jusqu'à 0014.
- [x] **T002** Hacher chaque `drizzle/*.sql` (SHA-256) et le comparer à `drizzle.__drizzle_migrations` : **8 enregistrements, 0 orphelin**.
- [x] **T003** Constater l'incohérence **antérieure** : `0009_executor_id`, `0010_mission_steps_journal`, `0012_real_auth_us1` sont en base **sans** enregistrement de journal → **laissés en l'état** (aucune réécriture du passé).
- [x] **T004** Mesurer la table legacy `projects` : colonnes (`id, name, slug, description, client_name, status, metadata, created_at, updated_at`), `slug` unique **global**, **0 ligne**, aucune colonne tenant.
- [x] **T005** Constater que `/api/projects` (GET/POST/DELETE) ne fait **aucune** résolution de session, **aucune** portée, **aucun** filtrage tenant.

## Phase 2 — Migration additive (0015, écrite à la main)

- [x] **T006** Écrire `drizzle/0015_kernel_projects.sql` : `CREATE TABLE IF NOT EXISTS kernel_projects`, FK `kernel_tenants` (cascade) et `kernel_principals` (set null), `UNIQUE (tenant_id, slug)`, deux `CREATE INDEX IF NOT EXISTS`, deux grants `array_append` rejouables de `project:read`/`project:write`.
- [x] **T007** Écrire `scripts/apply-0015.mjs` sur la discipline de `apply-0004.mjs` : refus de rejouer un hachage déjà enregistré, application instruction par instruction, enregistrement dans le journal, **vérification réelle** (table, colonnes, index, portées).
- [x] **T008** Appliquer : 5 instructions OK, table **EXISTS**, 9 colonnes, index `idx_kernel_projects_tenant`, `idx_kernel_projects_tenant_created`, `kernel_projects_tenant_slug_unique` ; journal **9** ; portées de l'opérateur : `identity:read, mission:read, mission:write, tool:execute, runtime:read, project:read, project:write`.
- [x] **T009** Déclarer `kernelProjects` dans `src/lib/db/schema.ts` (types `KernelProject`/`NewKernelProject`) et `SCOPE.projectRead`/`projectWrite` dans `src/lib/kernel/types.ts`.

## Phase 3 — Contrats purs et dépôt

- [x] **T010** `src/lib/projects/project-input.ts` : `ProjectCreateInputSchema` (`{name, description?, status?}` — **ni slug ni tenant**), `deriveProjectSlug` (NFD, borné 100, repli `projet`), `slugWithSuffix` borné.
- [x] **T011** `src/lib/projects/repository.ts` (**SERVER-ONLY**) : tenant en **premier paramètre** de `listProjects`/`ensureProject`/`deleteProject` ; projection `ProjectRow` sans `tenant_id`/`created_by` ; idempotence sur le nom ; suffixes `-2`…`-20` puis refus ; `deleteProject` renvoie `false` pour « autre tenant » **et** « inexistant ».

## Phase 4 — Route et client

- [x] **T012** Réécrire `src/app/api/projects/route.ts` : `baseContext`→`runGuarded`, `assertTrustedOrigin` sur les écritures **avant** résolution, `resolveAuth(sessionBearer(req), defaultStore())`, `requireScope`, `mustParse`, `PaginationSchema`, validation UUID sur `DELETE`.
- [x] **T013** `src/lib/projectsClient.ts` : same-origin + cookie HttpOnly, **aucun** bearer, décodage **strict** de l'enveloppe (une ligne illisible fait échouer l'ensemble), refus **levés** (`unauthorized`/`forbidden`/`invalid_response`/`network`).
- [x] **T014** `src/store/useKelyos.ts` : `ensureDefaultProject` consomme le client gouverné ; le `slug` n'est plus envoyé ; cache **clé par tenant** de session ; dégradation **journalisée**, jamais un identifiant fabriqué.
- [x] **T015** `src/lib/api.ts` : **supprimer** `fetchProjects`/`createProject`/`deleteProject` (morts et désormais faux — les garder eût été un piège), avec un renvoi explicite vers `projectsClient`.

## Phase 5 — Diagnostic de démarrage (deux fausses alertes)

- [x] **T016** `EXPECTED_TABLES` recalé sur les **19** tables réellement présentes : `kernel_mission_steps` → `kernel_orchestrated_mission_steps`, ajout `rag_chunks`, `kernel_mission_approvals`, `kernel_projects`.
- [x] **T017** Journal qualifié : `SELECT count(*) FROM drizzle.__drizzle_migrations` (d'où « Journal non trouvé » alors que 9 migrations étaient enregistrées).

## Phase 6 — Preuves

- [x] **T018** `src/lib/projects/project-input.test.ts` (**12**) — slug déterministe/borné/repli, suffixes, schéma, `tenantId`/`slug` **absents** de la forme analysée.
- [x] **T019** `src/app/api/projects/route.test.ts` (**14**) — 401 sans session, 403 cross-site **avant** résolution, 403 sans portée, tenant **du serveur** (un `tenantId` client est ignoré), slug non honoré, `limit` hors bornes, 400 sur corps non-JSON, 404 indistinct, surface sans `PUT`/`PATCH`.
- [x] **T020** `src/lib/projectsClient.test.ts` (**14**) — décodage strict, aucune troncature silencieuse, mapping 401/403/réseau/corps non-JSON, `DELETE` vrai seulement sur l'identifiant rendu, aucun en-tête d'autorisation.
- [x] **T021** `scripts/verify-projects-live.ts` — **27 assertions, 100 % OK** sur Neon réel : T-A (401 sur les trois verbes), T-B (espace neuf vide, projection sans tenant), T-C (slug dérivé, slug client ignoré), T-D (tenant client sans effet), T-E (idempotence), T-F (A voit 1, B voit 0), T-G (404 indistinct + survie du projet), T-H (403 sans portée), T-I (suppression nominale), NET (0 résidu).

## Portes

| porte | résultat |
|-------|----------|
| `tsc --noEmit` | **EXIT 0** |
| `vitest run` (complet) | **1062 passed / 22 skipped / 0 failed** (91 fichiers) |
| Preuve live Neon | **27 / 27** assertions, résidu **0** |
| Vif `127.0.0.1:3000` (sans cookie) | `GET`/`POST`/`DELETE` → **401** `unauthorized` + `correlationId` |
| Bandeau de démarrage | Schéma **19/19**, Migrations **9**, statut `ok` |
| `drizzle/meta/_journal.json` | **inchangé** (aucun `drizzle-kit generate`) |

## Écarts et limites déclarés

- **T022 (non fait, déclaré)** : aucune interface de gestion des projets dans l'OS. Le workspace est consommé par les missions, pas encore éditable à l'écran.
- **T023 (non fait, déclaré)** : `/api/missions` et `/api/artifacts` restent **legacy non gouvernés** ; `api.createMission` écrit toujours sans session. C'est la **prochaine** faille de la même famille.
- **T024 (non fait, déclaré)** : la preuve **navigateur** du parcours projet est **NON_PROVEN** — le navigateur de preuve n'avait aucune session (`reason:"no_cookie"`, démo désactivée) et aucun identifiant ne lui a été fourni par choix de ne pas en demander. Le code n'est pas en cause : la preuve authentifiée existe en process, avec de vrais cookies et la base réelle.
- **T025 (non fait, volontairement)** : réparation du journal pour `0009`/`0010`/`0012`. Rejouer ou réécrire un passé non mesuré d'origine serait plus risqué que l'incohérence elle-même ; elle est désormais **documentée**.
- Aucune relance automatique, aucun commit, aucun push.
