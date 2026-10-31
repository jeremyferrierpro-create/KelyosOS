# Tasks : Feature 008 — Approbation humaine et garde d'écriture par palier de risque (PHASE MOTEUR 09)

**Organisation** : Foundational (module pur + machine à états + migration/table) → US1 (garde sur `executeMission`, P1) → US2 (décision humaine + reprise, P2) → US3 (liaison empreinte + non-élargissement, P3) → portes unitaires → preuves d'intégration Neon → convergence.
Tests écrits **avec/avant** l'implémentation (principe V). Classification **dans le noyau mais sans LLM** (ADR-0001 : déterministe, pur) ; `runGovernedOrchestrated`/`state-machine.ts` **intacts** (non-régression). Migration **strictement additive**. **Aucun commit/push** (principe VII) ; `.env` jamais lu.

## Phase 1 — Foundational : module pur + machine à états + magasin

- [ ] T001 [P] `src/lib/kernel/approval.ts` (**pur**, server-only) : `riskRequiresApproval(risk)` (high→true, low/medium→false) ; `gateForTool(tool)` → `{decision:"auto"|"require_approval", reason}` ; `canonicalizeArgs(args)` (tri clés, borné taille) ; `argsHash(tool, args)` = SHA-256 hex de `tool + "\0" + canonical(args)` (→ refus typé si non sérialisable/trop volumineux) ; `APPROVAL_TTL_MS` (défaut 15 min, `process.env.APPROVAL_TTL_MS` typé/borné). **Aucun I/O, aucun LLM, aucun élargissement de scope.**
- [ ] T002 [P] `src/lib/kernel/approval.test.ts` : paliers (high→require, low/medium→auto) ; `argsHash` **déterministe** (mêmes args → même hash ; args différents → hash différent ; ordre des clés neutre) ; refus sur args non canonnisables ; TTL borné. **Sans base ni réseau.**
- [ ] T003 `src/lib/kernel/mission.ts` (**additif**) : `MissionState` += `awaiting_approval` ; `ALLOWED.queued += "awaiting_approval"` ; `awaiting_approval → ["running","cancelled","failed"]` ; `MissionEvent.type` += `approval_required`/`approved`/`denied`. **Aucune transition existante modifiée ; terminaux immuables.**
- [ ] T004 `src/lib/kernel/state-machine.test.ts` / `mission` tests : **non-régression** des transitions existantes (`queued→running→terminal`) + validation des nouvelles transitions + `assertTransition` refuse `awaiting_approval→completed` direct, `completed→awaiting_approval`, etc.

## Phase 2 — Magasin des approbations : migration additive + port

- [ ] T005 `drizzle/0014_mission_approvals.sql` (**SQL brut**, additif) : `CREATE TABLE kernel_mission_approvals (id uuid PK default, tenant_id uuid NOT NULL REFERENCES kernel_tenants ON DELETE CASCADE, mission_id uuid NOT NULL REFERENCES kernel_missions ON DELETE CASCADE, correlation_id varchar(64) NOT NULL, tool varchar(80) NOT NULL, args_hash varchar(64) NOT NULL, risk varchar(10) NOT NULL, status varchar(12) NOT NULL CHECK (status IN ('pending','approved','denied','expired')), requested_by uuid NOT NULL REFERENCES kernel_principals ON DELETE CASCADE, decided_by uuid REFERENCES kernel_principals ON DELETE SET NULL, requested_at timestamptz NOT NULL default now, decided_at timestamptz, expires_at timestamptz NOT NULL);` `--> statement-breakpoint` · `CREATE INDEX idx_approvals_tenant_mission (tenant_id, mission_id);` `--> statement-breakpoint` · `CREATE INDEX idx_approvals_mission_status (mission_id, status);` `--> statement-breakpoint` · `CREATE UNIQUE INDEX uq_approvals_pending_fingerprint (mission_id, tool, args_hash) WHERE status='pending';`. **Ne touche aucune table existante.**
- [ ] T006 `scripts/apply-migrations.mjs` : inscrire `0014_mission_approvals.sql` dans `MIGRATIONS` (statement-par-roundtrip, hash consigné). **Appliquer sur base de test** ; vérifier table + index unique partiel présents. (Exécution migration autorisée en base dev/test, non prod.)
- [ ] T007 `src/lib/db/schema.ts` (**additif**) : table Drizzle `kernelMissionApprovals` (`kernel_mission_approvals`) alignée T005 (colonnes, FK, index ; l'index unique **partiel** `WHERE status='pending'` reste en SQL brut — Drizzle ne le génère pas).
- [ ] T008 `src/lib/kernel/approvalstore.ts` : port `ApprovalStore` + `ApprovalRecord`/`ApprovalStatus` ; `postgresApprovalStore()` (Neon, **`WHERE tenant_id` systématique**), `InMemoryApprovalStore` (déterministe, offline), `defaultApprovalStore()` (Neon si `isDatabaseConfigured()`, sinon `null`). Méthodes : `ensurePendingRequest`, `findValidApproved(now)`, `decide(CAS status='pending')`, `listForMission`.
- [ ] T009 [P] `src/lib/kernel/approvalstore.test.ts` (InMemory) : `ensurePendingRequest` **idempotent** par empreinte (2e appel même pending → même ligne) ; `findValidApproved` ≠ si `args_hash` diff / expiré / statut ≠ approved ; `decide` CAS (première décision fait foi, 2e → conflict) ; **isolation tenant** (`getForTenant`/`decide` sur autre tenant → null/not_found).

## Phase 3 — US1 Garde d'écriture sur `executeMission` (P1) ⚠️ tests d'abord

- [ ] T010 [P] [US1] `src/lib/kernel/approval-gate.test.ts` (InMemory stores, **sans base/réseau**) : `file.write` (high) sans approbation → **outil NON invoqué** (marqueur disque absent), mission → `awaiting_approval`, 1 demande `pending` créée, retour `approvalRequired` ; `system.info`/`code.execute` (low/medium) → **exécution immédiate**, `awaiting_approval` jamais atteint (non-régression) ; outil inconnu/args invalides → refus pré-dispatch **avant** garde (aucune mission en attente).
- [ ] T011 [US1] `src/lib/kernel/execution.ts` (**additif**) : après `requireScope` + `validateArgs`, **avant** `startMission` — si `riskRequiresApproval(tool.risk)` : `h=argsHash` ; `ap=findValidApproved(...)` ; sinon `ensurePendingRequest` + CAS `queued→awaiting_approval` + event `approval_required` → **return** `{ outcome:"awaiting_approval", approvalRequired:true, approval:sanitized }` (outil jamais appelé). Si `ap` valide → poursuite (CAS depuis `awaiting_approval` si présent). Low/medium : **chemin actuel inchangé**. Ajouter `approvals: ApprovalStore | null` à `ExecuteDeps` (fail-closed `unavailable` si base absente pour un high).
- [ ] T012 [US1] Routes `/api/runtime/missions/:id/execute` et `/api/cockpit/missions/:id/execute` : passer `approvals: defaultApprovalStore()` à `executeMission` ; propager l'`outcome` `awaiting_approval` dans la réponse (assainie). **Aucune** logique de garde réimplémentée ici (elle vit dans `executeMission`).

## Phase 4 — US2 Décision humaine + reprise manuelle (P2) ⚠️ tests d'abord

- [ ] T020 [P] [US2] `src/lib/kernel/approval-decide.test.ts` (InMemory) : approve (bon tenant/scopes/pending/non expiré) → `approved`+`decided_by` ; puis re-execute `file.write` → **garde traversée**, outil exécuté **une fois** ; deny → `denied` + mission terminal, outil **jamais** exécuté ; decision sur **expirée** → refus fail-closed ; **2e décision** contraire → `conflict` ; décision **autre tenant** → `not_found`.
- [ ] T021 [US2] `src/app/api/missions/[id]/approvals/route.ts` : `GET` (runGuarded→resolveAuth→requireScope lecture→`listForMission(tenant)`) — lecture assainie tenant-isolée. `force-dynamic`.
- [ ] T022 [US2] `src/app/api/missions/[id]/approvals/[approvalId]/decision/route.ts` : `POST {decision:"approve"|"deny"}` → runGuarded→`assertTrustedOrigin`→resolveAuth→**requireScope(missionWrite, toolExecute)**→`approvals.decide(CAS, tenant)`→ si approve et mission en `awaiting_approval`, **ne pas** exécuter automatiquement (reprise = appel `execute` humain ultérieur) ; si deny → mission `awaiting_approval→failed` (event `denied`). **Jamais automatique.**
- [ ] T023 [US2] `contracts.ts` : `ApprovalDecisionSchema = z.object({ decision: z.enum(["approve","deny"]) })` (fail-closed invalid_input).

## Phase 5 — US3 Liaison empreinte + non-élargissement de scope (P3) ⚠️ tests d'abord

- [ ] T030 [P] [US3] `src/lib/kernel/approval-binding.test.ts` : approbation `(file.write, hash(subpath=A))` puis re-execute `subpath=B` → **empreinte différente → garde NON traversée** (nouvelle demande, aucune exécution) ; approbation valide + principal **sans scope** requis à la reprise → **refusé par `requireScope`** (la garde n'élargit rien).
- [ ] T031 [US3] Verrouiller dans `execution.ts` : la garde compare l'empreinte **courante** (`argsHash` des args validés) à celle de l'approbation — jamais un simple « approuvé pour cette mission ».
- [ ] T032 [US3] **Test de non-régression gouvernance** : `runGovernedOrchestrated` + `state-machine.ts` **inchangés** ; suites `execution.test.ts`/`operator.test.ts`/`lot17-reliability.test.ts` **vertes** ; les outils low/medium jamais gate (SC-002/SC-007).

## Phase 6 — Portes unitaires (exécuter)

- [ ] T040 `node node_modules/typescript/bin/tsc --noEmit` → EXIT 0.
- [ ] T041 `node node_modules/vitest/vitest.mjs run src/lib/kernel/approval*` → unitaires gate/décision/empreinte/store **verts** (sans base).
- [ ] T042 `node node_modules/vitest/vitest.mjs run` (suite COMPLÈTE, non-régression exécution/operator/LOT 17/RAG 007) → 0 failed.

## Phase 7 — Preuves d'intégration (Neon réel) → déclarations PROVEN/PROVEN-LIVE

- [ ] T050 Intégration Neon : migration `0014` appliquée ; `execute(file.write)` → demande `pending` réellement persistée + fichier **absent** ; `decide approve` → `approved` en base ; re-execute → **fichier réellement écrit UNE fois** ; cleanup (suppression du fichier de test + tenants). 
- [ ] T051 Intégration refus/expiration : `deny` → mission terminal + **0 écriture** ; approbation **expirée** (TTL forcé court) → reprise **refusée**, 0 écriture.
- [ ] T052 Intégration isolation 2 tenants : approbation du tenant A ; décision/reprise depuis B → `not_found`, 0 changement d'état, 0 écriture (SC-004).
- [ ] T053 `race-atomicity.mjs` : vérifier l'**unicité de la reprise** (double `approve`/double `execute` concurrent → **une seule** exécution effective ; CAS `pending→approved` unique). `next build` EXIT 0 (routes compilées), hors `dev` actif.

## Phase 8 — Convergence honnête (registre + catalogue intégrité)

- [ ] T060 `specs/REGISTRE.md` P043 + `docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` §2/§5 : #09 → statut **sur preuves réellement passées** uniquement (échelle VII : `PROVEN`/`PROVEN-LIVE` si intégration Neon exécutée ; sinon `CONTRACT-PROVEN`/`UNIT-PASSED` — jamais de surdéclaration).
- [ ] T061 `src/lib/catalogue/engines.ts` (**hygiène intégrité**) : corriger l'entrée **#09** — preuves fantômes (`governor/admission.ts`, `contracts/execution-authorization.ts`, `data/approvals.ts`) → référencer le **code réel** (`src/lib/kernel/approval.ts`, `approvalstore.ts`, gate dans `execution.ts`, routes de décision, `0014`) ; lever la limitation « write tools pending » si la preuve live est faite.

## Dépendances & exécution

T001/T002 → T003/T004 (machine) · T005→T006→T007→T008→T009 (magasin) → US1 (T010–T012) → US2 (T020–T023) → US3 (T030–T032) → T040–T042 (unitaire) → T050–T053 (intégration live) → T060–T061 (convergence). [P] = fichiers distincts parallélisables. **Sans migration T006 appliquée, T050–T053 sont impossibles** (pas de table `kernel_mission_approvals`).

## MVP

T001–T012 = **garde d'écriture par palier sur la voie réelle** (US1, P1) — un `file.write` high-risk est bloqué derrière `awaiting_approval` sans approbation, low/medium inchangés. US2 ajoute la décision humaine + reprise ; US3 la liaison d'empreinte et le non-élargissement. Les preuves T050–T053 sont la **déclaration honnête**, pas du code de plus.

## Notes

- **Additif strict** : `runGovernedOrchestrated`, `state-machine.ts` (`OrchMissionState`), noyau, journal, `dwwm_chunks`, RAG 007 **intacts**. Seul `MissionState` (voie `executeMission`) est étendu.
- **Aucun automatisme** : la sortie de `awaiting_approval` exige une décision **humaine** puis un nouvel appel d'exécution (déterminisme, SC-005).
- **Statut d'entrée** : **Planifié** (cette feature n'a encore passé **aucune** porte ; cases `[ ]` jusqu'à exécution).
