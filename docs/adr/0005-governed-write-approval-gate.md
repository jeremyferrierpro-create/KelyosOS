# ADR 0005 — Governed write-gating: risk-tiered human approval on the real execution path, additive `awaiting_approval` state, durable tenant-scoped approvals with fail-closed expiry

**Status:** Accepted

**Date:** 2026-10-28

**Relates to:** ADR-0001 (brain-agnostic runtime) · ADR-0002 (real effects in governed path) · Feature 008 (`specs/008-approval-risk-write-gating`) · moteur #09 Approval/Risk Engine · lot archivé `P024-lot-9` (NOT_PROVEN)

## Context

Le moteur **#09 Approval / Risk Engine** est déclaré `PROVEN / UNIT-PASSED` au catalogue avec la limitation honnête « write tools pending ». L'audit `AUDIT-FONCTIONNEL-KELYOS-2026-10-28` établit l'état réel :

- **Aucun mécanisme de validation humaine n'existe** pour les actions d'écriture. Les trois fichiers cités comme preuves du #09 (`governor/admission.ts`, `contracts/execution-authorization.ts`, `data/approvals.ts`) sont **fantômes**.
- **La voie d'exécution réelle des outils est `executeMission`** (`src/lib/kernel/execution.ts`), servie par `/api/runtime/missions/:id/execute` et `/api/cockpit/missions/:id/execute`. C'est **elle** qui instancie `buildDefaultRegistry()` et **exécute effectivement** `file.write`. La voie **orchestrée déterministe prouvée** `runGovernedOrchestrated` (LOT 19/20) et son autorité d'états `OrchMissionState` (`src/lib/kernel/state-machine.ts`, LOT 17, pur) sont **distinctes** et concernent des missions orchestrées, **non** l'exécution d'un outil de fichier unique.
- **Le risque est déjà déclaré par le contrat d'outil** : `ToolDefinition.risk ∈ {low, medium, high}` + `readOnly`. Réalités du registre : `project.analyze`/`system.info`/`test.sleep` = low/readOnly ; `code.execute`/`test.run` = medium/readOnly ; **`file.write` = high, `readOnly: false`** (permission `mission:write` + `tool:execute`). Sous une posture « par palier de risque », **seul** `file.write` franchit le portail.
- **La machine de la voie d'exécution** est `MissionState` (`src/lib/kernel/mission.ts`) : `queued | running | completed | failed | cancelled`, persistée `kernel_missions.state varchar(20)` **sans contrainte CHECK** → un état supplémentaire de ≤ 20 caractères est **additif et non destructif**.
- Les **décisions produit sont ratifiées** par le propriétaire : posture **« par palier de risque »** ; machine **« oui, état + reprise manuelle »**.
- Contraintes supérieures : cerveau agnostique (ADR-0001 — aucune cognition/LLM dans le noyau) ; effets réels en voie gouvernée (ADR-0002) ; additif/non-régression (principe VI) ; isolation tenant + moindre privilège (III) ; échec typé, faux succès interdit (IV/VII).

## Decision

1. **Portail sur la voie d'exécution réelle (`executeMission`), jamais sur `runGovernedOrchestrated`.** Le gate d'approbation s'insère dans `executeMission`, **après** `requireScope` + validation d'arguments et **avant** `startMission`. La voie orchestrée déterministe prouvée et l'autorité `OrchMissionState`/`state-machine.ts` **ne sont pas touchées** (non-régression LOT 17/19/20).

2. **Posture générique « par palier de risque », fondée sur `ToolDefinition.risk`.** Une fonction **pure et déterministe** (`approval.ts`) classe l'invocation : **low/medium → poursuite automatique** (comportement actuel **inchangé**) ; **high → approbation humaine requise**. La règle lit le **champ de risque du contrat**, **pas** une liste d'identifiants codée en dur — elle s'applique donc d'office à tout futur outil high. Aujourd'hui, **seul `file.write`** est gate.

3. **État `awaiting_approval` additif à `MissionState`, reprise strictement humaine.** La machine est étendue **sans modifier aucune transition existante** : `queued → awaiting_approval` (garde), `awaiting_approval → running` (reprise **après approbation humaine**), `awaiting_approval → {failed | cancelled}` (refus/expiration). Les états terminaux restent immuables. **Aucun** timer/worker/poller ne fait sortir une mission de `awaiting_approval` : la reprise est **toujours** déclenchée par une action humaine puis un nouvel appel d'exécution — préservant le **déterminisme** des chemins non en attente.

4. **Approbations durables, tenant-scopées, liées à l'empreinte d'invocation.** Nouvelle table **additive** `kernel_mission_approvals` (migration `0014`, `CREATE TABLE` + FK cascade + index ; **aucun** `ALTER`/`DROP`) porte : `tenant_id NOT NULL` (FK), `mission_id` (FK), `correlation_id`, `tool`, **`args_hash`**, `risk`, `status ∈ {pending, approved, denied, expired}`, `requested_by`, `decided_by`, `requested_at`, `decided_at`, `expires_at`. Un **index unique partiel** (`WHERE status='pending'`) sur `(mission_id, tool, args_hash)` empêche l'accumulation de demandes. L'empreinte `args_hash` (SHA-256 sur forme canonique **bornée** de `tool + args`) **lie** l'approbation à **exactement** une invocation : des **arguments différents** après approbation **requièrent une nouvelle approbation** (anti-rejeu).

5. **Décision humaine : fail-closed, première décision fait foi, aucun élargissement de scope.** Les routes de décision (`resolveAuth` + `requireScope` + isolation tenant) sont **les seules** à approuver/refuser ; viser une approbation d'un **autre tenant** renvoie **`not_found`** (aucune existence révélée, aucun changement d'état). Une approbation **expirée** est refusée et **n'autorise jamais** l'exécution. Une approbation `approved`/`denied` est **immuable** (CAS sur `status='pending'` ; décision contraire → `conflict`). Traverser la garde **n'accorde aucun scope** : `requireScope` reste la seule frontière à la demande comme à la reprise.

6. **Aucun faux succès, aucune approbation fantôme.** Si la base est indisponible/non configurée (`defaultApprovalStore()`/`defaultMissionStore()` null), `executeMission` échoue **fail-closed** (`unavailable`) ; **aucune** ligne n'est marquée accordée, l'outil **n'est pas** invoqué, la mission n'atteint **aucun** terminal de succès.

## Consequences

- **Positif :** les écritures à effet de bord (`file.write`) **ne s'exécutent plus jamais** sans **consentement humain vérifiable et persisté**, tandis que les outils low/medium gardent un comportement **strictement identique** (non-régression). Le #09 passe de preuves **fantômes** à du **code réel, testable et prouvable**.
- **Positif :** la liaison par `args_hash` ferme le **rejeu** d'une approbation sur d'autres arguments ; l'unicité partielle `pending` évite l'accumulation ; l'expiration fail-closed borne la fenêtre de consentement.
- **Trade-off :** un nouvel objet de schéma + une migration (non destructifs) plutôt qu'une file en mémoire ; choisi pour **durabilité**, **isolation**, **traçabilité de décision** et **survie au redémarrage** du processus.
- **Trade-off :** le portail ne couvre **que** la voie `executeMission` en V1 ; la voie orchestrée (`OrchMissionState`) reste inchangée volontairement (non-régression LOT 17/19/20) — un gate orchestré serait un suivi distinct.
- **Règle :** les **mocks ne prouvent** ni la persistance des approbations, ni la **non-exécution** effective de `file.write`, ni l'isolation ; seuls des tests d'intégration sur **Neon réel** (pending→approve→écriture unique réelle ; deny/expiry→0 écriture ; isolation 2 tenants) autorisent `PROVEN`/`PROVEN-LIVE`. L'enrichissement d'**explicabilité/traçabilité** de la décision relève du **#02** (feature suivante), **hors** de cette ADR.
- La présente ADR **n'implique aucune implémentation ni migration exécutée** ; elle encadre la conception de la Feature 008.
