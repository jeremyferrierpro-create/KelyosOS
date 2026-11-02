# Tasks : Feature 008 — Approbation humaine et garde d'écriture par palier de risque (PHASE MOTEUR 09)

**Organisation** : Foundational (module pur + machine à états + migration/table) → US1 (garde sur `executeMission`, P1) → US2 (décision humaine + reprise, P2) → US3 (liaison empreinte + non-élargissement, P3) → portes unitaires → preuves d'intégration Neon → convergence.
Tests écrits **avec/avant** l'implémentation (principe V). Classification **dans le noyau mais sans LLM** (ADR-0001 : déterministe, pur) ; `runGovernedOrchestrated`/`state-machine.ts` **intacts** (non-régression). Migration **strictement additive**. **Aucun commit/push** (principe VII) ; `.env` jamais lu.

## Phase 1 — Foundational : module pur + machine à états + magasin

- [x] T001 [P] `src/lib/kernel/approval.ts` (**pur**, server-only) : `riskRequiresApproval(risk)` (high→true, low/medium→false) ; `gateForTool(tool)` → `{decision:"auto"|"require_approval", reason}` ; `canonicalizeArgs(args)` (tri clés, borné taille) ; `argsHash(tool, args)` = SHA-256 hex de `tool + "\0" + canonical(args)` (→ refus typé si non sérialisable/trop volumineux) ; `APPROVAL_TTL_MS` (défaut 15 min, `process.env.APPROVAL_TTL_MS` typé/borné). **Aucun I/O, aucun LLM, aucun élargissement de scope.**
      → **02/11/2026, vérifié** : approval.ts:52 riskRequiresApproval, :57 gateForTool, :94 canonicalizeArgs (tri recursif, borne 64 Ko), :162 argsHash SHA-256, :173-188 TTL 15 min borne ; seul import node:crypto :15
- [x] T002 [P] `src/lib/kernel/approval.test.ts` : paliers (high→require, low/medium→auto) ; `argsHash` **déterministe** (mêmes args → même hash ; args différents → hash différent ; ordre des clés neutre) ; refus sur args non canonnisables ; TTL borné. **Sans base ni réseau.**
      → **02/11/2026, vérifié** : npx vitest run src/lib/kernel/approval.test.ts -> 22 passed / 0 failed (rejoue 2 nov)
- [x] T003 `src/lib/kernel/mission.ts` (**additif**) : `MissionState` += `awaiting_approval` ; `ALLOWED.queued += "awaiting_approval"` ; `awaiting_approval → ["running","cancelled","failed"]` ; `MissionEvent.type` += `approval_required`/`approved`/`denied`. **Aucune transition existante modifiée ; terminaux immuables.**
      → **02/11/2026, vérifié** : mission.ts:25-32 awaiting_approval, :56-58 transitions, :106-115 evenements ; terminaux :38 inchanges
- [x] T004 `src/lib/kernel/state-machine.test.ts` / `mission` tests : **non-régression** des transitions existantes (`queued→running→terminal`) + validation des nouvelles transitions + `assertTransition` refuse `awaiting_approval→completed` direct, `completed→awaiting_approval`, etc.
      → **02/11/2026, vérifié** : operator.test.ts:112-156 rejoue (batch 5 fichiers -> 93 passed / 0 failed) ; refus awaiting_approval->completed et completed->awaiting_approval

## Phase 2 — Magasin des approbations : migration additive + port

- [x] T005 `drizzle/0014_mission_approvals.sql` (**SQL brut**, additif) : `CREATE TABLE kernel_mission_approvals (id uuid PK default, tenant_id uuid NOT NULL REFERENCES kernel_tenants ON DELETE CASCADE, mission_id uuid NOT NULL REFERENCES kernel_missions ON DELETE CASCADE, correlation_id varchar(64) NOT NULL, tool varchar(80) NOT NULL, args_hash varchar(64) NOT NULL, risk varchar(10) NOT NULL, status varchar(12) NOT NULL CHECK (status IN ('pending','approved','denied','expired')), requested_by uuid NOT NULL REFERENCES kernel_principals ON DELETE CASCADE, decided_by uuid REFERENCES kernel_principals ON DELETE SET NULL, requested_at timestamptz NOT NULL default now, decided_at timestamptz, expires_at timestamptz NOT NULL);` `--> statement-breakpoint` · `CREATE INDEX idx_approvals_tenant_mission (tenant_id, mission_id);` `--> statement-breakpoint` · `CREATE INDEX idx_approvals_mission_status (mission_id, status);` `--> statement-breakpoint` · `CREATE UNIQUE INDEX uq_approvals_pending_fingerprint (mission_id, tool, args_hash) WHERE status='pending';`. **Ne touche aucune table existante.**
      → **02/11/2026, vérifié** : drizzle/0014_mission_approvals.sql:7-26 (13 colonnes, 4 FK, CHECK), :28/:30 index, :32 UNIQUE partiel WHERE status='pending'
- [x] T006 `scripts/apply-migrations.mjs` : inscrire `0014_mission_approvals.sql` dans `MIGRATIONS` (statement-par-roundtrip, hash consigné). **Appliquer sur base de test** ; vérifier table + index unique partiel présents. (Exécution migration autorisée en base dev/test, non prod.)
      → **02/11/2026, vérifié** : apply-migrations.mjs:29 + introspection Neon en lecture seule : uq_approvals_pending_fingerprint WHERE status='pending' present, 13 colonnes ; node scripts/check-db.mjs -> table listee
- [x] T007 `src/lib/db/schema.ts` (**additif**) : table Drizzle `kernelMissionApprovals` (`kernel_mission_approvals`) alignée T005 (colonnes, FK, index ; l'index unique **partiel** `WHERE status='pending'` reste en SQL brut — Drizzle ne le génère pas).
      → **02/11/2026, vérifié** : src/lib/db/schema.ts:634-665 aligne T005 (unique partiel laisse en SQL brut, commentaire :631-633)
- [x] T008 `src/lib/kernel/approvalstore.ts` : port `ApprovalStore` + `ApprovalRecord`/`ApprovalStatus` ; `postgresApprovalStore()` (Neon, **`WHERE tenant_id` systématique**), `InMemoryApprovalStore` (déterministe, offline), `defaultApprovalStore()` (Neon si `isDatabaseConfigured()`, sinon `null`). Méthodes : `ensurePendingRequest`, `findValidApproved(now)`, `decide(CAS status='pending')`, `listForMission`.
      → **02/11/2026, vérifié** : approvalstore.ts:54-71 port, :108 postgresApprovalStore WHERE tenant_id sur les 5 methodes, :191-213 decide CAS + fail-closed expiree, :227 InMemory, :314 defaultApprovalStore null sans base
- [x] T009 [P] `src/lib/kernel/approvalstore.test.ts` (InMemory) : `ensurePendingRequest` **idempotent** par empreinte (2e appel même pending → même ligne) ; `findValidApproved` ≠ si `args_hash` diff / expiré / statut ≠ approved ; `decide` CAS (première décision fait foi, 2e → conflict) ; **isolation tenant** (`getForTenant`/`decide` sur autre tenant → null/not_found).
      → **02/11/2026, vérifié** : approvalstore.test.ts -> 11 passed (idempotence :40, findValidApproved :64/:71/:80, CAS 1re fait foi :89, expiree->conflict :100, isolation tenant :113/:119/:129)

## Phase 3 — US1 Garde d'écriture sur `executeMission` (P1) ⚠️ tests d'abord

- [x] T010 [P] [US1] `src/lib/kernel/approval-gate.test.ts` (InMemory stores, **sans base/réseau**) : `file.write` (high) sans approbation → **outil NON invoqué** (marqueur disque absent), mission → `awaiting_approval`, 1 demande `pending` créée, retour `approvalRequired` ; `system.info`/`code.execute` (low/medium) → **exécution immédiate**, `awaiting_approval` jamais atteint (non-régression) ; outil inconnu/args invalides → refus pré-dispatch **avant** garde (aucune mission en attente).
      → **02/11/2026, vérifié** : approval-gate.test.ts -> 6 passed (outcome awaiting_approval + compteur d'execution a 0 :96-105, pas de doublon :108, magasin absent -> unavailable :131, low/medium :158/:179, outil inconnu :200)
- [x] T011 [US1] `src/lib/kernel/execution.ts` (**additif**) : après `requireScope` + `validateArgs`, **avant** `startMission` — si `riskRequiresApproval(tool.risk)` : `h=argsHash` ; `ap=findValidApproved(...)` ; sinon `ensurePendingRequest` + CAS `queued→awaiting_approval` + event `approval_required` → **return** `{ outcome:"awaiting_approval", approvalRequired:true, approval:sanitized }` (outil jamais appelé). Si `ap` valide → poursuite (CAS depuis `awaiting_approval` si présent). Low/medium : **chemin actuel inchangé**. Ajouter `approvals: ApprovalStore | null` à `ExecuteDeps` (fail-closed `unavailable` si base absente pour un high).
      → **02/11/2026, vérifié** : execution.ts:140-208 (garde apres requireScope :135 et validateArgs :138, avant startMission :211 ; argsHash :156 ; findValidApproved :159 ; ensurePendingRequest :167 ; CAS :181-186 ; fail-closed :162-166)
- [x] T012 [US1] Routes `/api/runtime/missions/:id/execute` et `/api/cockpit/missions/:id/execute` : passer `approvals: defaultApprovalStore()` à `executeMission` ; propager l'`outcome` `awaiting_approval` dans la réponse (assainie). **Aucune** logique de garde réimplémentée ici (elle vit dans `executeMission`).
      → **02/11/2026, vérifié** : runtime/.../execute/route.ts:55,60 et cockpit/.../execute/route.ts:60,65 -> approvals: defaultApprovalStore(), vue assainie, aucune garde reimplantee

## Phase 4 — US2 Décision humaine + reprise manuelle (P2) ⚠️ tests d'abord

- [x] T020 [P] [US2] `src/lib/kernel/approval-decide.test.ts` (InMemory) : approve (bon tenant/scopes/pending/non expiré) → `approved`+`decided_by` ; puis re-execute `file.write` → **garde traversée**, outil exécuté **une fois** ; deny → `denied` + mission terminal, outil **jamais** exécuté ; decision sur **expirée** → refus fail-closed ; **2e décision** contraire → `conflict` ; décision **autre tenant** → `not_found`.
      → **02/11/2026, vérifié** : approval-decide.test.ts -> 3 passed (block->approve->reprise manuelle ran.count===1 :74-102 ; deny -> failed :104-130 ; 2e decision -> conflict :132-147) ; expiree et autre tenant prouves dans approvalstore.test.ts:100/:119
- [x] T021 [US2] `src/app/api/missions/[id]/approvals/route.ts` : `GET` (runGuarded→resolveAuth→requireScope lecture→`listForMission(tenant)`) — lecture assainie tenant-isolée. `force-dynamic`.
      → **02/11/2026, vérifié** : api/missions/[id]/approvals/route.ts:11 force-dynamic, :39 resolveAuth, :40 requireScope, :47 listForMission(tenant,...), :14-25 vue sans empreinte
- [ ] T022 [US2] `src/app/api/missions/[id]/approvals/[approvalId]/decision/route.ts` : `POST {decision:"approve"|"deny"}` → runGuarded→`assertTrustedOrigin`→resolveAuth→**requireScope(missionWrite, toolExecute)**→`approvals.decide(CAS, tenant)`→ si approve et mission en `awaiting_approval`, **ne pas** exécuter automatiquement (reprise = appel `execute` humain ultérieur) ; si deny → mission `awaiting_approval→failed` (event `denied`). **Jamais automatique.**
- [x] T023 [US2] `contracts.ts` : `ApprovalDecisionSchema = z.object({ decision: z.enum(["approve","deny"]) })` (fail-closed invalid_input).
      → **02/11/2026, vérifié** : contracts.ts:51-54 ApprovalDecisionSchema = z.enum(['approve','deny']) consomme par mustParse (decision/route.ts:53) ; contract-parity.test.ts:73-79

## Phase 5 — US3 Liaison empreinte + non-élargissement de scope (P3) ⚠️ tests d'abord

- [x] T030 [P] [US3] `src/lib/kernel/approval-binding.test.ts` : approbation `(file.write, hash(subpath=A))` puis re-execute `subpath=B` → **empreinte différente → garde NON traversée** (nouvelle demande, aucune exécution) ; approbation valide + principal **sans scope** requis à la reprise → **refusé par `requireScope`** (la garde n'élargit rien).
      → **02/11/2026, vérifié** : approval-binding.test.ts -> 3 passed (subpath A puis B -> garde non franchie :59-80 ; meme invocation -> franchie :82-98 ; scope manquant -> forbidden :102-130)
- [x] T031 [US3] Verrouiller dans `execution.ts` : la garde compare l'empreinte **courante** (`argsHash` des args validés) à celle de l'approbation — jamais un simple « approuvé pour cette mission ».
      → **02/11/2026, vérifié** : execution.ts:154-160 le hash controle est celui des args valides courants ; verrou test approval-binding.test.ts:59
- [x] T032 [US3] **Test de non-régression gouvernance** : `runGovernedOrchestrated` + `state-machine.ts` **inchangés** ; suites `execution.test.ts`/`operator.test.ts`/`lot17-reliability.test.ts` **vertes** ; les outils low/medium jamais gate (SC-002/SC-007).
      → **02/11/2026, vérifié** : git show --stat 35635f6 (state-machine.ts absent du commit 008) ; suites rejouees : execution 17, operator, state-machine 21, rules, lot17-reliability 25 -> 93 passed / 0 failed

## Phase 6 — Portes unitaires (exécuter)

- [x] T040 `node node_modules/typescript/bin/tsc --noEmit` → EXIT 0.
      → **02/11/2026, vérifié** : tsc --noEmit rejoue 2 nov -> EXIT 0
- [x] T041 `node node_modules/vitest/vitest.mjs run src/lib/kernel/approval*` → unitaires gate/décision/empreinte/store **verts** (sans base).
      → **02/11/2026, vérifié** : vitest run des 7 fichiers approval* -> 56 passed / 0 failed ; aucun acces base (InMemory stores seulement)
- [x] T042 `node node_modules/vitest/vitest.mjs run` (suite COMPLÈTE, non-régression exécution/operator/LOT 17/RAG 007) → 0 failed.
      → **02/11/2026, vérifié** : log/audit-2nov-vitest.log (2 nov, suite complete) -> 2739 passed / 22 skipped / 0 failed avec approval 22, approvalstore 11, gate 6, decide 3, binding 3 tous check

## Phase 7 — Preuves d'intégration (Neon réel) → déclarations PROVEN/PROVEN-LIVE

- [x] T050 Intégration Neon : migration `0014` appliquée ; `execute(file.write)` → demande `pending` réellement persistée + fichier **absent** ; `decide approve` → `approved` en base ; re-execute → **fichier réellement écrit UNE fois** ; cleanup (suppression du fichier de test + tenants). **Rejoué le 02/11/2026 — sections [1] et [2] : « file.write high-risk → awaiting_approval, outil NON exécuté », « approbation humaine → reprise manuelle → écrit UNE fois » → 14 PASS / 0 FAIL, `APPR_EXIT=0` (`log/v0-t050-approval-live.log`).**
- [x] T051 Intégration refus/expiration : `deny` → mission terminal + **0 écriture** ; approbation **expirée** (TTL forcé court) → reprise **refusée**, 0 écriture. **Rejoué le 02/11/2026 — sections [3] « refus humain → mission failed, aucune écriture » et [4] « approbation expirée → décision refusée (fail-closed) » du même journal.**
- [x] T052 Intégration isolation 2 tenants : approbation du tenant A ; décision/reprise depuis B → `not_found`, 0 changement d'état, 0 écriture (SC-004). **Rejoué le 02/11/2026 — section [5] « isolation tenant stricte » du même journal.**
- [ ] T053 `race-atomicity.mjs` : vérifier l'**unicité de la reprise** (double `approve`/double `execute` concurrent → **une seule** exécution effective ; CAS `pending→approved` unique). `next build` EXIT 0 (routes compilées), hors `dev` actif.

## Phase 8 — Convergence honnête (registre + catalogue intégrité)

- [ ] T060 `specs/REGISTRE.md` P043 + `docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` §2/§5 : #09 → statut **sur preuves réellement passées** uniquement (échelle VII : `PROVEN`/`PROVEN-LIVE` si intégration Neon exécutée ; sinon `CONTRACT-PROVEN`/`UNIT-PASSED` — jamais de surdéclaration).
- [x] T061 `src/lib/catalogue/engines.ts` (**hygiène intégrité**) : corriger l'entrée **#09** — preuves fantômes (`governor/admission.ts`, `contracts/execution-authorization.ts`, `data/approvals.ts`) → référencer le **code réel** (`src/lib/kernel/approval.ts`, `approvalstore.ts`, gate dans `execution.ts`, routes de décision, `0014`) ; lever la limitation « write tools pending » si la preuve live est faite.
      → **02/11/2026, vérifié** : engines.ts:342-354 #09 sur code reel, 3 preuves fantome levees :354, validationStatus PROVEN-LIVE ; log/v0-gate-evidence.log:63-69 chemins 'exact' ; residu : la phrase 'non committée' est fausse depuis 35635f6

## Dépendances & exécution

T001/T002 → T003/T004 (machine) · T005→T006→T007→T008→T009 (magasin) → US1 (T010–T012) → US2 (T020–T023) → US3 (T030–T032) → T040–T042 (unitaire) → T050–T053 (intégration live) → T060–T061 (convergence). [P] = fichiers distincts parallélisables. **Sans migration T006 appliquée, T050–T053 sont impossibles** (pas de table `kernel_mission_approvals`).

## MVP

T001–T012 = **garde d'écriture par palier sur la voie réelle** (US1, P1) — un `file.write` high-risk est bloqué derrière `awaiting_approval` sans approbation, low/medium inchangés. US2 ajoute la décision humaine + reprise ; US3 la liaison d'empreinte et le non-élargissement. Les preuves T050–T053 sont la **déclaration honnête**, pas du code de plus.

## Notes

- **Additif strict** : `runGovernedOrchestrated`, `state-machine.ts` (`OrchMissionState`), noyau, journal, `dwwm_chunks`, RAG 007 **intacts**. Seul `MissionState` (voie `executeMission`) est étendu.
- **Aucun automatisme** : la sortie de `awaiting_approval` exige une décision **humaine** puis un nouvel appel d'exécution (déterminisme, SC-005).
- **Statut d'entrée** : **Planifié** (cette feature n'a encore passé **aucune** porte ; cases `[ ]` jusqu'à exécution).

---

## Régularisation du 02/11/2026 — les **3** cases qui restent ouvertes, dites nommément (T022, T053, T060)

**D'abord ce qui est réellement livré** (et qui rendait la liste de cases fausse) : code pur
`src/lib/kernel/approval.ts`, store `approvalstore.ts`, garde dans `execution.ts:140-208`,
**3** routes, migration `drizzle/0014_mission_approvals.sql` appliquée et **relue en base**
(`uq_approvals_pending_fingerprint … WHERE status='pending'`, 13 colonnes, 2 index), écran ;
unitaires de l'unité rejoués le 02/11/2026 : `approval.test.ts` **22**, `approvalstore.test.ts` **11**,
`approval-gate.test.ts` **6**, `approval-decide.test.ts` **3**, `approval-binding.test.ts` **3**
= **56 passed / 0 failed** (+ non-régression `execution`/`operator`/`state-machine`/`rules`/`lot17`
= **93 passed / 0 failed**). Les cases ouvertes ci-dessous sont des **preuves dues**, pas du code absent.

- **T022 — deux types d'événements déclarés et jamais émis.** `src/lib/kernel/mission.ts:113-14`
  met `approved` et `denied` dans `MISSION_EVENT_TYPES` ; **aucun producteur** :
  `grep -rn addEvent src/lib/kernel/*.ts | grep approved|denied` → **0** résultat (seul
  `approval_required` est émis, `execution.ts:190`), et la décision `deny` journalise l'état
  terminal `failed` (`operator.ts:144`, `type: outcome.state`). À corriger : **émettre** les deux
  événements **ou** retirer le vocabulaire — une déclaration que le journal ne produit pas est une
  surdéclaration de contrat. Défaut consigné au registre (**D-FK-13**).
- **T050 / T051 / T052 — la preuve live du #09 est jouée et **journalisée** le 02/11/2026.** Le
  script `scripts/verify-approval-live.ts` **existait** (scènes `:139-168`, isolation 2 tenants
  `:170-189`) et `REGISTRE.md:632` + `engines.ts:350` déclaraient « 14/14 PROVEN-LIVE » **sans
  archive lisible**. Ce qui manque aujourd'hui :
  `node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-approval-live.ts` →
  **14 PASS / 0 FAIL**, `APPR_EXIT=0`, cleanup « fichiers de preuve supprimés + tenants éphémères
  supprimés (cascade) » (`log/v0-t050-approval-live.log`), avec les **cinq sections nommées** :
  `[1] file.write high-risk → awaiting_approval, outil NON exécuté` et
  `[2] approbation humaine → reprise manuelle → écrit UNE fois` (**T050**),
  `[3] refus humain → mission failed, aucune écriture` et
  `[4] approbation expirée → décision refusée (fail-closed)` (**T051**),
  `[5] isolation tenant stricte` (**T052**).
  **La note que j'avais écrite plus haut dans la même passe était fausse, et elle est corrigée ici
  au lieu d'être effacée** : « `.env.local` ne contient **aucune** clé `DATABASE_URL` ». Deux erreurs
  de sonde de mon fait : (1) `grep "^DATABASE_URL="` — la ligne **8** du fichier commence par **une
  espace**, donc l'ancre ne la voyait pas ; mesuré sans afficher la valeur : **PRESENT, longueur 151** ;
  (2) `npx tsx scripts/verify-*.ts` **ne charge pas** `.env.local`, donc chaque script se refusait
  lui-même en `EXIT 1`. La forme exacte (déjà écrite dans les tâches) est
  `node --env-file=.env.local node_modules/tsx/dist/cli.mjs …` ; elle est consignée avec les autres
  dans `docs/GUIDE-PREUVES-KELYOS.md`. La base n'est d'ailleurs restée vide que parce que **les
  preuves nettoient ce qu'elles créent** (`kernel_mission_approvals` = 0 ligne **après** cleanup), ce
  qui n'est pas une preuve d'absence d'exécution — c'était mon inférence, pas une mesure.
- **T053 — l'atomicité n'est pas prouvée là où on la cite.** `scripts/race-atomicity.mjs`
  contient **0** occurrence de `kernel_mission_approvals` (il ne touche que
  `kernel_orchestrated_missions`/`…_steps`) : le `log/t020-race.log` « 9 PASS » est une preuve LOT
  11/17, **pas** la preuve « double `approve` → une seule exécution » que cette case réclame. La
  garantie réelle tient à l'index unique partiel (mesuré en base) + CAS séquentiel
  (`approvalstore.test.ts:89`, mémoire). Second manque : le `next build` de la case n'est journalisé
  nulle part.
- **T060 — convergence documentaire non faite.** `docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` **ligne 95**
  « PROVEN / UNIT-PASSED … (read-only prouvé) » et **ligne 197** « PROVEN (read-only) — reste : gate
  sur outils d'écriture » décrivent l'état **d'avant** 008, alors que la garde d'écriture est livrée.
  Surdéclaration inverse au registre : « vitest suite COMPLÈTE **717** passed » vs **2739** mesurés
  (`log/audit-2nov-vitest.log`). Renvoyé à **C-120 / `specs/041`** avec l'obsolète de #22 (007 T060)
  et de #24 (009 T061).
