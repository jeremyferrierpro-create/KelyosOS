# Tasks — Production gouvernée : livrables, temps passé, avancement (vue additive d'Espaces — feature 019)

**Statut global** : en cours.
**Note** : comme pour 014/015/016/018, le plan et le modèle de données sont **repliés** dans
`spec.md` (§ Entités / § Architecture) — pas de `plan.md` ni `data-model.md` séparés.
**Admission** : `P054-production-gouvernee` inscrit dans `specs/REGISTRE.md` **avant** tout plan (règle FR-004).

## Phase 1 — Mesure avant écriture (2026-10-29)

- [x] **T001** Vérifier l'existence réelle du moteur `#16` : `/api/production/*` **n'existe pas** (20 groupes de routes, aucun `production`) ; `production-vertical.ts` **n'existe pas** ; `evidence: []` depuis la récitation G1. Le moteur est à **construire**, pas à rebrancher.
- [x] **T002** Mesurer les tables : **25** `pgTable(` dans `src/lib/db/schema.ts`, zéro occurrence `prd_*` — aucun domaine production.
- [x] **T003** Mesurer les dépendances : Projets `#23` **livrée** (P049, `kernel_projects`, 27/27 live) et Artefacts `#25` **PROVEN-LIVE** (P050, 34/34 live) — la production peut s'y adosser.
- [x] **T004** Mesurer l'anomalie structurelle : `kernel_projects` et `artifacts` **n'exposent pas** de contrainte `UNIQUE (tenant_id, id)` nommée — sans cible unique composite, la clé étrangère composite d'isolation (FR-009) est **impossible**. Décision : `CREATE UNIQUE INDEX IF NOT EXISTS` additif en migration 0019.
- [x] **T005** Constater que l'application cible « Espaces » (`src/components/apps/Workspaces.tsx`) **existe** et est `PROVEN-LIVE` → la production entre en **vue additive**, pas en mini-app (FR-011).

## Phase 2 — Admission et spec (FR-004)

- [x] **T006** Inscrire `P054-production-gouvernee` dans `specs/REGISTRE.md` (ligne d'index) **avant** tout plan ; `.specify/feature.json` orienté sur `specs/019-production-gouvernee`.
- [x] **T007** Écrire `specs/019-production-gouvernee/spec.md` : terrain mesuré, US1→US6, FR-001→FR-017, entités, architecture cinq étages, critères de succès, hors périmètre.
- [x] **T008** Écrire `checklists/requirements.md` — items de qualité résolus par la mesure et le mandat (aucun `NEEDS CLARIFICATION`).

## Phase 3 — Migration additive (0019, écrite à la main)

- [x] **T009** `drizzle/0019_production_governed.sql` : `prd_deliverables`, `prd_time_entries`, `prd_deliverable_events` — `IF NOT EXISTS` partout, `--> statement-breakpoint`, **aucun objet existant modifié ni supprimé** (FR-014).
- [x] **T010** Index uniques composites additifs sur `kernel_projects (tenant_id, id)` et `artifacts (tenant_id, id)` pour rendre les clés étrangères composites possibles (cible de T004).
- [x] **T011** Clés étrangères **composites** `(tenant_id, project_id)` → `kernel_projects`, `(tenant_id, deliverable_id)` → `prd_deliverables`, `(tenant_id, artifact_id)` → `artifacts` ; `ON DELETE CASCADE` projet→livrables/temps, `SET NULL` artefact→livrable (FR-006, FR-009, edge case cascade).
- [x] **T012** `CHECK` : état (`todo|doing|done|blocked`), `minutes_int` entier strictement positif borné, `due_on`/`logged_on` ISO, cohérence `deliverable_id` ∈ même projet que l'entrée.
- [x] **T013** Élargir les portées **une fois, idempotemment** : `production:read`/`production:write` aux principaux portant déjà `project:write`.
- [x] **T014** `scripts/apply-0019.mjs` : hachage, application instruction par instruction, **vérification réelle** contre Neon. `drizzle/meta/_journal.json` **non touché**.
- [x] **T015** Appliquer sur Neon réel et consigner les comptes mesurés (objets créés, portées étendues, vérifications).

## Phase 4 — Schéma et portées côté code

- [x] **T016** `SCOPE.productionRead`/`productionWrite` dans `src/lib/kernel/types.ts`.
- [x] **T017** Les trois tables dans `src/lib/db/schema.ts` + miroir `uniqueIndex` sur `kernel_projects` et `artifacts` ; FK composites nommées ; `check(name, sql)`.

## Phase 5 — Modules PURs (sans I/O)

- [x] **T018** `src/lib/production/states.ts` : cycle `todo|doing|done|blocked`, matrice de transitions **duo code + `CHECK`**, motifs français, statuts terminal vs reprise.
- [x] **T019** `src/lib/production/progress.ts` : avancement **dérivé** des états (0 livrable → `0 %`, jamais `NaN`), compte par état, projection entière.
- [x] **T020** `src/lib/production/time.ts` : minutes **entières**, cumul en somme entière, agrégat par livrable/projet.
- [x] **T021** `src/lib/production/production-input.ts` : contrats Zod **bornés**, sans `tenantId`, sans `progress`, sans `cumulativeMinutes`.
- [x] **T022** Tests unitaires purs : matrice comparée à la liste `CHECK`, 0 livrable → 0 %, 1/4 → 25 %, reprise qui **redescend**, minutes refusées (`0`, `-1`, `1.5`, `> 1440`), **4 tests de non-régression d'arithmétique entière**.

## Phase 6 — Dépôt tenant-first

- [x] **T023** `src/lib/production/repository.ts` : tenant **premier paramètre** partout ; transition jugée sur la valeur **réellement en base** ; historique d'état écrit avec l'agrégat en une instruction (zéro transaction inter-appels) ; `pgErrorCode` remontant `23503`→404, `23505`→409 ; lecture agrégée en SQL pour la matière, arithmétique **rendue aux fonctions pures**.
- [x] **T024** `repository.test.ts` : chemins d'erreur emballés par Drizzle, `executeRows` fidèle à `{rows}` neon-http, cross-tenant → `not_found`, garde d'état qui n'écrit rien.

## Phase 7 — Routes gouvernées

- [x] **T025** `/api/production/projects/[id]/deliverables` (GET/POST/PATCH/DELETE), `…/time-entries` (GET/POST/DELETE), `…/summary` (GET **seul**) — enveloppe `runGuarded`, `assertTrustedOrigin` **avant** `resolveAuth` sur écriture, portée, `mustParse`, pagination bornée + `truncated` **dit**.
- [x] **T026** Tests de contrat par route (401/403/400/404/409/200 + message serveur rendu **tel quel**), calqués sur `src/app/api/erp/documents/route.test.ts`.
- [x] **T027** Garde de parité de pagination : le client ne peut **pas** demander au-delà de `PAGINATION_MAX_LIMIT` (patron du défaut CRM corrigé en 018, FR-013).

## Phase 8 — Client pur et vue additive

- [x] **T028** `src/lib/productionClient.ts` (pur, refus typé, **mêmes fonctions pures** que le serveur pour l'avancement et le cumul) + `productionClient.test.ts`.
- [x] **T029** Section **additive** « Production » dans `src/components/apps/Workspaces.tsx` : **aucune** `AppId` nouvelle, **aucun** nouveau `case` de registry, messages serveur affichés tels quels, avancement et cumul calculés par la fonction pure partagée.

## Phase 9 — Porte, preuve live, catalogue et registre

- [x] **T030** `scripts/verify-production-live.ts` : tenants éphémères sur **Neon réel**, vraies sessions, assertions étiquetées T-A→T-K, cross-tenant, transitions refusées, temps entier, nettoyage et **résidu zéro vérifié**.
- [x] **T031** Corriger ce que la preuve live révèle ; **verrouiller par test**.
- [x] **T032** Porte : `tsc --noEmit` EXIT 0 + suite ciblée production. — **mesuré** : `tsc` EXIT 0 ; **158** tests production verts sur **7** fichiers ; eslint **0 erreur** sur les fichiers livrés (2 avertissements `_url`/`_init` déjà communs à tous les tests de clients du dépôt).
- [x] **T033** Catalogue `#16 production-engine` : `PLANNED`/`NOT_PROVEN`/`evidence: []` → statut **mesuré** (`PROVEN`/`PROVEN-LIVE`) avec preuves réelles ; retirer `#16` de la liste épinglée `withoutExactProof` de `evidence.test.ts` pour que l'invariant G1 reste vert. — **fait** : 7 entrées d'`evidence` (6 exacts + 1 table), portées réelles `production:read`/`production:write` à la place de `mission:*` mensonger, contrat `errorContract` et schémas d'entrée/sortie **recalés sur le code livré** ; `#16` sorti de la liste épinglée (dénominateurs mesurés : 135 preuves, 119 exactes, 4 tables, 0 imprécise, 0 absente, **0 violation**).
- [x] **T034** Suite **complète** : `tsc` EXIT 0 + Vitest 0 échec, chiffres réels consignés. — **1543 passed / 22 skipped / 0 failed** sur **118** fichiers (114 verts, 4 ignorés).
- [x] **T035** `specs/REGISTRE.md` § P054 (détail mesuré) + `docs/kelyos-transformation/` (matrice, registre mesuré, suivi de couverture, plan global) **recalculés** depuis la sortie réelle de l'audit.
- [x] **T036** Supprimer tout artefact temporaire. **Aucun commit/push** sans demande explicite. — supprimés : `scripts/tmp-measure-artifacts.mjs` (sonde de mesure dont le résultat est désormais re-mesuré en T-G) et la sortie temporaire de preuve `verify-production-live.out.txt`. Les traces antérieures à cette unité (`cat.log`, `mem*.log`, `tsc.log`, `vitest-*.log`, `.subagent-*.png`) **ne sont pas touchées** : elles ne sortent pas de 019 et leur sort regarde le propriétaire. **Aucun commit, aucun push.**
