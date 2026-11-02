# Tasks : Feature 009 — Observabilité, reconstruction d'audit vérifiable (PHASE MOTEUR 24)

**Organisation** : Foundational (module pur + tests) → US1 (reconstruction ordonnée + verdict, P1) → US2 (attestation + enrichissement #09/terminal, P2) → US3 (API gouvernée + vue lecture seule, P3) → portes unitaires → preuve d'intégration Neon → convergence.
Tests écrits **avec/avant** l'implémentation (principe V). Module **pur, sans LLM ni I/O DB/réseau** (ADR-0001 ; `node:crypto` admis). **#24 LIT les journaux, n'en altère aucun** ; `runGovernedOrchestrated`/`state-machine.ts` **intacts** (non-régression). **Aucune migration**. **Aucun commit/push** (principe VII) ; `.env` jamais lu.

## Phase 1 — Foundational : module pur de reconstruction

- [x] T001 `src/lib/kernel/audit.ts` (**pur**, server-only) : types `AuditEntry`/`AuditIssue`/`AuditApprovalView`/`AuditTerminal`/`AuditTrail` ; `reconstructAudit({ mission, events, approvals? }): AuditTrail` (tri `at` asc puis `id` asc → `seq` ; continuité `fromState===prev.toState`, 1ʳᵉ `null→queued` ; `canTransition(from,to)` pour `from!==null` ; dernier `toState===mission.state` ; corrélation non vide ; `empty_journal` si 0 ; verdict `{ consistent: issues.length===0, issues }` **honnête**) ; `attestationHash(entries)` = SHA-256 hex de la forme canonique triée/bornée (`node:crypto`). **Aucune mutation, aucun LLM, aucun I/O DB/réseau.**
      → **02/11/2026, vérifié** : audit.ts:144 reconstructAudit, :105 attestationHash SHA-256 (seul import node:crypto :20), types :32-78, 1re ligne null->queued :159, canTransition :167, divergence :184, empty_journal :149, verdict :196 ; aucun import DB/reseau/LLM
- [x] T002 [P] `src/lib/kernel/audit.test.ts` (**sans base ni réseau**) :
      → **02/11/2026, vérifié** : audit.test.ts rejoue -> 13 passed (chaine seq 0/1/2 + hex 64 :44, ordre neutre :53/:109, illegal_transition :61, gap :71, divergence :81, correlation :87, empty :98, alteration -> hash different :113, approvals assaini :131/:161)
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

- [x] T020 [US3] `src/app/api/missions/[id]/audit/route.ts` : `GET` (runtime, bearer) — `baseContext`+`runGuarded`→`resolveAuth`(fail-closed)→`requireScope(SCOPE.missionRead)`→`getMission(defaultMissionStore, auth, id)` (**isolation tenant → 404**)→`getMissionHistory`→`defaultApprovalStore()?.listForMission` (**null-safe**)→`reconstructAudit`. `force-dynamic`. **Aucune mutation.**
      → **02/11/2026, vérifié** : chemin planifie absent ; reel = src/app/api/runtime/missions/[id]/audit/route.ts:23-31 (baseContext+runGuarded, resolveAuth bearer, requireScope missionRead, buildAuditTrail, force-dynamic, aucune mutation)
- [x] T021 [US3] `src/app/api/cockpit/missions/[id]/audit/route.ts` : `GET` (cockpit BFF, `sessionBearer`) — **même contrat** que T020 (partage de la logique via un helper `buildAuditTrail(auth, id)` server si pertinent pour éviter la duplication). Rendu assaini.
      → **02/11/2026, vérifié** : cockpit/missions/[id]/audit/route.ts:24-31 (sessionBearer, meme contrat) ; logique partagee par audit-service.ts:23 comme prevu par la case
- [x] T022 [P] [US3] `src/lib/kernel/audit-route.test.ts` (InMemory mission store + InMemory approval store, sans HTTP réel si la couche `route` n'est pas testable en node ; sinon test du **helper** `buildAuditTrail`) : mission du tenant A lue par A → trail cohérent ; lue par B → `not_found` (404, aucune existence) ; mission inexistante → `not_found` ; store null → `unavailable`.
      → **02/11/2026, vérifié** : audit-route.test.ts absent ; substitut audit-service.test.ts (buildAuditTrail, InMemory : A cohérent :34, B not_found :52, inexistant :66, store null unavailable :47, additif :70) rejoue -> 5 passed + auditClient.test.ts 4 passed

## Phase 3 — US3 Vue lecture seule (P3)

- [x] T030 [US3] `src/components/apps/MissionAudit.tsx` : composant **lecture seule** consommant la route gouvernée (fetch `GET .../audit` avec la session démo comme les autres vues cockpit) ; rend chaîne ordonnée (`seq`,`at`,`type`,`from→to`), **verdict** (`consistent` + badges `issues`), **empreinte d'attestation** (tronquée + titre complet), **décisions #09** (tool/risk/status/dates assainies), **terminal** résumé. `data-testid` additifs (`mission-audit`, `audit-verdict`, `audit-hash`, `audit-entry`, `audit-issue`). N'émet **aucune** mutation.
      → **02/11/2026, vérifié** : MissionAudit.tsx lecture seule (un seul GET via auditClient.ts:153) ; testids mission-audit :92, audit-verdict :179, audit-entry :106, audit-issue :126, audit-hash :167-168
- [x] T031 [US3] Raccordement **additif** de `<MissionAudit missionId={…} />` dans la zone de détail de mission cockpit **existante** (aucun nouvel écran de navigation, aucune refonte — principe LOT 22 « dedans, pas autour »). Si aucune zone de détail de mission par-id n'existe côté cockpit, la vue est rendue accessible **depuis la section orchestrée/Agents existante** en additif, sans casser le layout.
      → **02/11/2026, vérifié** : Code.tsx:264 {govOutcome && ... <MissionAudit missionId={...} />} additif sous le resultat gouverne (commentaire :261-263) ; import :6

## Phase 4 — Portes unitaires (exécuter)

- [x] T040 `node node_modules/typescript/bin/tsc --noEmit` → EXIT 0.
      → **02/11/2026, vérifié** : tsc --noEmit rejoue 2 nov -> EXIT 0
- [x] T041 `node node_modules/vitest/vitest.mjs run src/lib/kernel/audit` → unitaires module + route-helper **verts** (sans base).
      → **02/11/2026, vérifié** : npx vitest run src/lib/kernel/audit src/lib/auditClient.test.ts -> 22 passed / 0 failed (audit 13 + audit-service 5 + auditClient 4)
- [x] T042 `node node_modules/vitest/vitest.mjs run` (suite COMPLÈTE, non-régression execution/operator/state-machine/LOT 17/orchestrated/RAG 007/approval 008) → 0 failed.
      → **02/11/2026, vérifié** : log/audit-2nov-vitest.log (suite complete 2 nov) -> 2739 passed / 22 skipped / 0 failed, 3 fichiers audit check aux lignes 1091-1092

## Phase 5 — Preuve d'intégration (Neon réel) → déclaration PROVEN-LIVE

- [x] T050 `scripts/verify-audit-live.ts` (Neon réel, tenants éphémères A/B) : créer + exécuter une mission **réelle** low-risk (`system.info`) → `created→started→completed` réellement en base → relire via `reconstructAudit` (store Neon) → **`consistent=true`**, 3 entrées ordonnées, empreinte déterministe (re-calcul = même hash) ; **isolation** : lecture avec contexte tenant B → `not_found`. Cleanup (suppression tenants/lignes).
- [x] T051 Mission **#09 avec décision humaine** : `file.write` high → `approval_required` (mission `awaiting_approval`) → `approve` humain → reprise écrite ; relire la trace → chaîne incluant `approval_required`/`approved`, **continuité légale**, `approvals` additif assaini présent, `consistent=true`. **0 mutation du journal** vérifiée (lecture seule).

## Phase 6 — Convergence honnête (registre + catalogue intégrité)

- [x] T060 `src/lib/catalogue/engines.ts` (**hygiène intégrité**) : entrée **#24** — preuves fantômes (`attestation.ts`, `data/events.ts`, `execution-persistence.ts`) → référencer le **code réel** (`audit.ts`, routes `.../audit`, `MissionAudit.tsx`) ; statut `PROVEN-LIVE` **uniquement** si T050/T051 exécutés ; limitation « fusion journal orchestré LOT 16 non faite » consignée.
      → **02/11/2026, vérifié** : engines.ts:150-157 (#24 : preuves fantome levees :156, code reel reference, PROVEN/PROVEN-LIVE :159-160 conditionne aux claims T050/T051, limitation fusion LOT 16 :161) ; gate integrite log/v0-gate-evidence.log:163-170
- [ ] T061 `specs/REGISTRE.md` P044 + `docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` §2/§5 : #24 → statut **sur preuves réellement passées** uniquement (échelle VII — jamais de surdéclaration).

## Dépendances & exécution

T001→T002 (module + tests) → T020/T021 (API, branchée sur T001) → T022 (helper test) → T030/T031 (vue) → T040–T042 (unitaire) → T050–T051 (intégration live) → T060–T061 (convergence). [P] = fichiers distincts parallélisables. **La vue T030/T031 dépend de l'API T020/T021**. Les preuves T050–T051 exigent Neon configuré (`.env.local`, jamais lu ici).

## MVP

T001–T002 + T020–T021 = **reconstruction ordonnée vérifiée servie par API gouvernée** (US1+US2 cœur + US3 voie). La vue T030/T031 et les preuves T050/T051 complètent le critère « depuis l'UI » et la **déclaration honnête PROVEN-LIVE**.

## Notes

- **Purement additif/lecture seule** : aucune écriture, aucune migration, aucun chemin d'exécution ni machine touchés. #24 **projette et vérifie** le journal de l'`Operator Core`.
- **Honnêteté** : `consistent=true` n'est jamais fabriqué ; empreinte = continuité (non signature à clé). Limitation V1 consignée : pas de fusion avec `mission_steps` (LOT 16).
- **Statut d'entrée** : **Spécifié** (admission P044 faite) → passe à **Planifié** (ce fichier) ; cases `[ ]` jusqu'à exécution des portes.

---

## Régularisation du 02/11/2026 — preuves dues payées ce jour ; **1** case reste ouverte, dite nommément

- **T050 et T051 — la dette d'archive est payée le 02/11/2026.** Le script
  `scripts/verify-audit-live.ts` **existait** et portait bien les assertions nommées (mission réelle
  `system.info` `:100-101`, `consistent=true` + 3 lignes ordonnées + hash 64 hex `:105-129`,
  déterminisme de relecture `:133-135`, isolation B → `not_found` `:140-146`, cleanup `:176-179` ;
  cérémonie #09 `file.write` → `awaiting_approval` → `approve` → `completed` `:149-173`) ; ce qui
  manquait, c'était **un journal lisible**. Il y en a un :
  `node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-audit-live.ts` →
  **16 PASS / 0 FAIL**, `AUDIT_EXIT=0`, cleanup « fichiers de preuve + tenants éphémères supprimés
  (cascade) » (`log/v0-t050-audit-live.log`), les quatre sections revues nommément
  (`[1] system.info exécuté POUR DE VRAI`, `[2] déterminisme`, `[3] isolation tenant stricte`,
  `[4] file.write bloqué → approve → reprise → trace incluant l'attente`) — donc **T050** (1–3) et
  **T051** (4) **par la même épreuve rejouée**. Le compte retrouve celui que `REGISTRE.md` déclarait
  (« 16/16 PROVEN-LIVE ») : la déclaration devient une preuve relue.
  **Et la note que j'avais écrite le 02/11 au matin était fausse**, corrigée ici plutôt qu'effacée :
  elle affirmait « `DATABASE_URL` absent de `.env.local` (compté à tort **84** clés — en réalité
  **84 lignes**, dont **35 lignes de clé** et **33 distinctes**), rejeu impossible ». Deux
  erreurs de sonde : (1) je cherchais `grep "^DATABASE_URL="` alors que la ligne **8** du fichier
  commence par **une espace** (` DATABASE_URL=`) — l'ancre ne la voyait pas ; mesuré sans afficher
  la valeur : **PRESENT, longueur 151** ; (2) j'avais lancé `npx tsx scripts/verify-audit-live.ts`,
  qui **ne charge pas** `.env.local` (`log/v0-009-audit-live-2nov.log` : le script se refuse
  lui-même, `EXIT 1`). La bonne forme est celle qu'écrit déjà la tâche ; elle est consignée avec les
  autres dans `docs/GUIDE-PREUVES-KELYOS.md`.
- **T061 — divergence documentaire.** `docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` **ligne 94** déclare
  `#24` « IMPLEMENTED / CONTRACT-PROVEN … reconstruction depuis l'UI **absente** », **ligne 150**
  « reconstruction UI MISSING (#24) », **ligne 212** « reconstruction depuis l'UI restante » — les
  trois démenties par `src/components/apps/MissionAudit.tsx` (monté dans `Code.tsx:264`).
  Renvoyé à **C-120 / `specs/041`**.
