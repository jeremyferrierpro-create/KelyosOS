# Feature Specification : Approbation humaine et garde d'écriture par palier de risque (moteur #09)

**Feature Branch**: `008-approval-risk-write-gating`

**Created**: 2026-10-28

**Status**: Spécifié (`/speckit.specify` exécuté ; ni plan, ni tâches, ni code, ni migration produits — l'admission ne préjuge pas de l'implémentation)

**ID registre** : P043-approval-risk-write-gating · **Type** : feature-sdd · **Statut** : Spécifié

**Input**: User description : « Lancer le cycle Spec Kit du moteur **#09 Approval/Risk Engine** à partir des décisions ratifiées. Implémenter réellement la **classification du risque** et le **portail d'approbation** des actions d'écriture sensibles sur le **véritable moteur d'exécution** (`executeMission`, seule voie où s'exécutent les outils réels comme `file.write`). Posture verrouillée **« par palier de risque »** : les outils **low/medium** poursuivent **automatiquement** (aucune régression) ; un outil **high-risk** (`file.write`) **exige une approbation humaine explicite** avant toute exécution. Machine à états verrouillée **« oui, état + reprise manuelle »** : ajouter l'état **`awaiting_approval`** et une **reprise déclenchée par un humain** (`approve` → exécution, `deny` → refus), **jamais automatique**, en préservant le **déterminisme** de tous les chemins non en attente. Approbations **durables**, **isolées par tenant**, avec **expiration fail-closed** et **aucun élargissement de scope**. Les preuves fantômes actuelles du #09 (`governor/admission.ts`, `contracts/execution-authorization.ts`, `data/approvals.ts`) **n'existent pas** et doivent être remplacées par du code réel. »

## Contexte et pourquoi maintenant

Le moteur **#09 Approval / Risk Engine** est déclaré `PROVEN / UNIT-PASSED` dans le catalogue avec une **limitation honnête** : « read-only tools prouvés, **write tools pending** ». L'audit `AUDIT-FONCTIONNEL-KELYOS-2026-10-28` confirme qu'**aucun mécanisme de validation humaine n'existe** et que les trois fichiers cités comme preuves (`governor/admission.ts`, `contracts/execution-authorization.ts`, `data/approvals.ts`) sont **fantômes** : ils ne sont pas dans le dépôt.

Le terrain réel, vérifié dans le code :

- **La voie d'exécution réelle des outils** est `executeMission` (`src/lib/kernel/execution.ts`), appelée par `/api/runtime/missions/:id/execute` et `/api/cockpit/missions/:id/execute`. C'est **elle** qui instancie le registre (`buildDefaultRegistry()`) et **exécute effectivement** l'outil — y compris `file.write`. La voie orchestrée déterministe prouvée `runGovernedOrchestrated` est **distincte** et reste **intouchée**.
- **Le modèle de risque est réel et déjà porté par le contrat d'outil** (`ToolDefinition.risk ∈ {low, medium, high}`, `readOnly`, `real`) : `project.analyze`/`system.info`/`test.sleep` = **low, readOnly** ; `code.execute`/`test.run` = **medium, readOnly** ; **`file.write` = high, `readOnly: false`, permission `mission:write` + `tool:execute`**. Sous la posture « par palier de risque », **seul `file.write`** déclenche le portail d'approbation — les paliers low/medium sont **inchangés** (non-régression).
- **La machine à états de la voie d'exécution** est `MissionState` (`src/lib/kernel/mission.ts`) : `queued | running | completed | failed | cancelled`, persistée en `kernel_missions.state varchar(20)`, **sans contrainte CHECK** — l'ajout d'`awaiting_approval` (16 caractères) est donc **additif et non destructif**. L'autorité `OrchMissionState` (`state-machine.ts`, LOT 17) est un périmètre **différent** (missions orchestrées) et n'est **pas** modifiée ici.

**Contrainte d'architecture supérieure (ADR-0001, cerveau agnostique)** : la classification de risque et la décision d'approbation sont **déterministes et serveur** — aucun appel LLM ni provider. La gouvernance (authentification, scope, isolation tenant) est **consommée telle quelle** (`resolveAuth`, `requireScope`), jamais réécrite.

**Antécédent** : aucune feature Spec Kit n'a traité le #09. La présente Feature 008 le **fonde réellement** ; elle ne réactive aucune preuve fantôme.

## User Scenarios & Testing *(mandatory)*

### User Story 1 — Classer le risque et exiger une approbation humaine pour l'écriture sensible (Priority: P1)

En tant qu'opérateur, je veux que le moteur **classe chaque appel d'outil selon son palier de risque déclaré** et **bloque l'exécution** d'un outil **high-risk** (`file.write`) **derrière une approbation humaine explicite**, tandis que les outils **low/medium** s'exécutent **automatiquement comme aujourd'hui**, afin qu'aucune écriture à effet de bord ne se produise sans consentement humain vérifiable.

**Why this priority** : c'est le cœur du #09 — la frontière d'exécution gouvernée. Sans classification + portail, `file.write` s'exécute sans contrôle humain (ce que l'audit constate comme absent).

**Independent Test** : Sur base réelle, demander l'exécution de `file.write` pour une mission `queued` valide ; vérifier que **le fichier n'est PAS écrit**, que la mission passe à **`awaiting_approval`**, et qu'une **demande d'approbation durable** (tenant, outil, empreinte des arguments, expiration) est créée. Contraste : demander `system.info` (low) et `code.execute` (medium) → exécution **immédiate**, **aucune** approbation requise, **aucune** régression.

**Acceptance Scenarios** :

1. **Given** une mission `queued` et un appel `file.write` authentifié avec les scopes requis, **When** l'exécution est tentée, **Then** l'outil **n'est pas invoqué**, la mission passe `queued → awaiting_approval`, et une **demande d'approbation** est **persistée** (tenant, `mission_id`, `tool`, empreinte d'arguments, `requested_by`, échéance), l'API renvoyant un **état non terminal honnête** (`awaiting_approval`) — jamais un faux succès d'écriture.
2. **Given** un outil **low** (`system.info`, `project.analyze`, `test.sleep`) ou **medium** (`code.execute`, `test.run`), **When** l'exécution est demandée, **Then** le comportement est **strictement identique à aujourd'hui** (exécution immédiate après `requireScope`) — **aucune** approbation, **aucun** nouvel état.
3. **Given** un outil **inconnu** ou des arguments invalides, **When** l'exécution est tentée, **Then** le **refus pré-dispatch typé** existant s'applique **avant** toute décision d'approbation (aucune mission laissée en `awaiting_approval` sur requête invalide).
4. **Given** une base indisponible/non configurée, **When** une écriture high-risk est tentée, **Then** **échec fail-closed typé** (`unavailable`) — aucune exécution, aucun enregistrement d'approbation marqué comme accordé.

---

### User Story 2 — Décider humainement (approuver / refuser) et reprendre manuellement (Priority: P2)

En tant qu'humain autorisé du **même tenant**, je veux **approuver ou refuser** une mise en attente via une interface **authentifiée, autorisée et isolée par tenant**, pour que l'outil high-risk **s'exécute réellement uniquement après approbation explicite**, et qu'un **refus** ou une **expiration** **mette fin** à la mission **sans jamais** exécuter l'outil. La reprise est **toujours déclenchée par un humain**, **jamais automatique**.

**Why this priority** : c'est la contrepartie opérable du portail ; sans décision humaine, rien ne sort jamais de `awaiting_approval`.

**Independent Test** : Créer une mise en attente pour `file.write` (US1) ; depuis le **même tenant** approuver, puis relancer l'exécution → le fichier est **réellement écrit une seule fois**. Variante refus → mission terminale, fichier **jamais** écrit. Variante expiration → approbation **refusée** et exécution **bloquée**. Variante inter-tenant : un principal d'un **autre tenant** qui soumet la bonne identité d'approbation → **`not_found`** (aucune fuite, aucune reprise).

**Acceptance Scenarios** :

1. **Given** une approbation `pending` non expirée et un humain disposant des scopes requis dans le **bon tenant**, **When** il **approuve**, **Then** l'approbation passe à `approved` (avec `decided_by`/`decided_at`), et **l'exécution ultérieure** de la même mission (même outil, mêmes arguments) **traverse la garde** et **exécute réellement** l'outil **une fois** ; la mission reprend `awaiting_approval → running` puis un état terminal honnête.
2. **Given** la même approbation, **When** l'humain **refuse**, **Then** l'approbation passe à `denied` et la mission atteint un état **terminal** (`failed`/`cancelled`) **sans que l'outil soit jamais invoqué**.
3. **Given** une approbation **expirée**, **When** une décision ou une reprise est tentée, **Then** le système est **fail-closed** : la reprise est **refusée**, l'outil **non exécuté**, et l'état converge vers un refus typé (jamais une exécution au motif d'une approbation périmée).
4. **Given** une requête de décision portant une identité d'approbation d'**un autre tenant**, **When** elle est soumise, **Then** le résultat est **`not_found`** (aucune existence révélée) et **aucun** changement d'état n'est appliqué.
5. **Given** une approbation **déjà** `approved`/`denied`, **When** une décision contraire est resoumise, **Then** la **première décision humaine fait foi** (transition interdite → `conflict`), **sans** double écriture.

---

### User Story 3 — Lier l'approbation à l'invocation exacte et ne jamais élargir la surface d'attaque (Priority: P3)

En tant qu'intégrateur, je veux que l'approbation soit **attachée à l'empreinte exacte** de l'outil et de ses arguments, et que **traverser la garde n'accorde aucun scope supplémentaire**, afin qu'une approbation pour `file.write(subpath=X)` ne puisse **pas** être rejouée pour d'autres arguments, et que la décision d'approbation **reste subordonnée** à l'authentification/scope/isolation existants.

**Why this priority** : dépend de P1/P2 ; c'est ce qui empêche le contournement (approbation générique, args modifiés après coup, élargissement de permissions).

**Independent Test** : Approuver une demande pour `file.write` avec `subpath=A` ; tenter de relancer l'exécution avec `subpath=B` (ou des arguments modifiés) → la garde **refuse** (empreinte différente) et **aucune** exécution n'a lieu. Vérifier que l'absence de scope adéquat au moment de la reprise **bloque** malgré une approbation valide (l'approbation n'élargit pas les permissions).

**Acceptance Scenarios** :

1. **Given** une approbation `approved` liée à l'empreinte `(tool, args_hash)` d'une invocation, **When** la mission est relancée avec **les mêmes** outil et arguments, **Then** la garde se lève ; **When** les arguments **differents** sont soumis, **Then** l'empreinte ne correspond **pas** et l'exécution **reste bloquée** (nouvelle approbation requise).
2. **Given** une approbation valide mais un principal **sans** les scopes `mission:write`/`tool:execute`, **When** la reprise est tentée, **Then** l'appel est **refusé par le contrôle de scope** pré-existant — l'approbation **n'élargit jamais** les autorisations.
3. **Given** la voie déterministe prouvée `runGovernedOrchestrated`, **When** la Feature 008 est active, **Then** elle **reste inchangée et déterministe** (aucune régression ; le portail ne s'applique qu'à la voie d'exécution réelle `executeMission`).

---

### Edge Cases

- **Reprise sans redémarrage automatique** : rien ne fait sortir une mission de `awaiting_approval` sans une **action humaine explicite** (aucun timer, aucun poller, aucun worker automatique).
- **Arguments non sérialisables / volumineux** : l'empreinte porte sur une **forme canonique et bornée** des arguments ; à défaut de canonicalisation fiable, la demande est **refusée** (fail-closed) plutôt qu'approuvée sur une empreinte ambiguë.
- **Concurrence de décision** : deux décisions simultanées sur la même approbation → **une seule** fait foi (CAS/transition interdite sur la seconde → `conflict`), **jamais** deux exécutions.
- **Mission déjà terminale** : approbation/reprise sur mission `completed`/`failed`/`cancelled` → `conflict` (aucune resurrection).
- **Empreinte d'arguments qui change entre demande et reprise** (ex. `createOnly` modifié) : la garde **ne se lève pas** ; nouvelle approbation nécessaire.
- **Base non configurée** (`defaultStore()`/`defaultMissionStore()` null) : `unavailable` fail-closed ; aucune approbation créée ni accordée.
- **Charge/duplication** : une même `(mission, outil, args_hash, pending)` ne produit qu'**une seule** demande d'approbation en attente (contrainte d'unicité) — pas d'accumulation.
- **Environnement** : port de dev 3777 non tué ; pas de `next build` concurrent d'un `dev` actif.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001** : Le système DOIT **classer chaque invocation d'outil** à partir du **palier de risque déclaré** du contrat d'outil (`ToolDefinition.risk`) et décider de façon **déterministe** : **low/medium → poursuite automatique** (comportement actuel inchangé) ; **high → approbation humaine requise** avant toute exécution.
- **FR-002** : Le portail d'approbation DOIT s'appliquer sur la **voie d'exécution réelle** (`executeMission`) et **empêcher l'invocation de l'outil high-risk tant qu'aucune approbation humaine valide n'existe** ; l'API DOIT retourner un **état non terminal honnête** (`awaiting_approval`), **jamais** un faux succès.
- **FR-003** : La machine à états de la voie d'exécution (`MissionState`) DOIT être **étendue de façon additive** par l'état **`awaiting_approval`**, avec transitions explicites `queued → awaiting_approval` (garde), `awaiting_approval → running` (reprise après approbation humaine) et `awaiting_approval → {failed|cancelled}` (refus/expiration) ; les **états terminaux existants restent immuables** et **aucune transition existante n'est modifiée**.
- **FR-004** : Toute approbation DOIT être **persistée durablement** dans une **table dédiée additive** (`kernel_mission_approvals`), portant : **`tenant_id` obligatoire**, `mission_id`, `tool`, **empreinte d'arguments** (`args_hash`), **niveau de risque**, `status ∈ {pending, approved, denied, expired}`, `requested_by`, `decided_by`, `decided_at`, **`expires_at`**.
- **FR-005** : La **décision** (approuver/refuser) DOIT être **explicitement déclenchée par un humain** authentifié et autorisé ; le système NE DOIT **jamais** approuver, refuser ni reprendre **automatiquement** (aucun timer/worker/poller de reprise).
- **FR-006** : La décision DOIT être **strictement isolée par tenant** : une décision ou reprise visant une approbation d'un **autre tenant** est **`not_found`** (aucune existence ni champ révélé), **sans** changement d'état.
- **FR-007** : L'approbation DOIT être **liée à l'empreinte exacte** `(tool, args_hash)` de l'invocation ; la garde **ne se lève que** pour cette invocation ; des **arguments différents** après approbation **requièrent une nouvelle approbation**.
- **FR-008** : Traverser la garde NE DOIT **jamais élargir** les scopes/autorisations : le contrôle `requireScope(...)` pré-existant reste **la seule frontière** d'exécution à la reprise comme à la demande.
- **FR-009** : Les approbations DOIVENT **expirer** : à/au-delà de `expires_at`, le système est **fail-closed** (reprise refusée, outil non exécuté, décision sur approbation expirée refusée).
- **FR-010** : La **première décision humaine fait foi** : une approbation `approved`/`denied` est **immuable** ; toute décision contraire est `conflict` (aucune double exécution, aucune resurrection de mission terminale).
- **FR-011** : Toute **indisponibilité** (base non configurée/indisponible) DOIT produire un **échec typé fail-closed** (`unavailable`) ; le système NE DOIT **ni** créer d'approbation fantôme marquée accordée, **ni** exécuter l'outil, **ni** prétendre à un succès.
- **FR-012** : L'implémentation DOIT rester **additive et non régressive** : les outils **low/medium** gardent un comportement **identique** ; la voie cockpit déterministe `runGovernedOrchestrated` et l'autorité `OrchMissionState` (`state-machine.ts`) **ne sont pas modifiées** ; les tests existants de l'exécution (`execution.test.ts`, `operator.test.ts`, `lot17-reliability.test.ts`) **ne doivent pas** régresser.
- **FR-013** : Le magasin d'approbations DOIT être créé par une **migration strictement additive** (`0014_mission_approvals.sql`) **sans altérer** aucune table existante ; `kernel_missions.state` (varchar(20), sans CHECK) accueille `awaiting_approval` **sans migration destructrice**.
- **FR-014** : Toute exposition issue du portail DOIT préserver l'**isolation tenant** et le **scope** (principe III) et **ne révéler ni** secret, **ni** détail interne d'erreur non assaini (principe IV) ; le résultat d'API est **assaini** (identifiants, statut, empreinte — pas de contenu sensible d'autrui).

### Key Entities

- **Décision de risque (Risk Gate)** : fonction déterministe `{palier de risque de l'outil} → {auto | require_approval}` ; cœur #09 « risk classification / admission ».
- **Empreinte d'invocation (args_hash)** : condensé canonique et borné de `(tool, args)` liant une approbation à **exactement** une invocation.
- **Approbation (Approval)** : enregistrement durable tenant-scopé `{mission, tool, args_hash, risk, status, requested_by, decided_by, decided_at, expires_at}` ; cycle `pending → approved|denied|expired`.
- **État `awaiting_approval`** : état **non terminal** de la voie d'exécution indiquant qu'une écriture sensible attend une décision humaine ; jamais franchi sans action humaine.
- **Demande de décision (Decision Request)** : entrée humaine `approve|deny` authentifiée/autorisée/tenant-isolée, **fail-closed** sur expiration et sur divergence d'empreinte.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001** : Sur base réelle, une demande `file.write` produit **0 écriture effective** tant qu'aucune approbation humaine n'existe, et place la mission en **`awaiting_approval`** avec **1** demande d'approbation persistée (tenant/outil/empreinte/échéance observables).
- **SC-002** : Pour les outils **low/medium**, **0** changement comportemental : exécution **immédiate**, **0** mise en attente, suite de tests d'exécution existante **100 % verte** (non-régression mesurée).
- **SC-003** : Après **approbation humaine**, la même invocation `file.write` est **exécutée réellement une seule fois** ; après **refus** ou **expiration**, l'outil est exécuté **0 fois**.
- **SC-004** : **0** décision/reprise inter-tenant n'aboutit (résultat `not_found`, aucun état modifié) ; **0** approbation liée à une empreinte ne couvre une invocation aux **arguments différents**.
- **SC-005** : **0** reprise automatique : en l'absence d'action humaine, toute mission `awaiting_approval` y demeure (aucun timer/worker) — vérifié par test dédié.
- **SC-006** : **0** élargissement de scope : la reprise avec principal insuffisant est **refusée** par `requireScope` malgré une approbation valide.
- **SC-007** : **Aucune régression** de `runGovernedOrchestrated`/`state-machine.ts` (non modifiés) ; les suites `execution`/`operator`/`lot17` restent vertes ; `tsc --noEmit` = 0.

## Assumptions

- **Posture verrouillée** : « **par palier de risque** » — `low`/`medium` automatiques, **`high`** → approbation humaine. Le seul outil `high` réel du registre est `file.write` ; la règle reste **générique** (fondée sur `risk`, non sur une liste d'ids codée en dur).
- **Machine verrouillée** : « **oui, état + reprise manuelle** » — ajout d'`awaiting_approval` à `MissionState` + reprise **humaine** uniquement ; `OrchMissionState` (LOT 17) et `runGovernedOrchestrated` **non touchés**.
- **Portée #09** : portail d'écritures sensibles sur la **voie d'exécution réelle**. L'**enrichissement d'explicabilité/traçabilité** de la décision relève du **#02 Decision Engine** (feature suivante), **hors périmètre** ici (seules les données nécessaires à la décision/piste d'audit sont portées).
- **Valeurs V1 par défaut, configurables** : expiration d'approbation **15 min** ; empreinte = **SHA-256** sur forme canonique bornée des arguments (taille d'entrée plafonnée) ; ces valeurs sont des hypothèses documentées, validées par les tests, non des vérités métier.
- **Réutilisation gouvernée** : `resolveAuth`/`requireScope`/`defaultStore`/`defaultMissionStore`/`runGuarded`/`KernelError` sont **consommés tels quels** ; la feature **ajoute** classification + approbation + état, n'en réécrit aucun.
- **Hors périmètre V1** : UI de file d'approbation (au-delà des routes gouvernées), politique multi-signataires, seuils de risque dynamiques par contenu d'argument, rôles distincts demandeur/approbateur (V1 : même tenant + scopes requis), et **toute modification de `runGovernedOrchestrated`**.
- **Dépendance consignée** : la Feature 006 (planner/`local-llm`) est **non committée** dans l'arbre de travail ; #09 **n'en dépend pas** directement (voie `executeMission` indépendante du planner), mais cohabite dans le même arbre non committé.
- **Environnement** : port de dev 3777 non tué ; pas de `next build` concurrent d'un `dev` actif. **Aucun commit/push** sans demande explicite (principe VII) ; `.env` jamais lu.
