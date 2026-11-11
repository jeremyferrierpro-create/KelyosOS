# Feature 044 — Pipeline borné, relances gouvernées et échéancier (C-123 / P068)

**Admission** : 31/10/2026 (`specs/REGISTRE.md` § P068, `specs/CHANTIERS.md` C-123, décision **D11** du
propriétaire). **Ouverture de l'unité** : 03/11/2026, **deuxième de la Vague 2** dans l'ordre prescrit par
`docs/CHAINE-PRODUCTION-CLIENT.md` § 7 (`039 → 043 → 044 → 030 → 032 → 042`), immédiatement après `C-122`
dont elle consomme les montants — la frontière est **réciproque** et écrite dans les deux registres.
**Terrain mesuré** : `log/v7-probe-pipeline.mjs` → `log/v7-probe-pipeline.log` (`PROBE_EXIT=0`, lecture
seule stricte, aucun `INSERT`/`UPDATE`/`DELETE`/DDL émis) et, pour la borne d'étape, la re-mesure déjà
consignée de `C-122` T002 annexe (`log/v6-probe-stage-check.log`). Compteurs du catalogue relevés le même
jour par l'audit : **30** moteurs, `legacyNumber` maximum **29** (`log` de la clôture `C-122`).

## 1. Problème, en mesures

| # | Ce que demande D11 / ce que dit le dépôt | Ce que la mesure rend | Verdict |
|---|---|---|---|
| 1 | « Kelyos se met en **veille de prospection** […] et **gère les relances automatiquement**, jusqu'à la validation du devis ou son refus » | `crm_followups` **ABSENTE**, `crm_activities` **ABSENTE**, et **0** table homonyme dans la base (recherche sur `followup`, `relance`, `installment`, `schedule`, `échéance`, `term` — `log/v7-probe-pipeline.log`). Dans `src/`, `relance` **14** occurrences, **toutes** dans des phrases d'interdiction (« aucune relance automatique », `attempts` compte les gestes **humains**) | **La relance n'existe ni comme donnée, ni comme geste, ni comme écran.** Ce qui existe, c'est la **défense** de l'improviser |
| 2 | « le pipeline est une chaîne libre » (ligne d'admission, 31/10) | **Corrigée en place, pas effacée** (invariant 14). `crm_deals.stage` = `varchar(30) NOT NULL DEFAULT 'new'` **et** `crm_deals_stage_chk` **vivant** en base (`pg_constraint`, **17** contraintes sur la table), liste `new · qualified · proposal · negotiation · won · lost`, écrit dans `drizzle/0017_crm_governed.sql:73` et reproduit dans `src/lib/db/schema.ts:1079-1082` et dans `src/lib/crm/pipeline.ts:16` | Le travail **change de nature** : `C-123` ne **crée** pas une borne qui manque, il en **remplace une qui existe**. `relance_1..3` et `dead` ne passent pas la liste actuelle ; deux `CHECK` cumulés font un **ET**, donc il faut `DROP CONSTRAINT` **puis** `ADD CONSTRAINT` — écriture **non purement additive**, dite ici et jouée en preuve live |
| 3 | « l'échéancier est généré » quand le client valide | `erp_documents` : **35** colonnes, une seule date d'échéance (`due_on`) + `payment_term_days` ; aucune `erp_document_schedules` ni `erp_document_installments` (**ABSENTES**, 0 homonyme) | Une échéance **unique** ne peut pas porter « 30 % à la commande, 40 % à la livraison, 30 % à la mise en service ». Le **multi-lignes** est à écrire |
| 4 | « `erp_payments` = un règlement isolé sans rattachement » (ligne d'admission) | **Précisée en place** : `erp_payments` **est** rattaché — `document_id NOT NULL` + FK composite `erp_payments_document_fk` sur `(tenant_id, document_id)`, `ON DELETE RESTRICT`, index `(tenant_id, document_id)` (`schema.ts:1303-1333`). Ce qui manque est le rattachement à **une échéance** : **0** colonne d'échéance | Le rapprochement n'est pas à **créer** depuis zéro, il est à **descendre d'un cran** : document → **ligne d'échéance** |
| 5 | 043 a-t-il déjà livré une partie du modèle ? | **Oui, mesuré dans `drizzle/0031_pricing_engine.sql`** : `erp_payment_terms` (l. 163) et `erp_payment_term_lines` (l. 176) = la **modalité** (gabarit de pourcentages). Modules purs déjà prouvés : `pricing/schedule.ts` (`ScheduleLine`, `assertScheduleLines` — somme **exactement 10 000 bps**, `scheduleAmounts`), `pricing/lateness.ts` (`LATE_BOUNDS`, `lateCharges`), `pricing/recurring.ts` | **044 réutilise, ne redessine pas.** La **modalité** vient de `#29` ; l'**échéance datée d'un document précis** est le manque réel. Réciproquement 044 **n'invente aucun prix** |
| 6 | Le dépôt stocke-t-il l'état d'une échéance ? | `src/lib/erp/schedule.ts` (feature 018) écrit sa propre règle : l'état de règlement et le retard sont **dérivés**, pas stockés — « Les stocker produirait une écriture qui ment le lendemain » et « aucune tâche de fond, aucun cron ». `notifications/signals.ts` **rappelle** ces fonctions au lieu de les réécrire (`signals.delegation.test.ts`) | **Règle reprise telle quelle** : on stocke le **plan** (l'engagement daté, non dérivable), on **dérive** le règlement et le retard en rappelant `018` (FR-007) |
| 7 | Une relance peut-elle partir seule ? | `kernel_mail_outbox` **PRÉSENTE** : 18 colonnes, `state DEFAULT 'approval_required'`, `CHECK` fermé (`approval_required · approved · rejected · blocked`), `dedupe_key`, `expires_at`, `attempts`, `decided_at`/`decided_by` ; **1** ligne, en `approved`. **Aucun planificateur** dans le dépôt ; `transport.ts` = **contrat isolé**, **aucune** implémentation réseau (`smtp` : 0 occurrence de code) | Deux conséquences **tenues** : (a) le chemin de sortie d'une relance **existe et est gouverné** — c'est un réemploi, pas une voie nouvelle ; (b) une relance **approuvée ne part pas encore** : la capacité livrable est la **ligne d'outbox + sa trace de décision**, jamais un envoi simulé (invariants 3 et 4) |
| 8 | Y a-t-il de la donnée à migrer ? | Volumes lus : `deals` **0**, `documents` **0**, `reglements` **0**, `notifications` **0** | Le remplacement de `CHECK` ne touche **aucune** ligne existante ; toute preuve live part d'un tenant de démonstration **créé par la preuve** et **compté en résidu à 0** |
| 9 | Où s'écrit la migration, et dans quel ordre ? | Journal `drizzle.__drizzle_migrations` : **28** enregistrements, `max id = 28` → la prochaine est **`0032`**. Ordre **dérivé** par `scripts/build-journal.mjs`, gardé par `journal.test.ts` (invariant 13) | `0032_pipeline_followups_schedules.sql`, journal reconstruit **par dérivation**, `--check` vert |
| 10 | La FK de `crm_followups` est-elle représentable sans 0031 ? | `crm_deals` n'a que `PRIMARY KEY (id)` : **aucun** index unique `(tenant_id, id)` dans `schema.ts:1068-1084`. C'est `0031:54` qui crée `crm_deals_tenant_id_unique_index` (additif, aucune contrainte nouvelle) | **Prérequis mesuré.** Parade écrite d'avance (D-6) : `0032` rejoue le **même** `CREATE UNIQUE INDEX IF NOT EXISTS`, patron déjà tenu dans ce dépôt, pour que les deux fichiers soient **indépendants de l'ordre** et qu'aucun des deux actes ne conditionne l'autre en silence |

## 2. Ce que cette unité interdit qu'on se raconte

- Une **relance automatique** au sens « sans geste humain » n'existe pas ici et n'est pas livrée par
  décret : la gouvernance du dépôt (feature 022, catalogue `#16`/`#22`) l'interdit, et un planificateur
  improvisé serait exactement la route hors gouvernance que `C-102` vient de radiater.
- Un **envoi** de mail n'est pas prouvé : le contrat `MailTransport` est `blocked` par absence de
  fournisseur. Écrire « la relance est partie » sur la foi d'une ligne `approved` serait un faux succès
  d'écran.
- Un `CHECK` **ne voit pas les autres lignes** : la règle « une échéance `paid` ne se réécrit pas » ne
  peut pas vivre uniquement en base (précédent tenu : `isLegalRate()`, `specs/027`).
- Remplacer une contrainte **n'est pas** ajouter une table : la ligne du registre qui promettait « pipeline
  non borné » était fausse, et le travail réel est **plus** risqué que ce qu'elle décrivait, pas moins.

## 3. Parcours visés

- **US-0 — devis accepté → échéancier posé.** Une échéance naît du document (gabarit de `#29` ou saisie),
  porte un déclencheur (`on_acceptance` / `on_delivery` / date), un libellé, et **soit** un pourcentage
  **soit** un montant — jamais les deux, jamais aucun.
- **US-1 — veille et relances.** Une affaire dont la réponse tarde passe en `relance_1`, puis `relance_2`,
  puis `relance_3` ; chaque attente est une **ligne** `crm_followups` (canal, date, modèle) qu'un humain
  programme, approuve le cas échéant, et **close par un résultat**.
- **US-2 — encaissement constaté.** L'humain enregistre le règlement (déjà possible), la **réconciliation**
  l'attache à l'échéance ; le solde, le partiel et le retard se **lisent**, ne s'écrivent pas.
- **US-3 — l'écran dit quoi attendre.** CRM (pipeline à dix colonnes + fiche relance), ERP (échéancier
  d'un document), Production web / notifications (relances à venir **dérivées**, pas un second moteur).
- **US-4 — ça s'arrête.** Trois relances closes sans réponse → `dead`, **terminal**, demandé par un humain
  et refusé ailleurs ; et l'inverse : `won` ne se rouvre pas (règle **existante** de `canTransition`, non
  régressée).

## 4. Exigences fonctionnelles

- **FR-001** — Migration **`drizzle/0032_pipeline_followups_schedules.sql`** : tables additives
  (`crm_followups`, `erp_document_installments`), colonne additive **nullable**
  (`erp_payments.installment_id`), index et FK **composites** `(tenant_id, …)` ; et **un seul** changement
  non-additif, **nommé** : `DROP CONSTRAINT crm_deals_stage_chk` puis `ADD CONSTRAINT` à la liste fermée
  de FR-002. `*_cents` en `integer` entier, pourcentages en `bps`, dates en `AAAA-MM-JJ` — conventions
  **mesurées**, pas réinventées.
- **FR-002** — Pipeline **borné à dix étapes** : les **six existantes** (`new`, `qualified`, `proposal`,
  `negotiation`, `won`, `lost`) **plus quatre** (`relance_1`, `relance_2`, `relance_3`, `dead`). **Aucun
  renommage** : `proposal` est gardé là où `docs/CHAINE-PRODUCTION-CLIENT.md` § 3 écrivait `quoted`
  (écart **D-2**, dit en § 6). La liste vit **en deux endroits qui se croisent** — le `CHECK` de base **et**
  `DEAL_STAGES` du module pur — et une **garde** compare les deux (patron mesuré de 043,
  `SERVICE_FAMILY_CODES` ↔ `erp_service_families`).
- **FR-003** — Les transitions sont **une règle, pas une convention d'interface** : `canTransition` est
  **étendue**, pas remplacée — avancer dans la veille est ordonné (`proposal`/`negotiation` → `relance_1`
  → `relance_2` → `relance_3`), chaque `relance_N` peut aller à `won`, `lost` ou au palier suivant, `dead`
  est **terminal**, `won` reste **terminal**, `lost` ne se rouvre **que** vers `negotiation`, tout **recul**
  est refusé. Les tests **existants** de `pipeline.test.ts` sur les six premières étapes passent **sans
  qu'aucune assertion soit affaiblie**.
- **FR-004** — `crm_followups` stocke **l'acte**, pas son interprétation : `channel` borné (`mail`, `tel`),
  `due_on` ISO, `template_code` borné, deal rattaché par FK composite, `created_by`, et pour la clôture
  humaine `completed_on` + `result` borné (`answered`, `no_answer`, `refused`, `rescheduled`, `unreachable`)
  + `notes` bornées. **Aucune colonne** « à faire » ni « en retard » : ces deux états se **dérivent**
  (FR-007), et les stocker produirait l'écriture qui ment le lendemain (`erp/schedule.ts`, règle reprise).
- **FR-005** — Une relance **de canal `mail`** devient une **ligne `kernel_mail_outbox`** (`document_id`
  nul, `subject`/`body` issus du modèle, `dedupe_key` calculé) et **rien d'autre** : **jamais** un `fetch`
  dans un écran ni dans un module de service. L'état reste `approval_required` tant qu'aucune décision
  humaine n'existe ; `attempts` continue de ne compter que des **gestes humains**.
- **FR-006** — Échéancier : une **ligne** = libellé + (`percent_bps` **OU** `amount_cents`, exclusifs) +
  déclencheur (`on_acceptance` / `on_delivery` / `due_on`) + rang unique. **Gardes** : somme des
  pourcentages = **exactement 10 000 bps** quand la ligne est en pourcentages ; somme des montants =
  **exactement** `erp_documents.total_cents` quand le plan est en montants ; `percent_bps` et
  `amount_cents` **non tous deux nuls** ; rang unique par document ; **une échéance rapprochée d'un
  règlement ne se réécrit pas**. Le contrôle de **somme** est dans un module **pur** (un `CHECK` ne voit
  pas les autres lignes), la **non-nullité XOR** est **aussi** en base.
- **FR-007** — Rapprochement : `erp_payments.installment_id` (nullable, additif) rattache un règlement
  **constaté par un humain** à une échéance ; l'état d'une échéance (`unpaid` / `partial` / `paid`) et son
  retard sont **calculés en rappelant `src/lib/erp/schedule.ts`** (`settlementOf`, `isOverdue`,
  `overdueDays`, `daysBetween`) — **aucune arithmétique de retard n'est réécrite** ici (précédent :
  `signals.delegation.test.ts`). Un **trop-perçu** reste une anomalie **dite**, jamais un solde créditeur
  inventé.
- **FR-008** — La condition de démarrage de production est **dite à l'écran**, pas **jouée par la machine** :
  un deal `won` dont **l'acompte** (première échéance, `on_acceptance`) est **rapproché d'un règlement
  encaissé** affiche son échéancier comme « lancable » ; **aucune** mission, **aucun** livrable n'est créé
  automatiquement (invariant 2, gouvernance « la relance appartient à l'humain »).
- **FR-009** — **Écrans** (invariant 11, effet nommé en § 7) : (1) **CRM › Pipeline** — colonnes des dix
  étapes, et sur la fiche d'une affaire la liste des **relances** (programmer, clôturer par un résultat) ;
  (2) **ERP › document** — son **échéancier** (lignes, somme contrôlée, état dérivé, rapprochement) ;
  (3) **Production web / notifications** — les **relances à venir** et les **échéances à rappeler**,
  **dérivées par `src/lib/notifications/signals.ts`** enrichi, **pas** par un second moteur ni par un cron.
- **FR-010** — **Routes gouvernées sur les portées existantes** (`crm:read`/`crm:write`,
  `erp:read`/`erp:write`, `mail:read`/`mail:write` — mesurées dans `src/lib/kernel/types.ts:72-102`) :
  **aucune portée nouvelle** sans besoin nommé (précédent D-4 de 043). Enveloppe `runGuarded` +
  `resolveAuth(sessionBearer(req))` + `requireScope`, refus **dans l'enveloppe**, succès **au premier
  niveau** (acquis `specs/046`). Une relance `mail` **passe** par la voie outbox déjà gouvernée : **aucune
  route d'envoi parallèle**.
- **FR-011** — Le **calcul est serveur** : un écran qui enverrait une somme d'échéances, une étape déjà
  illégale ou un résultat de relance impossible est **refusé en nommant** (code, colonne, valeur), pas
  recalculé ni laissé passer.
- **FR-012** — **Preuve live rejouable** (`scripts/verify-pipeline-live.ts`) : écriture et relecture **dans**
  le tenant, cloisonnement **lu depuis un tenant voisin**, refus nommés (étape hors liste après
  remplacement du `CHECK`, somme ≠ 10 000 bps, `percent` **et** `amount` renseignés, échéance payée
  réécrite, recul d'étape), **résidu compté à 0**, **aucune valeur d'environnement affichée**. **Suspendue
  à l'acte d'écriture** (D-1) : sans lui, la sonde **s'arrête** au préflight plutôt que de simuler.
- **FR-013** — Catalogue : une entrée **dont le numéro est rendu par la mesure**, pas annoncé. Mesure du
  03/11 : **30** moteurs, `legacyNumber` max **29** → l'entrée de cette unité est `#30` et **31ᵉ** à
  l'inventaire ; elle est re-relevée à l'écriture (`audit-catalogue-evidence`), avec preuves **résolues
  `exact`**, statuts **dicités par la mesure** et **limitations qui nomment ce qui reste hors service**
  (dont : **aucun envoi** réel, **aucun planificateur**). Le garde de fraîcheur de `specs/041`
  (`limitation-freshness.ts`) s'applique d'office.
- **FR-014** — Portes agrégées **sans garde affaiblie** : `tsc --noEmit` **rejoué à froid** · `eslint` ·
  socle `vitest` **sans** `--env-file` · intégrations **avec** · `race-atomicity` ·
  `audit-catalogue-evidence` · Playwright complète · `next build` **après** la porte Playwright (leçon
  `GUIDE-PREUVES` § 4.7, reçue le 03/11 à la clôture de `C-122`).

## 5. Décisions

- **D-1 — L'écriture en base est un acte, pas une étape de l'agent.** `0032` est écrite, relue, journalisée
  par dérivation et `--check` vert ; **son application exige la confirmation datée du propriétaire**, comme
  **W1** pour `0031`. Tant que cet accord n'est pas consigné, l'unité avance sur les modules purs, les
  gardes, les routes, les écrans et les tests **sans base** ; elle n'y écrit pas. **Un fait d'admission se
  rejoue contre le dépôt et contre la base** (leçon `D-FK-07`, rendue ici par la ligne 2 de § 1).
- **D-2 — `proposal` est gardé, `quoted` est refusé.** Renommer serait réécrire un domaine **existant**
  (base + `pipeline.ts` + `schema.ts` + tests + écran) pour un mot du document de chaîne, sans gain de
  sens : l'étape « proposition envoyée » **est** l'étape « devis chiffré envoyé ». Écart à
  `docs/CHAINE-PRODUCTION-CLIENT.md` § 3 **écrit ici et là-bas**, pas porté en silence.
- **D-3 — La cadence des relances est une décision du propriétaire, pas un arbitrage de l'agent.** Deux
  formes : **(a)** chaque mail approuvé **au cas par cas** (strictement conforme à feature 022) ;
  **(b)** **politique signée une fois** (modèle + intervalle + nombre maximal, trace de décision).
  Recommandation de l'agent, écrite à l'admission : **(b)**. **En l'absence de la décision consignée,
  l'unité implémente (a)**, la plus stricte des deux, et rend `(b)` **atteignable** (une ligne de politique
  par tenant, un module pur qui la lit) **sans l'activer**. Un comportement d'envoi plus large que la
  gouvernance en vigueur serait un changement de politique déguisé en bugfix.
- **D-4 — Une table d'échéances, pas deux.** Le modèle de la chaîne § 3 promettait un en-tête
  (`erp_payment_schedules`) et ses lignes. L'en-tête n'a **rien à dire** ici que le document ne porte déjà
  (`due_on`, `payment_term_days`, `payment_terms`, `total_cents`) ou que 043 ne tienne (`erp_payment_terms`
  = la modalité) : un en-tête sans attribut propre est une cérémonie de plus. **Écrit comme écart, pas
  comme omission.**
- **D-5 — On stocke le plan, on dérive l'état.** Règle **héritée** de `src/lib/erp/schedule.ts` (feature
  018) et **étendue** aux nouvelles lignes : `settlement` et « en retard » ne sont **pas** des colonnes ;
  la date d'aujourd'hui est **injectée** (patron `signals.ts`, ADR-0001). Conséquence assumée : **aucun cron,
  aucun réveil nocturne** n'est requis pour que le suivi d'impayés soit juste.
- **D-6 — `0032` est ordre-indépendant de `0031`.** La FK composite `crm_followups → crm_deals
  (tenant_id, id)` a besoin de l'index unique que `0031:54` crée. `0032` rejoue le **même**
  `CREATE UNIQUE INDEX IF NOT EXISTS` (patron additif déjà tenu dans ce dépôt, aucune contrainte nouvelle,
  aucune ligne touchée) plutôt que de créer une dépendance implicite entre deux **actes** distincts.
- **D-7 — Liste fermée tenue par DEUX gardes qui se croisent** : `CHECK` en base **et** constante du
  module pur, comparées par un test. C'est le patron mesuré de 043 (`refs.ts` ↔ `erp_service_families`),
  et il est requis ici parce que la base **avait déjà** une borne que le registre croyait absente.

## 6. Écarts dits (avant l'écriture, pas après)

- **La ligne d'admission « `stage` sans `CHECK` » était fausse** — re-mesurée le 03/11 (`pg_constraint`,
  17 contraintes) et **corrigée en place** au REGISTRE § P068. Effet réel : la migration est
  **non purement additive** (`DROP`/`ADD CONSTRAINT`), donc **plus** exposée que prévu, et elle devient un
  second acte à faire approuver (D-1).
- **`quoted` → `proposal` gardé** (D-2) et **`erp_payment_schedules` → une seule table** (D-4) : deux écarts
  à `docs/CHAINE-PRODUCTION-CLIENT.md` § 3, écrits ici, à corriger là-bas à la clôture.
- **`erp_payments` « sans rattachement »** : rattaché au **document** depuis 0018 ; seul le rattachement à
  une **échéance** manque. La phrase du REGISTRE est précisée en place.
- **Dix étapes, pas sept** : la chaîne § 3 écrivait `new, qualified, quoted, relance_1..3, won, lost, dead`
  (8 noms) en ignorant `negotiation`, **présent en base et dans le code** et porteur de sens (une
  négociation n'est pas une veille). La liste réelle est mesurée, pas recopiée.

## 7. Effet sur l'écran (invariant 11)

Quatre surfaces bougent, et rien d'autre : la vue **Pipeline** du CRM présente **dix** colonnes (quatre de
plus) et **refuse à l'affichage** ce que `canTransition` refuse au serveur ; la fiche d'une affaire offre
**programmer une relance** et **la clore par un résultat** ; un document ERP affiche son **échéancier**
ligne par ligne, avec la somme contrôlée **et** le solde dérivé ; le centre de notifications ajoute les
**relances à venir** et les **échéances à rappeler** aux signaux déjà dérivés. **Ce qui n'apparaît pas,
et est voulu** : aucun bouton « envoyer » qui enverrait — la relance se **décide** dans la voie outbox
gouvernée — et aucun « démarrer la production » automatique.

## 8. Critères de succès

- **SC-001** : la liste des étapes **en base** (relecture `pg_get_constraintdef`) et **en code**
  (`DEAL_STAGES`) sont **identiques**, et une affaire en `relance_2` est **stockable** tandis qu'une étape
  inventée est **refusée** par la base **et** par le module. *(Suspendu à D-1 pour la moitié « en base ».)*
- **SC-002** : un recul d'étape, une réouverture de `won` ou de `dead`, et un saut `relance_1 → relance_3`
  sont **refusés avec motif nommé** ; les tests **préexistants** de `pipeline.test.ts` restent verts.
- **SC-003** : un échéancier dont les pourcentages ne somment pas **exactement** 10 000, une ligne sans
  pourcentage **ni** montant, et une ligne en pourcentage **et** montant sont **refusés en nommant** la
  ligne fautive.
- **SC-004** : une relance `mail` crée **une** ligne d'outbox `approval_required`, **aucun** appel réseau,
  et **ne peut pas** être expédiée sans décision humaine ; le `result` d'une relance ne peut être posé que
  par un humain.
- **SC-005** : l'état d'une échéance se **lit** en rappelant les fonctions de `018` — un test **compare**
  le rendu des deux et prouve qu'aucune arithmétique n'a été dupliquée.
- **SC-006** : `verify-pipeline-live.ts` rend **100 % d'assertions jouées**, **0 résidu**, cloisonnement
  **lu depuis un tenant voisin** — ou **s'arrête** au préflight en nommant l'acte manquant.
- **SC-007** : socle `vitest`, `race`, `evidence` (`total : 0`), `tsc` à froid, `eslint`, Playwright
  complète, `next build` **tous verts** ; registres clos **par la sonde**, `P068` et `C-123` rendus avec
  leurs chiffres **tenus** (et un état suspendu **nommé** — invariant 15, reçu de `C-122` la veille).

## 9. Done When

Les exigences FR-001…FR-014 ont chacune une preuve nommée (fichier + log + compte) ; les sept SC sont
**tenues ou nommément suspendues à D-1** ; l'effet sur l'écran est **joué** ou **motivé** ; la sonde de
totaux est **rejouée** ; et **aucun commit, aucun push** n'a été fait sans demande du propriétaire.

## 10. Hors périmètre (dit, pas tu)

**Aucun envoi réel** (aucun fournisseur : `MailTransport` reste `blocked`), **aucun planificateur ni cron**
(D-5), **aucun encaissement automatique** (pas de PSP, pas de prélèvement), **aucune relance hors
gouvernance** (jamais de `fetch` dans un écran), **aucun prix inventé** (les montants viennent de `#29`,
frontière réciproque écrite), **aucun hub « Production web »** (`specs/042`, C-121, vient après), **aucune
migration destructive** ni colonne retirée, **aucun `drizzle-kit generate`** (4 snapshots pour 28
fichiers — acquis de `specs/048`). **Aucun commit, aucun push** (principe VII / G12). **Aucune valeur de
`.env.local` lue ni affichée** (longueurs, noms, compteurs seulement).
