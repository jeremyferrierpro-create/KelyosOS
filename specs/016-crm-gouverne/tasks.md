# Tasks — CRM gouverné (contacts, affaires, pipeline) + mini-application (feature 016)

**Statut global** : T001 → T038 **exécutées**. Portes vertes, preuve live 67/67.
**Note** : comme pour les features 014 et 015, le plan et le modèle de données sont **repliés**
dans `spec.md` (§ Architecture / § Entités) — pas de `plan.md` ni `data-model.md` séparés, pour ne
pas dupliquer un design déjà exécuté et mesuré.

## Phase 1 — Mesure avant écriture

- [x] **T001** Vérifier l'existence réelle du moteur `#14` du catalogue : `src/lib/crm/crm-vertical.ts`, `/api/crm/{clients,leads,pipeline}`, client `legacy /api/clients/*` — **aucun n'existe**. Le moteur est **fantôme**.
- [x] **T002** Mesurer les tables réelles : **19**, aucune de nature CRM ; aucun `crm_*`.
- [x] **T003** Mesurer le noyau : `kernel_tenants=1`, `kernel_principals=1`, portées `identity:read, mission:read, mission:write, tool:execute, runtime:read, project:read, project:write` — aucune portée CRM.
- [x] **T004** Mesurer les comptes : `kernel_projects=0`, `missions=0`, `artifacts=0`, journal Drizzle **10**.
- [x] **T005** Refuser la sonde destructive : le pilote Neon HTTP n'a **pas** de transaction inter-appels (`BEGIN`/`ROLLBACK` séparés sont sans effet) → mesure refaite en **lecture seule**, sonde supprimée après usage.
- [x] **T006** Trancher la **numérotation** : la chaîne dit « 015 », mais `specs/015` est déjà la persistance gouvernée (P050) → CRM = feature **016**, registre **P051**, migration **0017**. Ordre de dépendance inchangé.

## Phase 2 — Admission au registre (FR-004)

- [x] **T007** Inscrire `P051-crm-gouverne` dans `specs/REGISTRE.md` **avant** tout plan : ligne d'index + section détaillée (Alias, Type, Statut, Terrain vérifié, Décisions verrouillées, Notes), statut **En cours**.
- [x] **T008** Y consigner la **preuve fantôme** du catalogue et les mesures de T002–T004, pour que l'état « En cours » soit justifié par des faits et non par une intention.

## Phase 3 — Migration additive (0017, écrite à la main)

- [x] **T009** Écrire `drizzle/0017_crm_governed.sql` : `crm_contacts` et `crm_deals`, **aucune** colonne retirée, `CREATE TABLE IF NOT EXISTS`.
- [x] **T010** Poser `UNIQUE (tenant_id, id)` **nommée** sur `crm_contacts` — prérequis structurel de la clé composite fille.
- [x] **T011** Poser la clé étrangère **composite** `crm_deals (tenant_id, contact_id) → crm_contacts (tenant_id, id)` `ON DELETE CASCADE` : le lien cross-tenant devient **inreprésentable**.
- [x] **T012** Poser l'index partiel `UNIQUE (tenant_id, lower(email)) WHERE email IS NOT NULL` : unicité par tenant, insensible à la casse, sans pénaliser les contacts sans e-mail.
- [x] **T013** Poser les `CHECK` de stage, de montant (≥ 0) et de devise (`^[A-Z]{3}$`), plus les index d'exploitation (4 par table).
- [x] **T014** Élargir les portées **une fois, idempotemment** : `crm:read`/`crm:write` ajoutées aux principaux portant déjà `project:write`.
- [x] **T015** Écrire `scripts/apply-0017.mjs` sur la discipline des précédents : refus de rejouer un hachage enregistré, application instruction par instruction, enregistrement au journal, **vérification réelle** (colonnes, FK, CHECK, index, comptes, portées, journal).
- [x] **T016** Appliquer : **12** instructions OK, FK composite **vérifiée en base**, index partiel **vérifié**, `CHECK` **vérifiés**, portées élargies, journal **10 → 11**.

## Phase 4 — Schéma et contrats

- [x] **T017** Déclarer `crmContacts`/`crmDeals` dans `src/lib/db/schema.ts` (dont `unique`, `uniqueIndex … .where(...)`, `foreignKey(...).onDelete(...)`, `date({ mode: "string" })`).
- [x] **T018** Ajouter `SCOPE.crmRead`/`SCOPE.crmWrite` dans `src/lib/kernel/types.ts`, commentés : domaine métier, portées propres.
- [x] **T019** Écrire les modules **purs** : `src/lib/crm/pipeline.ts` (`canTransition`, `allowedStagesFrom`, `formatAmountCents`, `parseAmountToCents`, `isIsoDate`, `buildPipelineView`, probabilités) et `src/lib/crm/crm-input.ts` (contrats Zod, normalisateurs, devises bornées, `MAX_AMOUNT_CENTS`).
- [x] **T020** Refuser le flottant et le mélange de devises **dans les modules purs**, pas dans l'affichage : ce sont des règles, pas des préférences d'écran.

## Phase 5 — Dépôt tenant-first

- [x] **T021** Mutualiser `projectInTenant` dans `src/lib/projects/repository.ts` (une seule définition), en le réexportant depuis `mission-repository.ts` pour ne pas casser les mocks existants.
- [x] **T022** Écrire `src/lib/crm/repository.ts` : tenant **premier paramètre** partout ; projection jointe (`contactName` toujours présent) ; `deleteContact` rend `has_deals` + compte ; `updateDeal` lit l'étape **en base** et applique `canTransition`.

## Phase 6 — Routes gouvernées

- [x] **T023** `/api/crm/contacts` : GET/POST/PATCH/DELETE, `crm:read`/`crm:write`, garde d'origine sur les écritures, `409 has_deals` avec compte, `404` indistinct.
- [x] **T024** `/api/crm/deals` : mêmes gardes ; `illegal_transition` → **`409`** avec motif (et non `400` : la requête est bien formée, c'est l'État qui s'oppose).
- [x] **T025** `/api/crm/pipeline` : **GET seul**. Aucun verbe d'écriture — une agrégation qu'on pourrait écrire serait un doublon d'état à réconcilier.

## Phase 7 — Client et mini-application

- [x] **T026** `src/lib/crmClient.ts` : décodage **strict**, `CrmClientError` typé, `getCrmPipeline()` qui **recalcule** la vue avec `buildPipelineView` (un total serveur faux n'est jamais affiché).
- [x] **T027** `src/components/apps/Crm.tsx` : onglets Contacts/Pipeline, création, édition en ligne, changement d'état, deux formulaires de suppression en deux temps, sélecteur d'étape limité aux transitions **légales**, montants via `parseAmountToCents`, `role="alert"`/`aria-live`/`sr-only` ; enregistrement dans `apps.ts` + `registry.tsx`.
- [x] **T028** Tests : `pipeline.test.ts` (21), `crm-input.test.ts` (15), `contacts/route.test.ts` (17), `deals/route.test.ts` (14), `crmClient.test.ts` (11), puis `repository.test.ts` (6) **après** le défaut découvert en live — **84** au total.

## Phase 8 — Portes et preuve

- [x] **T029** `tsc --noEmit` → **EXIT 0** (répété après chaque étape, dont après la correction du défaut).
- [x] **T030** Suite complète (**porte intermédiaire**) → **1203 passés / 22 ignorés / 0 échec** (96 fichiers), soit le socle de **1125** + **78** tests CRM d'alors. Aucune régression hors CRM.
- [x] **T031** Écrire `scripts/verify-crm-live.ts` : quatre tenants éphémères (A, B, portée lecture seule, aucune portée CRM), vraies sessions par cookie, handlers importés.
- [x] **T032** Première exécution live → **5 assertions en échec**, dont un **défaut réel** : doublon d'e-mail rendu `500`. Les deux autres écarts étaient des attentes **fausses de ma part** (pondéré du pipeline, compte de contacts après refus cross-site) — corrigées, pas maquillées.
- [x] **T033** Corriger le dépôt : `pgErrorCode` descend la chaîne `cause` (Drizzle emballe le `NeonDbError`). `23503` non confondu avec `23505` ; une erreur sans code **remonte telle quelle**.
- [x] **T034** Verrouiller la correction par `src/lib/crm/repository.test.ts` (6 tests) reproduisant la forme **emballée** observée en base.
- [x] **T035** Relancer la preuve live → **67 assertions, 100 % OK**, exécutée **deux fois** avec nettoyage complet et **0 résidu** à chaque passage.
- [x] **T036** Écrire `specs/016-crm-gouverne/{spec.md,tasks.md,checklists/requirements.md}`, passer `P051` à **PROVEN-LIVE** avec les chiffres mesurés, et **corriger le catalogue `#14`** (le statut fantôme ne survit pas à la livraison).
- [x] **T037** Supprimer `scripts/tmp-probe-016.mjs` (sonde de mesure) et tout artefact temporaire.
- [x] **T038** **Porte finale** après le verrou du défaut et la correction du catalogue : `tsc --noEmit` **EXIT 0** ; suite complète **1209 passés / 22 ignorés / 0 échec** (101 fichiers) ; catalogue **73** tests verts. Chiffres reportés à l'identique dans `spec.md` (SC-009), la checklist et le registre.
