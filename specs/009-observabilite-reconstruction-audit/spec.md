# Feature 009 — PHASE MOTEUR 24 : Observabilité — reconstruction d'audit vérifiable depuis une vue gouvernée

**Branch (admission FR-004)** : `speckit/009-observabilite-reconstruction-audit`
**Moteur canonique** : `observability-audit` (#24) · dépend de `operator-core` (#1, **PROVEN-LIVE**)
**Ordre d'admission** : né comme feature Spec Kit (`/speckit.specify`) puis inscrit dans `specs/REGISTRE.md` (P044) **avant** `/speckit.plan`.

## Pourquoi (terrain réel vérifié)

Le catalogue déclarait #24 `IMPLEMENTED / CONTRACT-PROVEN` sur des **preuves fantômes** :
`attestation.ts`, `data/events.ts`, `execution-persistence.ts` **n'existent pas** (confirmé
par `docs/AUDIT-FONCTIONNEL-KELYOS-2026-10-28.md` §preuves fantômes). Le terrain RÉEL
prouvé : la table `kernel_mission_events` (append-only : `type`, `from_state`, `to_state`,
`correlation_id`, `at`) est alimentée par l'`Operator Core` (`addEvent`) à chaque transition
légale, et relue brute (`listEvents`, newest-first) via `?history=1`. **Ce qui manque** : une
**reconstruction ordonnée et VÉRIFIÉE** (continuité d'état + corrélation + verdict honnête +
ancre d'intégrité), branchée sur les **approbations #09** et le **résultat/erreur assaini**,
exposée par une **API gouvernée tenant-isolée** et rendue par une **vue en lecture seule**.
Critère du plan (§2 ligne 76) : « relire un audit ordonné d'une mission réelle via API + vue ».

## User Stories

### US1 (P1) — Relire un audit ordonné et intègre d'une mission réelle
Pour une mission existante du tenant, l'opérateur obtient une **chaîne d'événements chronologique**
(`at` croissant), dont la **continuité d'état est vérifiée** contre la machine à états canonique :
premier événement `created → queued`, chaque événement suivant part de l'état d'arrivée du
précédent, chaque transition est **légale**, le dernier arrive à l'**état courant** de la mission,
et chaque ligne porte la **corrélation**. Le résultat renvoie un **verdict honnête**
(`consistent: true|false` + `issues[]` typés) ; une incohérence réelle est **signalée**, jamais masquée.

**Why P1** : c'est la finalité même du moteur (transformer un journal brut en preuve lisible).

### US2 (P2) — Attacher l'intégrité et enrichir la trace
La chaîne est scellée par une **empreinte d'attestation SHA-256** calculée sur la forme canonique
(triée, déterministe) des événements, servant de point de contrôle non répudiable. La trace est
**enrichie** (additif) par les **décisions d'approbation #09** de la mission et un **résumé
assaini** du résultat/erreur terminal (code + message public, jamais de fuite interne).

**Why P2** : sans attestation ni lien aux décisions, la relecture reste descriptive, pas vérifiable.

### US3 (P3) — Vue gouvernée en lecture seule
Une **route gouvernée** `GET /api/{runtime,cockpit}/missions/:id/audit` (rôle `mission:read`,
`resolveAuth` fail-closed, isolation tenant : mission d'un autre tenant → **404**, existence non
révélée) sert la chaîne + le verdict + l'empreinte ; un **composant de vue** (`MissionAudit`) rend
en **lecture seule** le trail ordonné, le verdict et l'ancre d'intégrité. Aucune mutation n'est
possible via cette voie (l'audit se lit, ne s'écrit pas).

**Why P3** : le déblocage visé est « depuis l'UI » ; l'API sans vue n'observe rien pour un humain.

## Functional Requirements

- **FR-001** — La reconstruction vit dans un module **pur, déterministe, sans LLM ni I/O** (`src/lib/kernel/audit.ts`), conforme ADR-0001.
- **FR-002** — Les événements sont triés en **ordre chronologique croissant** (`at`, puis `id` en second critère déterministe).
- **FR-003** — La **continuité d'état** est vérifiée : chaque `fromState` doit égaler le `toState` de l'événement précédent (le premier part de `null` → `queued` via `created`).
- **FR-004** — Chaque transition `fromState→toState` est confrontée à `canTransition` de la machine canonique (`mission.ts`) ; une transition illégale produit une `issue`, pas une exception.
- **FR-005** — Le **dernier** `toState` doit correspondre à l'**état courant persisté** de la mission ; écart → `issue` (état divergent).
- **FR-006** — Chaque événement doit porter une **corrélation non vide** ; absence → `issue`.
- **FR-007** — Le verdict est **honnête** : `consistent` n'est vrai que si TOUTES les vérifications passent ; sinon `issues[]` liste les écarts typés. Jamais de « consistent » fabriqué.
- **FR-008** — Une **empreinte d'attestation SHA-256** est produite sur la forme canonique (clés triées, bornée) de la chaîne d'événements ; déterministe (mêmes événements → même empreinte).
- **FR-009** — Enrichissement **additif** par les **approbations #09** (`kernel_mission_approvals`) : chaque décision humaine (approve/deny) est une entrée de trace assainie (outil, palier, statut, date ; **jamais** l'empreinte d'arguments ni d'identifiants internes).
- **FR-010** — Enrichissement par le **terminal résumé** : `{ state, code?, message? }` assaini du `result`/`error` de la mission (aucun contenu sensible d'outil exposé).
- **FR-011** — **Isolation tenant stricte** : toute lecture porte `WHERE tenant_id` ; une mission/événement d'un autre tenant → `not_found` (404), existence non révélée.
- **FR-012** — **Moindre privilège** : la route exige `mission:read` ; la vue est strictement **lecture seule** (aucune mutation, aucun ré-échantillonnage d'exécution).
- **FR-013** — **Non-régression** : `runGovernedOrchestrated`, `state-machine.ts` (`OrchMissionState`), le journal LOT 15/16, RAG 007 et approbations 008 restent **intacts** ; #24 **lit** ces journaux, n'en altère aucun.
- **FR-014** — Erreurs **assainies** (codes noyau : `not_found`, `unauthorized`, `forbidden`, `unavailable`) ; `store` absent → `unavailable` fail-closed. Aucune fuite interne.

## Success Criteria

- **SC-001** — Sur une mission réelle (`created→started→completed`), la vue/API rend 3 entrées ordonnées et `consistent=true`.
- **SC-002** — Sur une chaîne injectée incohérente (transition illégale ou `fromState` discontinue ou dernier état divergent), le verdict est `consistent=false` avec l'`issue` appropriée — **sans exception levée** ni faux « consistent ».
- **SC-003** — L'empreinte d'attestation est **déterministe** : re-calcul sur les mêmes événements = même SHA-256 ; un événement ajouté/altéré = empreinte différente.
- **SC-004** — Une mission du tenant A demandée avec le contexte du tenant B → **404**, aucune existence ni événement révélé.
- **SC-005** — Les outils low/medium et la voie `executeMission` existante sont **inchangés** ; suites `execution/operator/lot17/orchestrated` **vertes**.
- **SC-006** — Les approbations #09 d'une mission apparaissent dans la trace (si présentes), assainies ; une mission sans approbation rend une trace sans section approbation (additif conditionnel).
- **SC-007** — `tsc --noEmit` EXIT 0 ; suite complète verte ; preuve d'intégration **Neon réel** : relire la trace ordonnée + verdict + empreinte d'une mission réellement exécutée (et d'une mission #09 avec décision humaine).

## Edge cases

- Mission sans aucun événement (anomalie) → `issues` « journal vide », `consistent=false` (jamais vide-considéré-comme-OK).
- Deux événements au même horodatage → ordre déterministe par `id`.
- Événements `approval_required`/`approved`/`denied` (#09) → transitions légales de `MissionState`, intégrées à la continuité.
- `result`/`error` absents (mission non terminale) → résumé terminal absent, trace toujours cohérente sur l'état courant.
- Chaîne très longue → empreinte bornée ; lecture plafonnée (`limit`) comme le reste du noyau.

## Entities

- **AuditEntry** : `{ seq, at, type, fromState, toState, correlationId }` (+ origine `lifecycle|approval`).
- **AuditIssue** : `{ code: "gap|illegal_transition|state_divergence|missing_correlation|empty_journal", detail }`.
- **AuditTrail** : `{ missionId, correlationId, entries[], approvals[], terminal, verdict: { consistent, issues[] }, attestationHash }`.

## Assumptions

- La source de vérité de la trace reste `kernel_mission_events` (append-only, alimenté par l'`Operator Core`) ; #24 **ne réécrit pas** le journal, il le **reconstruit et vérifie**.
- L'attestation est une **empreinte de continuité** (détection de retournement/corruption de la lecture), pas une signature à clé (hors périmètre V1).
- La `vue` est un composant cockpit **lecture seule** ; l'écriture de décisions d'approbation reste la voie #08 (routes `decision`), non dupliquée ici.
- V1 lit le journal des **missions** (`executeMission`/`operator`) ; la fusion avec le journal d'**étapes orchestrées** LOT 16 est un suivi additif (consigné en limitation).
