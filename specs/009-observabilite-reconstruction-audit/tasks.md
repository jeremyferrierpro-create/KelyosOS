# Tasks : Feature 009 — Observabilité, reconstruction d'audit vérifiable (PHASE MOTEUR 24)

**Organisation** : Foundational (module pur + tests) → US1 (reconstruction ordonnée + verdict, P1) → US2 (attestation + enrichissement #09/terminal, P2) → US3 (API gouvernée + vue lecture seule, P3) → portes unitaires → preuve d'intégration Neon → convergence.
Tests écrits **avec/avant** l'implémentation (principe V). Module **pur, sans LLM ni I/O DB/réseau** (ADR-0001 ; `node:crypto` admis). **#24 LIT les journaux, n'en altère aucun** ; `runGovernedOrchestrated`/`state-machine.ts` **intacts** (non-régression). **Aucune migration**. **Aucun commit/push** (principe VII) ; `.env` jamais lu.

## Phase 1 — Foundational : module pur de reconstruction

- [ ] T001 `src/lib/kernel/audit.ts` (**pur**, server-only) : types `AuditEntry`/`AuditIssue`/`AuditApprovalView`/`AuditTerminal`/`AuditTrail` ; `reconstructAudit({ mission, events, approvals? }): AuditTrail` (tri `at` asc puis `id` asc → `seq` ; continuité `fromState===prev.toState`, 1ʳᵉ `null→queued` ; `canTransition(from,to)` pour `from!==null` ; dernier `toState===mission.state` ; corrélation non vide ; `empty_journal` si 0 ; verdict `{ consistent: issues.length===0, issues }` **honnête**) ; `attestationHash(entries)` = SHA-256 hex de la forme canonique triée/bornée (`node:crypto`). **Aucune mutation, aucun LLM, aucun I/O DB/réseau.**
- [ ] T002 [P] `src/lib/kernel/audit.test.ts` (**sans base ni réseau**) :
  - chaîne cohérente `created→started→completed` + `mission.state="completed"` → `consistent=true`, `entries.length===3`, `seq` 0/1/2, `attestationHash` hex 64.
  - **ordre d'entrée neutre** (newest-first vs oldest-first) → même `entries` triés + **même empreinte** (SC-003).
  - **transition illégale** (`queued→completed`) → `issue illegal_transition`, `consistent=false`, **aucune exception** (SC-002).
  - **discontinuité** (`fromState !== prev.toState`) → `issue gap`.
  - **dernier état divergent** (`toState !== mission.state`) → `issue state_divergence`.
  - **corrélation vide** → `issue missing_correlation`.
  - **journal vide** → `issue empty_journal`, `consistent=false` (jamais vide=OK).
  - **altération** d'un `toState` → empreinte **différente** (SC-003).
  - `approvals` présents → `AuditTrail.approvals` assaini (ni `argsHash` ni identifiants internes) ; absents → `[]` (additif conditionnel, SC-006).
  - `terminal` = `{ state, code?, message? }` depuis `mission.error` ; `completed` → pas de `code`/`message` ; `result` **jamais** exposé (FR-010).

## Phase 2 — US3 API gouvernée (P3, voie de sortie) ⚠️ branchée sur le module pur

- [ ] T020 [US3] `src/app/api/missions/[id]/audit/route.ts` : `GET` (runtime, bearer) — `baseContext`+`runGuarded`→`resolveAuth`(fail-closed)→`requireScope(SCOPE.missionRead)`→`getMission(defaultMissionStore, auth, id)` (**isolation tenant → 404**)→`getMissionHistory`→`defaultApprovalStore()?.listForMission` (**null-safe**)→`reconstructAudit`. `force-dynamic`. **Aucune mutation.**
- [ ] T021 [US3] `src/app/api/cockpit/missions/[id]/audit/route.ts` : `GET` (cockpit BFF, `sessionBearer`) — **même contrat** que T020 (partage de la logique via un helper `buildAuditTrail(auth, id)` server si pertinent pour éviter la duplication). Rendu assaini.
- [ ] T022 [P] [US3] `src/lib/kernel/audit-route.test.ts` (InMemory mission store + InMemory approval store, sans HTTP réel si la couche `route` n'est pas testable en node ; sinon test du **helper** `buildAuditTrail`) : mission du tenant A lue par A → trail cohérent ; lue par B → `not_found` (404, aucune existence) ; mission inexistante → `not_found` ; store null → `unavailable`.

## Phase 3 — US3 Vue lecture seule (P3)

- [ ] T030 [US3] `src/components/apps/MissionAudit.tsx` : composant **lecture seule** consommant la route gouvernée (fetch `GET .../audit` avec la session démo comme les autres vues cockpit) ; rend chaîne ordonnée (`seq`,`at`,`type`,`from→to`), **verdict** (`consistent` + badges `issues`), **empreinte d'attestation** (tronquée + titre complet), **décisions #09** (tool/risk/status/dates assainies), **terminal** résumé. `data-testid` additifs (`mission-audit`, `audit-verdict`, `audit-hash`, `audit-entry`, `audit-issue`). N'émet **aucune** mutation.
- [ ] T031 [US3] Raccordement **additif** de `<MissionAudit missionId={…} />` dans la zone de détail de mission cockpit **existante** (aucun nouvel écran de navigation, aucune refonte — principe LOT 22 « dedans, pas autour »). Si aucune zone de détail de mission par-id n'existe côté cockpit, la vue est rendue accessible **depuis la section orchestrée/Agents existante** en additif, sans casser le layout.

## Phase 4 — Portes unitaires (exécuter)

- [ ] T040 `node node_modules/typescript/bin/tsc --noEmit` → EXIT 0.
- [ ] T041 `node node_modules/vitest/vitest.mjs run src/lib/kernel/audit` → unitaires module + route-helper **verts** (sans base).
- [ ] T042 `node node_modules/vitest/vitest.mjs run` (suite COMPLÈTE, non-régression execution/operator/state-machine/LOT 17/orchestrated/RAG 007/approval 008) → 0 failed.

## Phase 5 — Preuve d'intégration (Neon réel) → déclaration PROVEN-LIVE

- [ ] T050 `scripts/verify-audit-live.ts` (Neon réel, tenants éphémères A/B) : créer + exécuter une mission **réelle** low-risk (`system.info`) → `created→started→completed` réellement en base → relire via `reconstructAudit` (store Neon) → **`consistent=true`**, 3 entrées ordonnées, empreinte déterministe (re-calcul = même hash) ; **isolation** : lecture avec contexte tenant B → `not_found`. Cleanup (suppression tenants/lignes).
- [ ] T051 Mission **#09 avec décision humaine** : `file.write` high → `approval_required` (mission `awaiting_approval`) → `approve` humain → reprise écrite ; relire la trace → chaîne incluant `approval_required`/`approved`, **continuité légale**, `approvals` additif assaini présent, `consistent=true`. **0 mutation du journal** vérifiée (lecture seule).

## Phase 6 — Convergence honnête (registre + catalogue intégrité)

- [ ] T060 `src/lib/catalogue/engines.ts` (**hygiène intégrité**) : entrée **#24** — preuves fantômes (`attestation.ts`, `data/events.ts`, `execution-persistence.ts`) → référencer le **code réel** (`audit.ts`, routes `.../audit`, `MissionAudit.tsx`) ; statut `PROVEN-LIVE` **uniquement** si T050/T051 exécutés ; limitation « fusion journal orchestré LOT 16 non faite » consignée.
- [ ] T061 `specs/REGISTRE.md` P044 + `docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` §2/§5 : #24 → statut **sur preuves réellement passées** uniquement (échelle VII — jamais de surdéclaration).

## Dépendances & exécution

T001→T002 (module + tests) → T020/T021 (API, branchée sur T001) → T022 (helper test) → T030/T031 (vue) → T040–T042 (unitaire) → T050–T051 (intégration live) → T060–T061 (convergence). [P] = fichiers distincts parallélisables. **La vue T030/T031 dépend de l'API T020/T021**. Les preuves T050–T051 exigent Neon configuré (`.env.local`, jamais lu ici).

## MVP

T001–T002 + T020–T021 = **reconstruction ordonnée vérifiée servie par API gouvernée** (US1+US2 cœur + US3 voie). La vue T030/T031 et les preuves T050/T051 complètent le critère « depuis l'UI » et la **déclaration honnête PROVEN-LIVE**.

## Notes

- **Purement additif/lecture seule** : aucune écriture, aucune migration, aucun chemin d'exécution ni machine touchés. #24 **projette et vérifie** le journal de l'`Operator Core`.
- **Honnêteté** : `consistent=true` n'est jamais fabriqué ; empreinte = continuité (non signature à clé). Limitation V1 consignée : pas de fusion avec `mission_steps` (LOT 16).
- **Statut d'entrée** : **Spécifié** (admission P044 faite) → passe à **Planifié** (ce fichier) ; cases `[ ]` jusqu'à exécution des portes.
