# Tasks: Approbation humaine par pas dans le chemin orchestré (045 / C-124 / P069)

**Input**: `spec.md`, `plan.md`, `research.md`, `data-model.md`,
`contracts/approval-gate.md`, `quickstart.md` — 01/11/2026.

**Discipline** : chaque tâche cochée porte sa **preuve en face** (commande + mesure).
Aucune case cochée sur intention. Ordre : les fondations d'abord, la surface ensuite.

## Phase 0 — Fondations de données

- [x] **T001** `drizzle/0029_orchestrated_mission_approvals.sql` — table additive
  exactement conforme à `data-model.md` (4 FK dont `mission_id → kernel_orchestrated_missions`
  `ON DELETE CASCADE`, `CHECK` statut fermé, index unique **partiel** pending).
- [x] **T002** `scripts/apply-0029.mjs` (patron `apply-0028.mjs`) : application idempotente,
  **FK éprouvée en base** (uuid orchestré bidon refusé / uuid réel écrit puis relu /
  autre tenant refusé), 2ᵉ exécution `SKIP`, `EXIT 0`, résidu compté et rendu à 0.
- [x] **T003** `src/lib/db/schema.ts` — table typée `kernelOrchestratedMissionApprovals`
  alignée sur la migration (leçons 0026 : le plan doit l'écrire, sinon la colonne existe
  sans être atteignable par le modèle typé).

## Phase 1 — Modules purs et magasins

- [x] **T004** `src/lib/kernel/approval.ts` — additif : `ApprovalScope.stepId?`,
  `orchestratedApprovalScope(projectId, stepId)` ; test de **rétro-compat octets** du
  chemin mono (scope sans `stepId` → mêmes octets qu'aujourd'hui).
- [x] **T005** `src/lib/kernel/orchestrated-approval.ts` — PUR : `sanitizeOrchestratedApproval`
  (vue sans empreinte), règles de décidabilité/expiration (patron `approvalClient`),
  vocabulaire d'erreurs du contrat. Tests purs.
- [x] **T006** `src/lib/kernel/orchestrated-approvalstore.ts` — store postgres +
  variante mémoire : `ensurePendingRequest` idempotent par empreinte de pas,
  `findValidApproved` fail-closed expiration, `decide` CAS première fait foi,
  `listForMission` tenant-scopé. Tests sur la variante mémoire ; SQL typé relu pour
  postgres (patron `approvalstore.ts`).

## Phase 2 — Machine à états et orchestrateur

- [x] **T007** `state-machine.ts` — additif : `OrchMissionState += "awaiting_approval"`,
  `running → {awaiting_approval}`, `awaiting_approval → {running, failed,
  cancel_requested}`, `cancel_requested → {awaiting_approval}` ;
  `EngineStepState += "AWAITING_APPROVAL"` (verdict → journal : `null`). Tests de table
  (aucune transition existante retirée — C8) + `MISSION_VALID_SOURCES` recalculé.
- [x] **T008** `orchestrator.ts` — additif : `OrchestratorDeps.approvalGate?` et
  `priorResults?` ; pause dans la boucle **entre `resolveArgs` et `onStepStart`** (C1) ;
  `MissionReport.overallState += "AWAITING_APPROVAL"`, `report.awaiting?`. Tests purs
  avec gate factice : pause → outil `high` jamais appelé, étapes restantes non
  synthétisées, empreinte fournie au gate = args **résolus**, plan sans `high` inchangé.
- [x] **T009** `orchestrated-store.ts` — câblage : gate construite dans
  `runOrchestratedMission` **et** `executeOrchestratedMission` (demande persistée + CAS
  `running → awaiting_approval` + `approval_required` log, 0 rapport écrit en pause,
  fail-closed sans persistance) ; `reportToState`/`decideFinalOnCancel` traitent le
  verdict sans terminaison. Tests magasin (mémoire) : pause idempotente, 0 appel d'outil.
- [x] **T010** `orchestrated-store.ts` — `resumeOrchestratedMission(auth, missionId)` :
  relecture `declaration`, `priorResults` depuis `listStepJournal` (succeeded → output),
  CAS `awaiting_approval → running`, poursuite sans réexécution des étapes terminales,
  pauses séquentielles, terminaison normale du rapport (C3). Tests : reprise alimente
  `$ref`, reprise concurrente refuse par CAS (`409`-équivalent), reprise après expiration repause.

## Phase 3 — Routes gouvernées

- [x] **T011** `GET /api/cockpit/missions/orchestrated/[id]/approvals` — `mission:read`,
  mission tenant-scopée (404 anti-énum), vue assainie (C5). Test route.
- [x] **T012** `POST .../approvals/[approvalId]/decision` — `assertTrustedOrigin`,
  `mission:write` + `tool:execute`, CAS, `deny → failed {code:"denied"}` sans rapport,
  `approve → resumed:false` sans exécution, 409 `already_decided`/`expired` (C2).
  Tests route : chaque code + appartenance + empreinte absente de la réponse.
- [x] **T013** `POST .../orchestrated/[id]/resume` — origines + scopes, garde d'état
  409, CAS, exécution feu-et-suivi dans le patron de la route POST existante (C3).
  Tests route.

## Phase 4 — Surface navigateur

- [x] **T014** `src/lib/orchestratedApprovalClient.ts` — client pur fail-fermé
  (fabrique d'URLs, parseurs, `notDecidableReason`, messages serveur propagés tels
  quels), décliné d'`approvalClient.ts`. Tests purs (parsage, clés interdites).
- [x] **T015** mapping client d'état (`useKelyos`/types cockpit) — `awaiting_approval`
  reconnu, rendu honnête à l'écran (aucun faux « en cours »/« échoué »).
- [x] **T016** `Agents.tsx` — panneau additif sur le patron LOT 19/20 : demandes,
  Approuver/Refuser par demande, Reprendre, `data-testid` du contrat C9, issues rendues
  telles quelles. (Vérification : `tsc` + `next build` + E2E — pas de `.test.tsx` en
  node, le rendu est éprouvé à l'écran, le décisionnel vit dans les modules purs.)

## Phase 5 — Preuves

- [x] **T017** `scripts/verify-approval-orchestrated-live.ts` — les cinq scènes C10 sur
  Neon réel + atelier hors dépôt ; `EXIT 0`, résidu 0 compté.
- [x] **T018** `e2e/orchestrated-approval.spec.ts` — cérémonie **navigateur** :
  pause → Approuver (clic) → Reprendre (clic) → `succeeded` + effet réel dans l'atelier ;
  pause → Refuser → `failed` `denied` + 0 effet. jouée contre `:3777` + Neon réels.
- [x] **T019** Semis de l'atelier de démo (décision 31/10) dans la base de preuve +
  rejeu des 17 rouges E2E missions : écart **réduit ou dit**, jamais forcé.

## Phase 6 — Portes et registres

- [x] **T020** Portes agrégées complètes (principe V) : `tsc --noEmit`, `eslint .`,
  `vitest run`, `race-atomicity.mjs`, `playwright test` (ciblées + complète avec écarts
  dits), `next build` — chiffres relevés en fresh.
- [x] **T021** Registres de clôture : `REGISTRE.md` (P069 → statut + D-FK-11 rayé/radié
  avec preuve), `CHANTIERS.md` (ligne C-124 + journal), `spec.md` Done When cochées.
  Aucun commit/push sans demande explicite (principe VII).

## Preuves par tâche (mesure en face, 01/11/2026)

- **T001/T002** — `node scripts/apply-0029.mjs` sur Neon, rejoué en porte : **EXIT 0**
  (`log/apply-0029.log`, `log/apply-0029-recheck.log`) — 14 colonnes relues, **4 FK** éprouvées
  en base (`mission_id` bidon refusé, réel écrit puis relu, autre tenant refusé), `CHECK` statut
  fermé (`'accepté'` refusé), index **partiel** pending (second pending même empreinte refusé,
  pas `s2` distinct admis) ; 2ᵉ exécution `SKIP hash=794747d4ee96` ; **résidu 0** compté.
- **T003** — `src/lib/db/schema.ts` : `kernelOrchestratedMissionApprovals` typée +
  `kernel_orchestrated_mission_approvals_status_chk` ; `tsc --noEmit` **EXIT 0**.
- **T004** — `approval.test.ts` **22 tests VERTS** (rétro‑compat octets incluse) ; scope orchestré
  utilisé par la garde par pas (empreinte = args **résolus** + `projectId` + `stepId`).
- **T005** — `orchestrated-approval.test.ts` **8 tests VERTS** (vue assainie sans empreinte,
  décidabilité/expiration, vocabulaire du contrat).
- **T006** — `InMemoryOrchestratedApprovalStore` exercised par `orchestrated-store-approval.test.ts`
  (**8 VERTS**) et `routes-approval.test.ts` (**14 VERTS**) ; `ensurePendingRequest` idempotent
  prouvé en base par T002 (index partiel).
- **T007** — `state-machine.test.ts` **21 tests VERTS** (aucune transition existante retirée — C8).
- **T008** — `orchestrator-approval-gate.test.ts` **6 tests VERTS** : pause → outil `high`
  jamais appelé, empreinte au gate = args résolus, plan sans `high` inchangé.
- **T009** — bloc `045 T009` de `orchestrated-store-approval.test.ts` : **4 tests VERTS**
  (pause `awaiting_approval` 0 rapport 0 effet + demande pending unique, pauses séquentielles
  liées au pas, fail‑closed `unavailable`, paliers bas inchangés).
- **T010** — bloc `045 T010` : **4 tests VERTS** (reprise → effet réel, `$ref` depuis journal
  restauré, CAS concurrent refusé, reprise sans décision refusée). **Défaut réel trouvé au
  rejeu T019** : l'enfant de continuation n'héritait pas du `projectId` du parent → refusé
  `project_root_missing` depuis C‑118 ; corrigé (`continuation.ts` + route + branche
  hérite/ancre‑absente) — `continuation.test.ts` **18 tests VERTS**.
- **T011–T013** — `routes-approval.test.ts` **14 tests VERTS** (chaque code du contrat : 404
  anti‑énumération, 409 `already_decided`/`expired`, empreinte absente de la réponse, CAS,
  `deny → failed {code:"denied"}` sans rapport, resume 409 hors attente) ; les 3 fichiers de
  route existent (`approvals/route.ts`, `approvals/[approvalId]/decision/route.ts`, `resume/route.ts`).
- **T014** — `orchestratedApprovalClient.test.ts` **9 tests VERTS** (parsage, clés interdites,
  messages serveur propagés tels quels).
- **T015** — `awaiting_approval` rendu à l'écran **prouvé par la cérémonie navigateur T018**
  (aucun faux « en cours »/« échoué » pendant la pause — vue à l'écran dans le E2E).
- **T016** — `src/components/apps/Agents.tsx` (771 l.) : panneau + `data‑-testid` C9 éprouvés par
  les clics réels du E2E ; `tsc` **EXIT 0** + `next build` **EXIT 0** (log/t020-build.log).
- **T017** — rejoué FRESH en porte T020 : `PREUVE LIVE 045 — 21 PASS / 0 FAIL`, `LIVE_EXIT=0`,
  **résidu 0** compté (`log/t020-t017-live-recheck.log`).
- **T018** — `orchestrated-approval.spec.ts` **A et B VERTS dans la suite complète fresh**
  (`log/t020-pw-full.log`, 13,2 s et 11,9 s) contre `:3777` + Neon réels ; nettoyage déclaré
  « 2 mission(s) de test supprimée(s) (+ journal + demandes) ».
- **T019** — semis `scripts/seed-demo-atelier.ts` rejoué **EXIT 0** (+ contenu `src/lib/exemple.ts`
  lu à la racine relue) ; rejeu des 17 rouges : **51/17 → 81 passed / 0 failed, PW_EXIT=0**.
  Écarts **dits, jamais forcés** : ① `project_root_missing` → vraie ancre atelier pointée par le
  serveur (`/api/cockpit/demo-atelier`) ; ② navigation N1 `tax_rate_not_in_pack` → profil
  vendeur déclaré via `PATCH /api/company` (fail‑closed C‑106 respecté) ; ③ défaut réel de
  continuation (voir T010) ; ④ atelier vide → `project.analyze src/lib` échouait pour cause
  réelle, le semis rend la donnée légitime ; ⑤ hygiène de test : le test `$ref` écrivait vers un
  nom **fixe** en `createOnly` — faux négatif au re‑run (résidu d'une passe précédente), rendu
  **idempotent** (ardoire propre avant/après, assertions inchangées, 2 cycles EXIT 0).
- **T020** — portes agrégées **fresh 01/11/2026**, toutes vertes : `tsc --noEmit` **EXIT 0** ·
  `eslint .` **EXIT 0** (0 erreur, 49 warnings préexistants dits) · `vitest run` **2739 passed /
  22 skipped / 0 échec** (`VITEST_EXIT=0`, 197 fichiers verts) · `race-atomicity.mjs` **9 PASS /
  0 FAIL** · `playwright test` complète **81 passed / 0 failed** (`PW_EXIT=0`, 2,2 min) ·
  `next build` **EXIT 0**. Journaux : `log/t020-tsc-recheck.log`, `log/t020-eslint-recheck.log`,
  `log/t020-vitest-full2.log`, `log/t020-race.log`, `log/t020-pw-full.log`, `log/t020-build.log`,
  `log/t020-t017-live-recheck.log`.
- **T021** — `REGISTRE.md` : P069 → **LIVRÉE‑PROUVÉE**, **D‑FK‑11 radié** avec preuve ;
  `CHANTIERS.md` : C‑124 → **LIVRÉ‑PROUVÉ** + ligne de journal ; `spec.md` : Done When cochées.
  **Aucun commit/push** (principe VII).
