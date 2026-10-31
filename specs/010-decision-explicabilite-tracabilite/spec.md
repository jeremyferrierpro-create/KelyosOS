# Feature 010 — PHASE MOTEUR 02 : Decision Engine — explication et traçabilité structurées d'une décision d'admission

**Branch (admission FR-004)** : `speckit/010-decision-explicabilite-tracabilite`
**Moteur canonique** : `decision-engine` (#2) · dépend de `governance-socguard`, consomme l'`approval-risk-engine` (#09, **PROVEN-LIVE**) et ancre sa traçabilité sur la corrélation (#24, **PROVEN-LIVE**)
**Ordre d'admission** : né comme feature Spec Kit (`/speckit.specify`) puis inscrit dans `specs/REGISTRE.md` (P045) **avant** `/speckit.plan`.

## Pourquoi (terrain réel vérifié)

Le catalogue déclarait #2 `PROVEN / UNIT-PASSED` sur des **preuves fantômes** :
`governor/admission.ts` et `governor/classifier.ts` **n'existent pas** (confirmé à la clôture
#09 — P043 : la référence `governor/admission.ts` a été levée). Le terrain RÉEL prouvé de
l'admission est ailleurs et **fonctionne déjà** :

- **admission par invocation** = `validateToolExecution(toolId, auth)` (`src/lib/kernel/catalogue-bridge.ts`)
  qui délègue à `resolveForExecution()` (`src/lib/catalogue/execution.ts`) : existence moteur,
  statut (`DEPRECATED`/`BLOCKED`/`PLANNED`), et scopes requis vs détenus → `EngineResolutionError`
  typé (`ENGINE_NOT_FOUND`/`ENGINE_DEPRECATED`/`ENGINE_BLOCKED`/`SCOPE_DENIED`) ;
- **garde de risque** = `gateForTool`/`riskRequiresApproval` (`src/lib/kernel/approval.ts`, #09, pur) ;
- **état d'approbation** = `kernel_mission_approvals` (#09, `findValidApproved`/`listForMission`).

**Ce qui manque** (la finalité #02) : ces décisions sont aujourd'hui rendues **uniquement** par un
code d'erreur levé ou un `outcome` opaque — elles ne sont **ni explicables** ( POURQUOI : facteurs
évalués dans l'ordre, règle déclenchée, scopes manquants, palier de risque, état d'approbation),
**ni traçables** (aucune structure horodatable/corrélée, aucune empreinte de décision). Le critère
du plan (§2, #02 « enrichments explicabilité/traçabilité ») exige une **couche d'explication
fidèle** aux garde réelles, **sans jamais en modifier l'issue**.

## User Stories

### US1 (P1) — Expliquer POURQUOI une action est admise ou refusée
Pour un outil et un principal donnés, l'opérateur obtient une **trace de décision structurée** :
les facteurs évalués **dans l'ordre** (résolution moteur → adéquation des scopes → palier de risque
→ état d'approbation), la **règle déclenchée**, le **motif lisible**, les **scopes requis vs manquants**,
et l'**issue** (`allowed` | `denied` | `blocked_awaiting_approval`). La trace est produite en
**réappelant les primitives réelles d'admission** (`resolveForExecution`, `gateForTool`, `#09`) —
**jamais** une logique parallèle qui pourrait diverger de la garde effective.

**Why P1** : c'est la finalité #02 ; sans explication fidèle, « decision engine » reste une boîte noire.

### US2 (P2) — Tracer et sceller chaque décision
Chaque trace porte l'**identifiant de corrélation**, le `missionId` éventuel, l'**issue**, la **liste
ordonnée des facteurs** (statut + code machine + motif court **assaini**) et une **empreinte de décision
SHA-256 déterministe** sur sa forme canonique (mêmes signaux → même empreinte ; facteur altéré →
empreinte différente). La trace est donc **non répudiable** et **recoupable** avec l'audit #24 (même
corrélation), sans réécrire ledit audit.

**Why P2** : « traçabilité » exige une ancre vérifiable, pas seulement un texte.

### US3 (P3) — Voie gouvernée en lecture seule + intégration sobre
Une **route gouvernée** `POST /api/{runtime,cockpit}/decision/explain` (rôle de **lecture**, `resolveAuth`
fail-closed, **jamais** d'exécution ni de mutation) renvoie la trace pour l'outil/le contexte **du propre
tenant** de l'appelant ; l'état d'approbation n'est lu que pour une mission **appartenant** à l'appelant
(autrui → facteur traité `absent`, existence non révélée). Un rendu **additif** expose le motif de
décision **dedans, pas autour** (panneau sous une action gouvernée, pas un écran de navigation nouveau).

**Why P3** : l'explication doit être consultable par un humain dans le cockpit, en lecture seule.

## Functional Requirements

- **FR-001** — L'explication vit dans un module **pur, déterministe, sans LLM ni I/O** (`src/lib/kernel/decision.ts`), conforme ADR-0001 (sauf `node:crypto` pour l'empreinte).
- **FR-002** — La trace expose les facteurs **dans un ordre canonique fixe** : `engine_resolution` → `scope` → `risk_tier` → `approval`. Chaque facteur = `{ code, status: pass|fail|n/a, reason (assaini), detail? }`.
- **FR-003** — L'issue est **fidèle à la garde réelle** : la couche de service **réappelle** `resolveForExecution` (via `validateToolExecution`) et `gateForTool`/`riskRequiresApproval` et l'état `#09` ; elle ne **réimplémente** aucune règle. Aucune divergence explication↔exécution n'est tolérée (voir SC-002).
- **FR-004** — Valeurs d'issue : `denied` si l'admission moteur échoue (`ENGINE_NOT_FOUND`/`DEPRECATED`/`BLOCKED`/`SCOPE_DENIED`) ; `blocked_awaiting_approval` si palier `high` sans approbation valide ; `allowed` sinon (low/medium auto, ou high **avec** approbation valide).
- **FR-005** — L'état d'approbation n'est considéré que pour un outil `high` **et** une mission appartenant à l'appelant ; sinon facteur `n/a`/`absent` (aucune révélation d'existence inter-tenant).
- **FR-006** — Une **empreinte de décision SHA-256** canonique (facteurs triés, bornée) est produite ; déterministe ; altération d'un facteur → empreinte différente.
- **FR-007** — Erreurs et motifs **assainis** : aucun contenu d'`args`, aucune empreinte d'arguments (`args_hash`), aucun identifiant interne `requestedBy`/`decidedBy`, aucune credential dans la trace rendue. Les scopes sont rendus par **nom** (métadonnée), jamais des secrets.
- **FR-008** — **Isolation tenant stricte** : la lecture d'approbation passe par le **propre** `auth.tenant` (`getForTenant`/`listForMission` tenant-scopé) ; mission/outil d'autrui → facteur neutre, `not_found` si la route exige une ressource d'un autre tenant.
- **FR-009** — **Moindre privilège / lecture seule** : la route exige un scope de **lecture** (`runtime:read`), **n'exécute aucun outil**, **ne mute aucun état**, **n'approuve rien**. Elle n'élargit aucun scope (principe III).
- **FR-010** — **Non-régression stricte** : l'explication ne modifie en rien l'application des gardes. `execution.ts`/`catalogue-bridge.ts`/`approval.ts`/`resolveForExecution` et `runGovernedOrchestrated`/`state-machine.ts` restent **intacts** ; #02 **lit/recoupe**, n'altère aucune issue.
- **FR-011** — Traçabilité **recoupable avec #24** : la trace porte `correlationId` (+ `missionId?`) et peut être rapprochée de l'audit de la même mission, **sans** écrire dans `kernel_mission_events` (l'audit #24 reste la source du cycle de vie).
- **FR-012** — Erreurs **assainies** (codes noyau : `unauthorized`, `forbidden`, `invalid_input`, `unavailable`) ; `store`/registre absent → échec typé fail-closed, **jamais** une « permission » supposée.

## Success Criteria

- **SC-001** — Sur un scénario donné (outil + scopes + palier + état d'approbation), la trace rend l'issue **correcte** et le **factif** (facteur déclenché + motif), facteurs dans l'ordre canonique.
- **SC-002** — **Fidélité prouvée** : pour une batterie de scénarios, l'issue **expliquée** par #02 **coïncide** avec l'`outcome` réellement observé de la voie `executeMission` (admis→dispatch, high sans approbation→`awaiting_approval`, scope manquant→déni). Aucune divergence.
- **SC-003** — L'empreinte de décision est **déterministe** (mêmes signaux → même SHA-256) et **sensible** (un changement de facteur/code → empreinte différente).
- **SC-004** — Un outil rattaché à un moteur dont l'appelant n'a pas les scopes → issue `denied`, facteur `scope` en `fail` avec `scopesMissing`. Un outil low-risk admissible → `allowed`.
- **SC-005** — Une mission `high` réelle `awaiting_approval` (approbation `pending`) → issue `blocked_awaiting_approval` ; après **approbation humaine** → issue `allowed` (reprise). Sans révélation pour un autre tenant (`n/a`).
- **SC-006** — Aucune `args`/`args_hash`/`requestedBy`/`decidedBy`/secret dans la trace JSON rendue (test d'absence de fuite).
- **SC-007** — `tsc --noEmit` EXIT 0 ; suite complète verte (non-régression #08/#09/#22/#24/LOT 17) ; preuve d'intégration **Neon réel** : explication fidèle sur `system.info` (allowed), `file.write` (blocked→approved→allowed), déni de scope, empreinte déterministe, isolation 2 tenants.

## Edge cases

- Outil inconnu du registre (aucun moteur ne le référence) → admission `denied` (`ENGINE_NOT_FOUND`-similaire), facteurs `approval`/`risk` = `n/a`.
- Palier `high` mais mission non fournie (explication « à blanc ») → facteur `approval` = `n/a` ; issue = `blocked_awaiting_approval` (on n'affirme jamais « allowed » sans preuve d'approbation).
- Approbation **expirée** (#09 `fail-closed`) → considérée comme **absente** → `blocked_awaiting_approval`, jamais `allowed`.
- Approbation **refusée** (`denied`) → issue `denied` avec facteur `approval` en `fail` (décision humaine).
- Scopes très larges (`*`) → `scope` = `pass` ; l'explication ne **confère** aucun droit (elle lit l'adéquation, ne l'élargit pas).

## Entities

- **DecisionFactor** : `{ code: "engine_resolution|scope|risk_tier|approval", status: "pass|fail|n/a", reason, detail? }`.
- **DecisionSignals** : `{ tool, correlationId, missionId?, risk?, engine?, admission: "ok"|"denied", admissionReason?, scopesRequired?, scopesMissing?, approval?: "none"|"pending"|"approved"|"denied"|"expired"|null }`.
- **DecisionTrace** : `{ tool, correlationId, missionId?, outcome: "allowed"|"denied"|"blocked_awaiting_approval", factors: DecisionFactor[], reasons: string[], traceHash }`.

## Assumptions

- La source de vérité de l'admission reste `resolveForExecution`/`validateToolExecution` (existant, PROVEN) ; #02 **explique et trace** en réappelant ces primitives, **ne réécrit** aucune règle et **n'exécute rien**.
- L'empreinte de décision est une **ancre d'explicabilité déterministe** (recoupable, non répudiable en lecture), pas une signature à clé (hors V1).
- Le cycle de vie reste la chasse gardée de #24 (`kernel_mission_events`) ; #02 expose la **raison d'admission**, ancrée sur la même `correlationId` pour recoupement, sans duplicata d'écriture.
- V1 couvre les outils du registre kernel (`file.write`, `code.execute`, `system.info`, `project.analyze`) ; les dépendances externes (SOCguard temps réel) restent consignée hors périmètre.
