# Tasks — Bascule D5 : outils de développement réellement pilotés (commande → exécution réelle → résultat journalisé — feature 020)

**Statut global** : phases 1→7 **faites et mesurées** (preuve live 2026-10-29 : **13 OK / 0 KO**,
résidu zéro compté · suite complète **1669 passés / 22 ignorés / 0 échec**). Unité **clôturée**.
**Note** : comme pour 014/015/016/018/019, le plan et le modèle de données sont **repliés** dans
`spec.md` (§ Entités / § Architecture) — pas de `plan.md` ni `data-model.md` séparés. **Aucune
migration, aucune route nouvelle** (FR-013) : la voie gouvernée `missions → execute → read` et les
routes d'approbation existent déjà.
**Admission** : `P055-bascule-outils-dev-gouvernes` inscrit dans `specs/REGISTRE.md` **avant** tout plan (règle FR-004).

## Phase 1 — Mesure avant écriture (2026-10-29)

- [x] **T001** Mesurer le registre réel : `buildDefaultRegistry()` (`src/lib/kernel/tools.ts:191`) enregistre **10** outils ; `#17.toolRefs` en revendique **5**, tous présents.
- [x] **T002** Mesurer ce que l'interface pilote : **2** outils seulement (`system.info` ×2 sites, `code.execute` ×1) ; `test.run`/`file.write`/`project.analyze`/`code.analyze` = **0** site d'appel UI.
- [x] **T003** Mesurer `Terminal.tsx` (239 l.) : **0** import du client gouverné, `js`/`py` → sandbox navigateur, « Agents: 7 online » et `whoami` codés en dur.
- [x] **T004** Mesurer la voie d'approbation : routes `GET …/approvals` + `POST …/approvals/:id/decision` **gouvernées et existantes**, **aucun** client navigateur (seule la vue d'audit lit `approvals`).
- [x] **T005** Mesurer **deux divergences de contrat** client ↔ serveur : `GovernedState` sans `awaiting_approval` ; `GovernedEvent.type` sans `approval_required|approved|denied`. Vérifier la conséquence : `interpretCodeResult` rend `rejected` sur une attente de décision humaine.
- [x] **T006** Vérifier les portées : `DEMO_SCOPES` couvre les 5 outils ; `file.write` exige `mission:write` + `tool:execute` et tombe sous la garde #09 (`risk: "high"`).
- [x] **T007** Confirmer l'absence de besoin structurel : **28** `pgTable(`, **13** migrations appliquées, **20** groupes de routes → aucune migration, aucune route nouvelle.

## Phase 2 — Admission et spec (FR-004)

- [x] **T008** Inscrire `P055-bascule-outils-dev-gouvernes` dans `specs/REGISTRE.md` (ligne d'index + § détaillé) **avant** tout plan ; orienter `.specify/feature.json` sur `specs/020-bascule-outils-dev-gouvernes`.
- [x] **T009** Écrire `spec.md` : terrain mesuré, US1→US6, FR-001→FR-017, entités (aucune nouvelle), architecture cinq étages, critères de succès, hors périmètre, hypothèses.
- [x] **T010** Écrire `checklists/requirements.md` — aucun `NEEDS CLARIFICATION`, choix structurants tranchés par mesure et mandat.

## Phase 3 — Modules PURs (sans I/O, sans LLM)

- [x] **T011** `src/lib/devtools/limits.ts` : les **bornes** des outils (`code.execute` 10 000, chemins 200/300, contenu 500 000, cibles d'analyse, `timeoutMs`), **une seule source**, alignée sur les schémas serveur (FR-009).
- [x] **T012** `src/lib/devtools/commands.ts` : grammaire du shell (`parseCommandLine`), table `SHELL_COMMANDS` (commande → `{toolId, args, risk, readOnly, usage}`), refus typé `inconnue|argument_manquant|hors_borne|non_pilotable`, **aucune** mission créée sur un refus (FR-001, FR-009, FR-010).
- [x] **T013** `src/lib/devtools/verdict.ts` : interprétation **du résultat persisté** par outil → `succès réel | erreur d'exécution réelle | refus gouverné | attente de décision humaine | non terminé` ; un succès n'existe que sur `ok:true` relu (FR-002) ; **aucun** `completed` lu comme un succès sans verdict.
- [x] **T014** `src/lib/devtools/journal.ts` : rendu **pur** du journal persisté (événements ordonnés, mission, corrélation, durée mesurée) en lignes de shell ; motif français pour chaque événement, `approval_required` rendu comme « en attente de ta décision » (FR-003).
- [x] **T015** Tests purs : `commands.test.ts`, `verdict.test.ts`, `journal.test.ts`, `limits.test.ts` — cas limites de la spec (commande vide/inconnue, borne dépassée, `..`, chemin absolu, `awaiting_approval`, décision déjà prise, relance après refus).

## Phase 4 — Contrat client et parité avec le serveur

- [x] **T016** `src/lib/cockpitClient.ts` **additif** : `GovernedState += "awaiting_approval"` ; `GovernedEvent.type += "approval_required" | "approved" | "denied"` ; `executeGovernedMission` remonte `approvalRequired` + la vue `approval` que la route renvoie déjà (correction des défauts mesurés T005).
- [x] **T017** `src/lib/approvalClient.ts` (pur) : `listMissionApprovals`, `decideApproval`, parseurs **fail-fermés**, aucune matière secrète, URL construites depuis un seul endroit ; `approvalClient.test.ts` (contrats d'enveloppe, refus typés, parité d'URL).
- [x] **T018** **Test de parité de contrat** : comparer le vocabulaire du client aux ensembles serveur (`MissionState`, types d'événements de `mission.ts`) — le test rougit si le client redevient plus étroit (FR-006).
- [x] **T019** **Test d'invariant d'annonce** : chaque `SHELL_COMMANDS[].tool` résout dans `buildDefaultRegistry()` avec `risk` et `readOnly` **identiques** à la définition réelle (FR-001, SC « 0 commande vers un outil absent »).

## Phase 5 — Magasin et vue additive

- [x] **T020** `src/store/useKelyos.ts` : exécution gouvernée **générique** d'outil (`runGovernedTool`) réutilisant `ensureDemoSession → createGovernedMission → executeGovernedMission → readGovernedMission(+history)`, garde anti-double-soumission conservée, `runGovernedCode` **déléguée** aux modules purs (pas de duplication d'arithmétique de verdict) ; décision d'approbation + relance après approbation.
- [x] **T021** `src/components/apps/Terminal.tsx` : commandes gouvernées **par défaut**, repli navigateur **étiqueté** en opt-in `--local`, Python dit `BLOCKED` côté gouverné (FR-007, FR-010).
- [x] **T022** Terminal : rendu du **journal** après exécution (FR-003) ; flux de décision humaine pour une écriture à risque (liste + approuver/refuser + relance), messages serveur rendus **tels quels** (FR-017).
- [x] **T023** Terminal : `whoami`/`neofetch` sur faits **mesurés** (`GET /api/session` via `sessionClient`), plus aucune valeur codée en dur ; source des listes dite (store local vs base gouvernée) (FR-008, US5).
- [x] **T024** Aucune nouvelle `AppId`, aucun thème nouveau ; `Code.tsx` conserve sa double voie déjà séparée (FR-012).

## Phase 6 — Preuve live sur Neon réel

- [x] **T025** `scripts/verify-devtools-live.ts` : tenants/principaux **éphémères** sur **Neon réel**, vrais scopes de session, **outils réellement enregistrés** (`buildDefaultRegistry()`), assertions étiquetées T-A→T-L couvrant : exécution réelle + journal persisté, erreur d'exécution ≠ refus gouverné, `test.run` lisant la vraie sortie, garde #09 (**0 octet écrit** avant décision, **exactement 1** après approbation, **0** après refus), décisions sur demande expirée/déjà prise, cross-tenant = `not_found`, et **résidu zéro** compté (missions, événements, approbations) + fichiers d'épreuve supprimés.
- [x] **T026** Corriger ce que la preuve live révèle ; **verrouiller par test** (jamais relâcher l'assertion).

## Phase 7 — Porte, catalogue, registre et clôture

- [x] **T027** Porte : `tsc --noEmit` EXIT 0 + suite ciblée (devtools + cockpitClient + approvalClient) + eslint sur les fichiers livrés.
- [x] **T028** Suite **complète** : Vitest 0 échec, chiffres réels consignés (socle 1543 maintenu).
- [x] **T029** Catalogue `#17 browser-dev-tools` : statut **mesuré**, preuves réelles (fichiers livrés + preuve live), portées **exactes** (`tool:execute` **et** `mission:write` pour `file.write` — la déclaration actuelle est incomplète), limitation « outils navigateur non gouvernés » retirée **seulement si** la bascule est prouvée en vif ; `evidence.test.ts` reste vert.
- [x] **T030** `specs/REGISTRE.md` § P055 complété (statut final + défauts + décisions + effets mesurés) et `docs/kelyos-transformation/` **recalculé** depuis la sortie réelle (matrice, suivi de couverture, plan global) + `docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` (ligne `#17`, D5).
- [x] **T031** Supprimer tout artefact temporaire (`audit-out.log`, `scripts/tmp-probe-testrun.ts`, journaux de suite). **Aucun commit/push** sans demande explicite.
