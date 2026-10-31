# Feature Specification : Réveil borné — le système remonte de lui-même une échéance ou un blocage, sans jamais exécuter à ma place (moteurs `#27` Notification/Event + `#8` Proactive Engine)

**Feature Branch**: `021-reveil-proactif-notifications`
**Created**: 2026-10-29
**Status**: spécifiée — voir `specs/REGISTRE.md` § P056
**Input**: User description : « Moteurs `#27 notification-event` et `#8 proactive-engine` — le cockpit doit **remonter de lui-même** une échéance qui approche ou un blocage qui attend une décision humaine. Le réveil est **borné** (horizon, sources, plafond annoncés), **dérivé de l'existant** (aucune seconde source de vérité), et **n'exécute rien** : il signale, l'humain décide. »
**Déclencheur** : chaîne de dépendances G5 (`docs/kelyos-transformation/PLAN-IMPLEMENTATION-GLOBAL.md` §4), critère d'acceptation « réveil borné prouvé en vif, aucune exécution automatique ». `docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` **D7** consigne « moteurs absents à **construire** : Proactive (#8), Notification/Event (#27), Mail (#18) ». Les deux moteurs sont les **deux seuls** encore `SANS preuve exacte` dans l'inventaire mesuré (`scripts/audit-catalogue-evidence.ts` : « moteurs SANS preuve exacte : 2 (#8 proactive-engine, #18 mail-integrations) »).

## Contexte et terrain mesuré (2026-10-29)

| Mesure | Valeur constatée |
|--------|------------------|
| Catalogue `#27 notification-event` | `implementationStatus: "PLANNED"`, `validationStatus: "MISSING"`, `permissions: []`, `resourceRequirements: ["scheduler infrastructure"]`, `errorContract: ["not_implemented", "delivery_failed"]`. Preuves déclarées : le centre de notifications **client** et « aucun scheduler, aucune table de déclencheurs dans ce dépôt (mesuré feature 017) » |
| Catalogue `#8 proactive-engine` | `PLANNED` / `MISSING`, `evidence: []`, `permissions: []`. Contrats déclarés : entrée `TriggerEvent` = « condition + seuil temporel », sortie `ProactiveAction` = « action suggérée + urgence » — **cette spec implémente exactement ces deux contrats** |
| Tables de notification | **aucune** : les 28 `pgTable(` de `src/lib/db/schema.ts` ont été listés — aucune table de déclencheurs, de canaux ni de notifications |
| Scheduler serveur | **aucun**. Les 6 `setInterval(` mesurés du dépôt sont **tous côté client** : `Dashboard.tsx:76` (sparkline factice), `Dashboard.tsx:373` et `:511` (poll de missions, 3 s), `useSession.ts:72` (rafraîchissement de session), `MenuBar.tsx:17` et `DesktopWidgets.tsx:21` (horloges). `src/instrumentation.ts` n'exécute que **3 passes de réconciliation** au démarrage (conservatrices, aucune relance) |
| Centre de notifications actuel | `src/components/os/Notifications.tsx` (124 lignes) + `Notif`/`notifs`/`notify`/`dismissNotif`/`clearNotifs` dans `src/store/useOS.ts:22-29,122,226-235`. **En mémoire uniquement** : le `partialize` de `persist` (ligne 243) ne conserve **que** `settings` — un rafraîchissement d'écran efface tout |
| Producteurs de ces toasts | **7** sites, tous liés à une action de l'opérateur : 4 dans `useKelyos.ts` (950, 1021, 1286, 1467 — fin de mission/exécution) et 3 dans `Settings.tsx` (182, 192, 198 — clé API). **Aucun** producteur ne lit l'état de la base : rien ne « remonte » une échéance |
| Données d'échéance **réellement en base** | `erp_documents.due_on` (`date`, feature 018) · `prd_deliverables.due_on` (`date`, feature 019) · `prd_deliverables.state` inclut **`blocked`** · `crm_deals.expected_close_date` (`date`, feature 016) · `kernel_missions.state` inclut **`awaiting_approval`** (`mission.ts:25-33`) · `kernel_mission_approvals.status = pending` avec **`expires_at`** (0014) · `kernel_orchestrated_missions.state` inclut **`blocked`** et **`timed_out`** (`schema.ts:396`) |
| Lectures déjà gouvernées réutilisables | `listDocuments(tenantId, limit, filter)` + `deriveDocumentState(doc, todayIso)` (`erp/repository.ts:222,849`) · `listProjects(tenantId, limit)` (`projects/repository.ts:45`) + `listDeliverables(tenantId, projectId, limit)` + `deriveDeliverableState` (`production/repository.ts:143,573`) · `MissionStore.listForTenant(tenantId, limit)` (`kernel/missionstore.ts:125`) · `ApprovalStore.listForMission(tenantId, missionId)` (`kernel/approvalstore.ts:304`) · `listOrchestratedMissions(tenantId, limit)` (`kernel/orchestrated-store.ts:416`) · `listDeals(tenantId, limit, stage?)` (`crm/repository.ts:318`) |
| Arithmétique d'échéance **déjà écrite et prouvée** | `src/lib/erp/schedule.ts` : `settlementOf`, `isOverdue`, `overdueDays`, `daysBetween`, `todayIsoUtc` — **135 lignes pures**, testées, déjà éprouvées en vif (018). Ce feature **les rappelle** et n'en **réécrit** aucune |
| Portées (`SCOPE`, `kernel/types.ts:56-83`) | 14 portées déclarées ; **aucune** portée `notification:*`. Les portées de domaine (`crm:*`, `erp:*`, `production:*`) ne sont accordées **ni** à `DEMO_SCOPES` (`session.ts:39`, verrouillé par `session.test.ts:170`) **ni** à `OWNER_SCOPES` (`api/auth/register/route.ts:34`, verrouillé par `register/route.test.ts:153`) |
| Groupes de routes `src/app/api` | **20** ; aucun `notifications` |
| Migration nécessaire | **une seule, additive** : la table des notifications. Rien d'autre ne se crée : les sources sont déjà en base (0014/0016/0017/0018/0019) |

## User Scenarios

### US1 — Le cockpit me signale de lui-même ce qui est dû ou bloqué (P1)

1. **Given** une facture émise dont l'échéance est passée, **When** l'opérateur ouvre le centre de notifications, **Then** une notification **en retard** apparaît, avec le **nombre de jours** lu et le numéro du document — dérivée de `due_on` et du jour du jour, jamais saisie à la main.
2. **Given** un livrable dont `due_on` tombe dans l'horizon, **When** je relis mes notifications, **Then** il est signalé « à venir », distinctement du « en retard ».
3. **Given** une mission `awaiting_approval`, **When** je regarde le centre, **Then** le système me dit qu'**une décision humaine est en attente** — c'est le blocage le plus réel du dépôt, et il est aujourd'hui **invisible** hors de l'écran qui l'a provoqué.
4. **Given** aucune donnée d'échéance ni de blocage, **When** je scanne, **Then** la réponse dit **zéro signal** : une coquille vide n'est pas un moteur.

### US2 — Le réveil est borné et dit ses bornes (P1)

1. **Given** un scan, **When** il rend sa réponse, **Then** il nomme son **horizon** (jours), ses **sources lues**, ses **sources non lues avec le motif**, et le **plafond** appliqué.
2. **Given** un tenant dont la production dépasse le plafond, **When** le scan se termine, **Then** la réponse porte `truncated: true` **et** le nombre réellement lu — un décompte amputé et tu est un faux chiffre (§11.3 du mandat).
3. **Given** un scan, **When** il est relancé deux fois de suite sur les mêmes lignes, **Then** la seconde création est **zéro** : la redite d'une même alerte n'est pas de la vigilance, c'est du bruit.

### US3 — Signaler n'est pas exécuter (P1)

1. **Given** n'importe quel signal, **When** le scan tourne, **Then** **aucune** mission, **aucun** événement de mission, **aucune** approbation ne sont créés — vérifié par comptage **avant/après** sur la base réelle.
2. **Given** une notification « décision en attente », **When** je la lis, **Then** elle me **mène** à la décision ; elle ne la **prend** pas. Aucune voie de ce feature n'approuve, ne relance ni ne ré-exécute.
3. **Given** la gouvernance en vigueur (« pas de relance automatique »), **When** une demande expire, **Then** le signal le dit **expirée** et s'arrête là.

### US4 — Une notification est un fait persisté, pas un souvenir d'onglet (P1)

1. **Given** une alerte créée, **When** je rafraîchis l'écran ou change d'onglet, **Then** elle est **toujours là** (lecture relue de la base) — ce que le store `useOS` actuel ne peut pas promettre (`partialize` ne persiste que `settings`).
2. **Given** une alerte marquée lue ou écartée, **When** un nouveau scan passe, **Then** elle ne revient **pas** : l'état humain est plus fort que la dérivation.
3. **Given** la situation de départ change (facture soldée, livrable fait), **When** je relis, **Then** l'alerte **non écartée** qui n'a plus d'objet est **révoquée** par le scan, avec la mention de la révocation — une alerte éternelle sur un fait clos est un mensonge persistant.

### US5 — Une frontière non accordée n'est pas franchie (P1)

1. **Given** un principal sans `erp:read`, **When** il scanne, **Then** la source ERP est **déclarée non lue** (`skippedSources`) et **aucune** notification de facture n'apparaît : lire des notifications ne donne pas le droit de lire la facturation.
2. **Given** deux tenants, **When** chacun liste et marque ses alertes, **Then** aucun ne voit ni ne modifie celles de l'autre (`404`/liste vide, jamais un message distinctif).
3. **Given** un `tenantId` fourni par le client, **When** la route le reçoit, **Then** il est **ignoré** : le tenant vient de la session (`mustParse` + `resolveAuth`).

### US6 — Ce qui est affiché a été lu (P1)

1. **Given** une notification rendue à l'écran, **When** je l'inspecte, **Then** son contenu vient des **champs relus** de la ligne source (numéro de document, titre du livrable, état de la mission) — aucun texte inventé par l'écran.
2. **Given** une notification dont la ligne source n'existe plus, **When** je la relis, **Then** l'écran dit **la révocation ou l'absence**, pas un libellé recomposé de mémoire.
3. **Given** la base indisponible, **When** je scanne, **Then** `503 unavailable` — une erreur de relevé n'est pas un « rien à signaler ».

## Edge Cases

- **Jour qui change** : un signal daté (retard de N jours) est recalculé au scan, jamais stocké figé — `as_of` porte le jour du jugement et l'écran le dit.
- **Montant et données sensibles** : une notification ne porte **aucun** contenu de document, aucune clé, aucun e-mail — un numéro, un libellé, un nombre de jours.
- **`due_on` NULL** : pas d'échéance, donc aucun signal (et non « aujourd'hui »).
- **Date illisible** : la source pure **refuse** de dériver et le compteur des lignes **non dérivables** est rendu — une date invalide ne devient pas un retard.
- **Scanneurs simultanés** : la clé de déduplication est **unique par tenant tant que l'alerte est
  vivante** en base (index partiel, voir Entités) ; deux scans concurrents ne créent pas deux
  alertes (vérifié par `ON CONFLICT DO NOTHING` + comptage).
- **Suppression de la ligne source** : `ON DELETE` en cascade sur le tenant ; pour une suppression de document, le scan suivant **révoque** l'alerte orpheline.
- **Principal sans `notification:write`** : `403` au scan, la liste reste lisible s'il a `notification:read`.
- **Passerelle horaire** : toutes les échéances se jugent en **UTC** (`todayIsoUtc`), le fuseau du navigateur n'entre nulle part.
- **Plusieurs milliers de lignes** : plafonds par source et global annoncés ; le scan ne « compresse » pas un dépassement en silence.

## Requirements

### Fonctionnelles

- **FR-001** Toute notification est **dérivée** de lignes existantes (ERP, production, missions, approbations, orchestrées, CRM) par des **lectures déjà gouvernées** ; aucune colonne métier nouvelle n'est écrite par ce feature.
- **FR-002** Le module de dérivation est **PUR** (aucun I/O, aucune date système : le `todayIso` et le `now` lui sont injectés), conformément à ADR-0001 et au patron des cinq étages.
- **FR-003** L'arithmétique de retard **rappelle** `src/lib/erp/schedule.ts` (`isOverdue`, `overdueDays`, `settlementOf`, `daysBetween`) et la logique d'espace de `production/repository.ts` ; **réécrire** un calcul de retard existant est un défaut.
- **FR-004** Les contrats du catalogue sont respectés à la lettre : entrée = condition + seuil temporel (`TriggerEvent`), sortie = action suggérée + urgence (`ProactiveAction`).
- **FR-005** Chaque signal porte une **clé de déduplication** stable, unique par tenant **pour les
  alertes vivantes** (index partiel `WHERE revoked_at IS NULL` — mesure faite : une unicité totale
  interdirait à jamais de re-signaler un objet refermé puis rouvert) ; un scan répété sur le même
  état crée **zéro** alerte.
- **FR-006** Les bornes sont **une seule source** (module `limits.ts`) et **annoncées** dans la réponse : horizon (1 j minimum, défaut 7 j, max 30 j), lignes par source (max 50), signaux par scan (max 100), espaces traversés (max 20), demandes d'approbation relues (max 20), alertes vivantes jugées pour révocation (max 200). Une valeur hors borne est un **refus typé**, jamais une réduction silencieuse.
- **FR-007** Un scan **ne crée, ne modifie ni ne déclenche** rien d'exécutable : aucune écriture dans `kernel_missions`, `kernel_mission_events`, `kernel_mission_approvals`, `kernel_orchestrated_missions`.
- **FR-008** Le cycle de vie d'une alerte est **persisté** : `created → read → dismissed`, plus `revoked` quand l'objet disparaît ou se résout ; transitions **interdites** refusées et rendues telles quelles.
- **FR-009** Une alerte lue ou écartée ne reparaît **pas** au scan suivant ; une alerte dont l'objet est clos est **révoquée**, pas effacée en silence.
- **FR-010** La source non lue est **dite** : `skippedSources[{ source, reason }]` — portées absentes, domaine indisponible, plafond atteint.
- **FR-011** Les portées `notification:read` / `notification:write` sont **nouvelles, serveur-seules**, et exigées sur la route ; les accorder au compte démonstration et au premier compte enregistré est une **décision écrite** (voir Décisions), pas une déduction du client.
- **FR-012** Une lecture d'un autre tenant répond exactement ce que répondrait une absence (`404`/liste vide) ; le `tenantId` client est ignoré.
- **FR-013** L'intégration écran est **additive** : le centre de notifications **existant** (`src/components/os/Notifications.tsx`) reçoit une section « serveur » au-dessus des toasts locaux, étiquetée ; **aucune `AppId` nouvelle, aucun nouveau thème, aucune fenêtre nouvelle**.
- **FR-014** Les deux origines restent **distinctes à l'écran** : alertes **dérivées du serveur** (persistées) vs toasts **locaux de session** (mémoire) — jamais fusionnés sous un seul libellé.
- **FR-015** Aucun contenu sensible dans une notification : numéro/libellé/état/nombre de jours, **jamais** un corps de document, une adresse, une clé.
- **FR-016** Toute erreur de tracé (base absente, lecture en échec) est un **échec typé** (`unavailable`, `internal`) rendu tel quel ; un scan qui n'a pas pu lire ne rend **pas** « rien à signaler ».
- **FR-017** La preuve est **live** : `scripts/verify-notifications-live.ts`, tenants éphémères sur **Neon réel**, assertions étiquetées T-A→T-…, **résidu zéro compté**.

### Non fonctionnelles

- **NFR-001** Aucune dépendance externe (aucun fournisseur de messagerie, aucun service de push) : `delivery_failed` reste **non exercé** et la limitation est écrite, pas simulée.
- **NFR-002** Coût d'un scan borné et mesurable : **une lecture par source**, plus **une lecture par espace de travail traversé** pour les livrables (`listDeliverables` est scopée sur le projet, mesure `production/repository.ts:143`), plus **une lecture par mission en attente** pour les approbations (`listForMission` est scopée sur la mission, mesure `approvalstore.ts:304`), plus **une lecture du stock d'alertes vivantes** pour juger les révocations. Bornes effectives : 6 sources, 20 espaces, 20 missions en attente, 200 alertes vivantes, 50 lignes par lecture, 100 signaux par scan.
  **UNE MESURE A CORRIGÉ L'ÉCRITURE INITIALE** : elle disait « au plus 6 lectures de domaine », ce que les signatures réellement en base ne permettent pas — les deux seules lectures existantes des livrables et des approbations sont **par projet** et **par mission**. Plutôt que d'ajouter une lecture tenant-wide au magasin du noyau (objet d'une autre unité, et la FR-001 dit de rappeler les lectures gouvernées), le budget est exprimé sur les **bornes réellement appliquées** et toute traversée au-delà d'une borne est **dite tronquée**, donc sans révocation jugée sur la source.
- **NFR-003** La suite existante ne peut pas rougir : socle **1669 tests / 0 échec** à l'ouverture du feature.
- **NFR-004** Une écriture par alerte nouvelle, rafraîchie ou éteinte : le pilote `neon-http` n'a **aucun** `db.transaction(` (mesuré, 0 occurrence dans `src`), donc chaque instruction tient en UNE requête et l'idempotence est arbitrée par l'index unique partiel de la base, pas par une séquence côté application.

## Entités

**Une seule table nouvelle**, additive (`0020_notifications.sql`) :

`kernel_notifications` — `id` (uuid, PK) · `tenant_id` (FK `kernel_tenants`, `ON DELETE CASCADE`, NOT NULL) · `principal_id` (uuid NOT NULL, destinataire résolu serveur ; propriété tenue en base par la **FK composite** `(tenant_id, principal_id) → kernel_principals(tenant_id, id) ON DELETE CASCADE`, cible couverte par l'index unique additif `kernel_principals_tenant_id_unique`) · `kind` (varchar 40, NOT NULL, CHECK sur liste fermée) · `dedupe_key` (varchar 160, NOT NULL) · `title` (varchar 200, CHECK `char_length BETWEEN 1 AND 200`) · `body` (text, CHECK `IS NULL OR char_length BETWEEN 1 AND 500`) · `severity` (`info|warning|urgent`, CHECK) · `entity_kind` (`document|deliverable|mission|approval|orchestrated|deal`, CHECK) · `entity_id` (uuid NOT NULL, **sans FK** : six natures ne partagent pas une cible) · `project_id` (uuid NULL, FK composite `kernel_projects`, **`ON DELETE SET NULL (project_id)`**, deep-link) · `as_of` (`date` NOT NULL — le jour où le retard a été jugé) · `created_at` / `read_at` / `dismissed_at` / `revoked_at` (timestamps NULLables, plus un CHECK de cycle : `dismissed_at IS NULL OR read_at IS NULL OR dismissed_at >= read_at`) · index `(tenant_id, created_at desc)`, `(tenant_id, principal_id, read_at) WHERE revoked_at IS NULL`, `(tenant_id, entity_kind, entity_id)`.

**DEUX MESURES ONT CORRIGÉ L'ÉCRITURE INITIALE** (consignées ici parce que la spec est
l'autorité, pas le journal) :

1. `dedupe_key` n'est **pas** `UNIQUE par tenant` au sens strict : l'unicité porte sur les
   alertes **vivantes** seulement, par un **index unique partiel** `(tenant_id, dedupe_key)
   WHERE revoked_at IS NULL`. Une contrainte totale ferait de toute révocation une
   interdiction perpétuelle de re-signaler un objet refermé puis rouvert. Et cette
   unicité partielle **n'est pas exprimable en `CONSTRAINT … UNIQUE (…) WHERE`** : posée
   telle quelle sur le cluster, la base répond `42601 syntax error at or near "WHERE"`.
   Seul un index accepte le prédicat — éprouvé en base par `scripts/apply-0020.mjs`
   (doublon vivant refusé `23505`, clé libérée après révocation : 2 lignes).
2. `ON DELETE SET NULL` **brut** sur la FK composite du deep-link cassait la suppression
   d'un espace de travail : l'action non qualifiée met NULL sur **toutes** les colonnes
   références, `tenant_id` compris, et échoue en `23502` (mesure `scripts/tmp-probe-pg.mjs`,
   sonde A, cluster PostgreSQL 18.6). Le défaut aurait rétrogradé une capacité déjà
   `PROVEN-LIVE` (P049). La forme correcte, `ON DELETE SET NULL (project_id)` (PostgreSQL 15+),
   est vérifiée **comportementalement** en 0020 : notification laissée en vie, tenant intact, lien
   nullifié.

`kind` (liste fermée, une seule source : `signals.ts`) : `invoice_overdue`, `invoice_due_soon`, `deliverable_overdue`, `deliverable_due_soon`, `deliverable_blocked`, `approval_pending`, `approval_expiring`, `mission_awaiting_approval`, `orchestrated_blocked`, `orchestrated_timed_out`, `deal_expected_close`.

**Aucune autre entité** : pas de canal, pas d'abonnement, pas de règle éditable — une règle éditable serait une seconde autorité sur un état que le noyau possède déjà.

## Architecture (cinq étages, patron en vigueur)

```
src/lib/notifications/limits.ts   → bornes et liste fermée des kinds (une seule source)
src/lib/notifications/signals.ts  → PUR : lignes lues + todayIso + now → ProactiveAction[] (clé, sévérité, urgence, action suggérée)
src/lib/notifications/state.ts    → PUR : cycle created → read → dismissed → revoked ; transitions interdites typées
src/lib/notifications/repository.ts → dépôt tenant-first : lit les sources PAR LES LECTURES EXISTANTES, insère ON CONFLICT DO NOTHING,
                                       révoque les alertes sans objet, compte ce qui a été lu/créé/ignoré
src/app/api/notifications/route.ts  → GET (liste, `notification:read`) + POST (scan, `notification:write`) : baseContext → runGuarded
                                       → assertTrustedOrigin → resolveAuth → requireScope → mustParse ; aucune exécution, aucune décision
src/app/api/notifications/[id]/route.ts → PATCH (`notification:write`) : les deux gestes humains sur UNE alerte, `read` | `dismiss`.
                                       AJOUTÉE PAR MESURE, PAS PAR PLAN : sans elle, FR-009/SC-004 n'étaient atteignables que par un script.
                                       `DELETE` et `PUT` n'existent pas : ce feature n'efface rien et rien ici n'est éditable par un client.
src/lib/notifications/notifications-input.ts → schémas de contrat (scan, geste) + verbes déclarés ; les bornes d'horizon restent jugées
                                       par `resolveHorizonDays` — un contrat qui les redirait serait une seconde autorité
src/lib/notificationClient.ts     → PUR : enveloppe, parseurs fail-fermés, projection assainie, aucune matière secrète
src/components/os/Notifications.tsx → ADDITIF : section « serveur » (scan, liste, lu/écarté, bornes dites) au-dessus des toasts locaux
src/lib/kernel/types.ts + session.ts + auth/register/route.ts → portées nouvelles et grants serveur (décision écrite)
```

## Success Criteria

- **SC-001** Un signal réellement dérivé : sur Neon réel, une facture à échéance passée produit `invoice_overdue` avec le **nombre de jours lu**, et ce nombre est égal à `overdueDays(...)` rappelée par le test (pas recodée).
- **SC-002** **Zéro exécution** : comptages `kernel_missions`, `kernel_mission_events`, `kernel_mission_approvals`, `kernel_orchestrated_missions` **identiques avant et après** un scan complet.
- **SC-003** **Zéro redite** : second scan sur le même état → `created = 0`, total inchangé, y compris en deux appels concurrents.
- **SC-004** **Naissance, mort et réversibilité** : création persistée ; `read`/`dismiss` survivent à une relecture ; l'objet clos fait naître `revoked_at`, pas une alerte éternelle.
- **SC-005** **Isolation** : cross-tenant → liste vide et `404` sur les actions ; `tenantId` client ignoré (prouvé par la valeur persistée).
- **SC-006** **Portées** : sans `erp:read`, la source ERP est **dite** non lue et **aucune** notification de facture n'existe pour ce principal.
- **SC-007** **Bornes dites** : plafond atteint → `truncated: true` + comptages rendus ; horizon hors borne → `400`.
- **SC-008** **Porte de qualité** : `tsc --noEmit` EXIT 0, suite complète **0 échec**, eslint 0 erreur sur les fichiers livrés, `evidence.test.ts` **0 violation**, catalogue `#8` et `#27` relevés sur **preuves exactes**.

## Décisions (arbitrage D7, écrit avant plan)

1. **Le réveil est à la demande bornée, pas planifié.** `resourceRequirements: ["scheduler infrastructure"]` est **contredit par la mesure** : aucun scheduler serveur n'existe dans ce dépôt (les 6 temporisations sont côté client) et `instrumentation.ts` ne fait que réconcilier. Poser un cron reviendrait à déclarer une dépendance d'infrastructure comme acquise. Le scan est donc **déclenché** (ouverture du centre, bouton « Réveiller », preuve live), **borné** (horizon, plafonds), et **idempotent** — le résultat est le même qu'il tourne à 8 h ou à 20 h, parce qu'il est recalculé à partir de l'état lu.
2. **Le retard n'est pas stocké, il est dérivé** — règle déjà écrite et prouvée dans `erp/schedule.ts:5-12` : stocker une dérive temporelle produit une écriture qui ment le lendemain. La notification persiste **le fait d'avoir signalé** (clé, destinataire, `as_of`, cycle de vie), jamais le chiffre comme vérité : le scan suivant recalcule et **révoque** ce qui n'a plus d'objet.
3. **Une portée `notification:*` nouvelle, accordée serveur-seule.** Sans elle, la capacité serait **inatteignable depuis ARIA** (§11.3). Elle est ajoutée à `DEMO_SCOPES`, `OWNER_SCOPES` et `DEFAULT_REAL_USER_SCOPES` (lecture seule) **par le code serveur uniquement**, et les **trois** tests qui **épinglent** ces listes (`session.test.ts:173`, `register/route.test.ts:153`, `provision-operator.test.ts:132`) sont mis à jour **dans la même décision de code**, plus une **épingle du module réel** dans `session-lifecycle.test.ts` — la copie mockée ne prouvant rien. Un élargissement de portée caché dans un test muet est exactement ce que la gouvernance interdit.
4. **Lire des notifications ne donne pas le droit de lire un domaine.** Chaque source n'est scannée **que** si le principal porte la portée de lecture de ce domaine ; sinon la source est **dite** non lue. C'est ce qui empêche une centrale de notifications de devenir une porte dérobée vers la facturation d'un tenant.
5. **Pas de destination hors écran.** `delivery_failed` reste à l'état de contrat **non exercé** : la diffusion (mail, push) est l'unité 022 et dépend d'un fournisseur. Une notification « envoyée » sans transport réel serait une simulation présentée comme intégration (§11.3).
6. **« Expire bientôt » se juge en fraction de la durée de la demande, pas en durée absolue** —
   décision prise **par mesure**, après coup. La borne écrite en Phase 4 était une fenêtre de 24 h ;
   relue dans `kernel/approval.ts:103-105`, la durée que le noyau accorde vaut **15 min par défaut**
   et est **bornée à [1 min, 24 h]** (`execution.ts:166` applique `approvalTtlMs()` à l'écriture).
   Une fenêtre absolue de 24 h couvrait donc **toute** demande vivante : `approval_expiring` était
   l'étiquette par défaut et `approval_pending` une **branche morte en production** — un signal qui
   s'applique à tout ne signale rien. La fenêtre est dès lors le **dernier tiers** de
   `expiresAt - requestedAt`, deux horodatages **lus** de la ligne ; durée non lisible → le réveil
   rend l'attente **sans prétendre** savoir quand elle expire.

## Out of Scope

- **Aucun canal de diffusion** (e-mail, push, SMS) : `#18` est l'unité 022 ; `delivery_failed` reste non exercé et **limitation écrite**.
- **Aucun scheduler, aucun cron, aucun réveil nocturne** : l'infrastructure n'existe pas dans ce dépôt (mesuré) ; la persistance d'un scan planifié serait une dépendance déguisée en fonctionnalité. Le réveil est **à la demande bornée** : la décision D7 est écrite en ce sens.
- **Aucune exécution, aucune approbation, aucune relance** déclenchées par une notification (FR-007 ; gouvernance en vigueur).
- **Aucune règle éditable par l'utilisateur** (seuils, horaires, destinations) : une règle modifiable en base serait une seconde autorité non gouvernée.
- **Aucune nouvelle application, aucun nouvel écran, aucun nouveau thème** (FR-013).
- **Aucune preuve navigateur capturée** (hors périmètre comme en 016/018/019/020).
- **Aucune modification** de `state-machine.ts`, du journal LOT 16, de la garde #09, de l'orchestrateur.

## Assumptions

- Les échéances se jugent en **UTC** sur `AAAA-MM-JJ` : c'est déjà la règle de `schedule.ts` et des colonnes `date`.
- Un « blocage » qui compte est un blocage **écrit par le noyau** (`awaiting_approval`, `pending`, `blocked`, `timed_out`) — pas une déduction heuristique sur un horodatage.
- Le centre de notifications du shell OS **est** le point d'accès ARIA de la capacité (§5 du mandat : raccorder, non créer) ; un opérateur par tenant, donc destinataire = principal de la session.
- Une notification est un **relevé**, pas un événement à rejouer : elle se calcule à la demande et se corrige au scan suivant.
