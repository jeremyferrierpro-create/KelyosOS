# Tâches — Feature 004 (PHASE MOTEUR 07, workflow-persistent)

## Phase 1 — Fondations données + logique pure (SIMULÉE prouvable d'abord)

- [x] T001 Migration additive `drizzle/0011_workflow_continuity.sql` : colonnes nullables
  `parent_mission_id` (uuid, FK self `ON DELETE SET NULL`), `conversation_id` (uuid) + index
  `idx_orch_missions_conversation` sur `kernel_orchestrated_missions` ; idempotente
  (`IF NOT EXISTS`). Script d'application statement-par-statement `scripts/apply-0011.mjs`
  (modèle `apply-0004.mjs`), puis application réelle sur Neon et vérification du schéma.
- [x] T002 Schéma Drizzle (`src/lib/db/schema.ts`) : mêmes colonnes (`AnyPgColumn` pour la
  FK self) + type exporté ; vérification `tsc`.
- [x] T003 Module pur `src/lib/kernel/continuation.ts` : `computeContinuationProposal(mission,
  journalRows, overrides?)` — éligibilité (terminal ∧ ≠ succeeded), replay (journal ≠ succeeded
  ou ligne absente), réutilisées (succeeded), `droppedDependsOn`, `$ref` pendents signalés,
  overrides appliqués. Aucun I/O.
- [x] T004 Tests unitaires simulés `src/lib/kernel/continuation.test.ts` : tous les verdicts
  d'éligibilité, replay complet sur `blocked` sans journal, dépendances retirées, overrides,
  étape absente du journal ⇒ rejouée, `succeeded` ⇒ inéligible (raison), non terminal ⇒ inéligible.

## Phase 2 — Chaîne gouvernée proposition → acceptation (backend réel)

- [x] T005 `orchestrated-store.ts` : paramètre additif `lineage?: { parentMissionId,
  conversationId }` sur `createOrchestratedMission`/`submitOrchestratedMission` (insert
  DB + mémoire) + `stampConversation(parentId, tenantId)` (UPDATE conditionnel atomique
  `WHERE conversation_id IS NULL`). Non-régression : undefined ⇒ comportement identique.
- [x] T006 Route `GET /api/cockpit/missions/orchestrated/[id]/continuation` : session +
  `mission:read`, tenant-scopé (404), proposition calculée depuis mission + journal relus.
- [x] T007 Route `POST /api/cockpit/missions/orchestrated/[id]/continuation` : `assertTrustedOrigin`
  + `mission:write` (portée suffisante : l'exécution reste bornée au plan, comme le submit LOT 12) ;
  inéligible ⇒ 409 (raison en `details`) ;
  idempotence `continuation:<parentId>` (doubling ⇒ même enfant, pas de 2ᵉ exécution) ;
  création enfant via `submitOrchestratedMission` (même validation Zod/orchestrator) +
  `runOrchestratedMission` fire-and-forget ; 202.
- [x] T008 Tests d'intégration simulés (vitest, store mémoire) des deux routes ou du service :
  éligible → enfant pending lié ; re-POST → même enfant ; succeeded → 409.

## Phase 3 — Cockpit (client + store + UI)

- [x] T009 `cockpitClient.ts` : types `ContinuationProposalDTO` + champs `parentMissionId`/
  `conversationId` sur le DTO ; méthodes `getContinuationProposal(id)` /
  `acceptContinuation(id, overrides?)` (same-origin, GovernedError propagué).
- [x] T010 `useKelyos.ts` : actions `proposeGovernedContinuation(remoteId)` (lit la proposition,
  l'expose en état honnête) et `acceptGovernedContinuation(remoteId)` (garde `activeMissionId`,
  suit l'enfant par polling + relecture journal comme le launch LOT 19 ; jamais de succès
  fabriqué ; issue refusée affichée telle quelle). Tests store simulés (mock client) :
  proposition affichée, acceptation → tracking enfant, double acceptation bloquée, refus 409
  rendu sans maquillage.
- [x] T011 `Agents.tsx` : bouton « Proposer une reprise » (`data-testid="orchestrated-continuation"`)
  visible seulement si mission orchestrée terminale non réussie avec `remoteId` ; panneau de
  proposition (`continuation-proposal`, aria-live) : étapes réutilisées / à rejouer / raison
  d'inéligibilité ; bouton « Accepter la reprise » (`orchestrated-continuation-accept`) →
  T010. Moteur simulé et LOT 19 intacts.

## Phase 4 — Preuve bout-en-bout RÉELLE

- [x] T012 `e2e/lot20-continuation.spec.ts` (serveur réel + Neon, goals `LOT20-E2E-*`) :
  1. parent déterministe `partial` (s1 `system.info` ✓ ; s2 outil inconnu → FAILED au dispatch) ;
  2. GET continuation → éligible, replay [s2], réutilisées [s1], fidèle au journal ;
  3. POST avec override `s2→system.info` → enfant 202, polling → `succeeded` ; filiation relue
     (`parentMissionId`, `conversationId == parent.id`, parent stampé) ;
  4. second POST → même enfant (idempotence, une seule mission créée) ;
  5. GET/POST sur `succeeded` et sur mission non terminale → inéligible/409 ;
  6. sans session → 401 ; id inconnu → 404 ;
  7. nettoyage borné aux UUID collectés (steps + missions, enfant puis parent).
- [x] T013 Exécuter les portes : `tsc --noEmit` ; `vitest run` (simulé) ; `playwright test`
  (réel) ; `next build`. Résultats réels consignés dans `tasks.md` + `specs/REGISTRE.md` (P035).
- [x] T014 Mettre à jour `src/lib/catalogue/engines.ts` (`workflow-persistent`) avec l'état
  réellement atteint (jamais au-delà de la preuve).

## Résultats RÉELS consignés (clôture LOT 20, 27 oct. 2026)

- Migration `0011` **appliquée sur Neon** (`scripts/apply-0011.mjs`, 5 statements,
  hash `edfbe03e1cef` enregistré, colonnes vérifiées présentes).
- `tsc --noEmit` → **EXIT 0** (après correction des fixtures DTO 0011).
- `vitest run` (simulé) → **29 fichiers, 442/442 passés** — dont 17 nouveaux
  `continuation.test.ts`, 7 `continuation-service.test.ts`, 7 `useKelyos.continuation.test.ts` ;
  les 411 tests antérieurs intacts (dont LOT 18/19 store 9/9).
- `playwright test e2e/lot20-continuation.spec.ts` (serveur réel :3777 + Neon) →
  **5/5 passés** (A partial réel + proposition fidèle au journal ; B override →
  enfant `succeeded` + lignée/conversation persistées relues ; C second POST →
  409 enfant existant, 1 seule mission `continuation:<parentId>` ; D succeeded →
  `already_succeeded` GET 200/POST 409, non terminal → `not_terminal` ; E 401/404).
  Nettoyage borné : 4 missions de test supprimées (+ journal), autres données intactes.
- `next build` → **EXIT 0**.
- `engines.ts` `workflow-persistent` → `PROVEN` / `PROVEN-LIVE` (T014).

## Dépendances

T001→T002→T003→T004 (fondations) ; T005→T006/T007→T008 (backend) ; T009→T010→T011 (cockpit) ;
T012→T013→T014 (preuve). Les phases 1–2 sont séquentielles ; 3 et 4 après 2.

## Notes

- Aucun commit/push ; DDL uniquement `0011` additive ; aucune dépendance nouvelle ;
  `runMission`/simEngine et la voie LOT 19 intacts (ADR-0001).
- Statuts : logique pure = `UNIT-PASSED` dès T004 ; chaîne complète = `CONTRACT-PROVEN` tant que
  T012 non exécuté ; `PROVEN`/`PROVEN-LIVE` seulement sur les 7 points T012 verts en réel.
- Gouvernance : AUCUNE relance automatique ; la reprise est une décision humaine explicite
  (principe LOT 13/17 + règle « pas de relance automatique »).
