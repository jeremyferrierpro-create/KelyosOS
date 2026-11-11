# Tasks: 044 · Pipeline borné, relances gouvernées et échéancier (C-123 / P068)

**Input**: `specs/044-pipeline-relances-echeancier/plan.md` (03/11/2026) · **Spec**: [spec.md](./spec.md)
· **Unité registre**: **P068** · **Chantier**: **C-123** · **Deuxième unité de la Vague 2** (ordre ratifié
`039 → 043 → 044 → 030 → 032 → 042`).

**Engagement chiffré** : **13** étapes · **40** tests unitaires minimum · **2** specs E2E · **1** preuve live ·
**0** portée nouvelle · **0** migration destructive · **1** `CHECK` remplacé, nommé.

**Règle de tenue** : chaque case cochée porte **la commande jouée, le compte obtenu et le log nommé**.
Aucune case n'est cochée sur intention. Une garde dont la rougeur n'a pas été **jouée** n'est pas une garde,
c'est une intention. **Aucun commit, aucun push.** **Aucune valeur de `.env.local` lue ni affichée.**

---

## Point d'engagement — toutes les écritures en base, nommées AVANT l'acte

| # | Écriture | Où | Quand | Effet si erreur |
|---|---|---|---|---|
| W1 | `drizzle/0031_pricing_engine.sql` (**hérité de `C-122`**) | base Neon de l'atelier | **case T008 de `specs/043`** — non appliqué à ce jour ; cette unité **ne l'applique pas** à la place du propriétaire | si `0031` manque, `0032` **reste applicable** (D-6 : index unique rejoué, `source_terms_code` sans FK) — c'est précisément pour cela que la dépendance a été **coupée** |
| W2 | `drizzle/0032_pipeline_followups_schedules.sql` | base Neon de l'atelier | **T010** (E4), **après** confirmation **datée** du propriétaire consignée ici | additif (`CREATE TABLE` × **2**, `ADD COLUMN` × **1**) **plus** `DROP/ADD CONSTRAINT crm_deals_stage_chk` ; **0** ligne existante (volumes mesurés **0**) ; reprise = `SKIP` compté |
| W3 | lignes de preuve (1 deal, 1 document, 3 échéances, 2 relances, 1 règlement) | `crm_followups`, `erp_document_installments`, `erp_payments`, `kernel_mail_outbox` | **T028** (`verify-pipeline-live.ts`) | créées dans **un tenant de preuve nommé**, **comptées et supprimées**, résidu asserté **0** |
| W4 | gestes navigateur | idem | **T030–T031** (E2E) | mêmes clefs de résidu que W3 ; un résidu non supprimé est **dit** au rapport, pas enterré |
| W5 | aucune autre | — | — | si une écriture non listée se présente, l'unité **s'arrête** et la nomme |

**D-1 en une phrase** : sans la confirmation datée du propriétaire, **T010** (l'acte), **T033** (preuve live) et **T034** (les deux specs E2E) ne
sont **pas** joués, la sonde **s'arrête** au préflight et le label de clôture **n'est pas écrit** — précédent
exact de `C-122`, consigné la veille.

---

## E1 — Terrain mesuré avant écriture

- [x] **T001** SONDE lecture seule du pipeline et de l'argent (`log/v7-probe-pipeline.mjs` → `.log`,
      `PROBE_EXIT=0`). Rendu : `crm_followups` **ABSENTE**, `crm_activities` **ABSENTE**,
      `erp_document_schedules` **ABSENTE**, `erp_document_installments` **ABSENTE**, **0** table homonyme ;
      `crm_deals` **15** colonnes / **17** contraintes / `stage varchar NOT NULL DEFAULT 'new'` /
      **`crm_deals_stage_chk` VIVANT** (liste à 6) ; `erp_documents` **35** colonnes, une seule `due_on` ;
      `kernel_mail_outbox` **18** colonnes, **1** ligne en `approved` ; volumes **0/0/0/0** ;
      journal **28** enregistrements, max **28** → prochaine migration **`0032`**. Accident consigné : la
      première version de la sonde interrogeait `drizzle_migrations` (inexistant) et rendait `-1` ; cause
      mesurée par découverte `information_schema LIKE '%migrations%'` → `drizzle.__drizzle_migrations`.
- [x] **T002** Re-mesure des faits d'admission **contre le dépôt** : `schema.ts:1303-1333`
      (`erp_payments.document_id NOT NULL` + FK composite `RESTRICT` — la phrase « sans rattachement » est
      **précisée en place**), `schema.ts:1079-1082` et `0017_crm_governed.sql:73` (le `CHECK` à trois lieux),
      `drizzle/0031:163,176` (`erp_payment_terms(_lines)` **déjà livrés**), `0031:54`
      (`crm_deals_tenant_id_unique_index` — la FK de `crm_followups` en a besoin), `schema.ts:2005`
      (`kernel_mail_outbox_tenant_id_unique` **existe** : la FK `SET NULL (mail_outbox_id)` est
      représentable), `types.ts:72-102` (portées `crm`/`erp`/`mail` **déjà déclarées**),
      `src/lib/mail/transport.ts:1-20` (**aucune** implémentation réseau), `erp/schedule.ts:1-20`
      (règle « ne pas stocker ce qui se dérive »), `notifications/signals.ts:1-20` + `:509-525`
      (délégation déjà testée), catalogue audit **30** moteurs / `legacyNumber` max **29**.
- [x] **T003** Écarts **dits** avant l'écriture (spec § 6, plan § 5) : borne déjà là · `quoted` → `proposal`
      gardé · une table d'échéances au lieu de deux · dix étapes au lieu des huit noms de la chaîne ·
      `source_terms_code` trace sans FK · aucun `status` stocké. **0** `[NEEDS CLARIFICATION]` dans la spec.

## E2 — Pipeline borné à dix étapes (module PUR, autorité unique)

- [x] **T011** Garde croisée **rouge jouée** : `src/lib/crm/pipeline-relances.test.ts` (nom **rendu** à l'exécution — le plan promettait `pipeline-stage-duo.test.ts`, écart dit ici plutôt que ravalé) compare `DEAL_STAGES` à une liste **explicite de dix** et atteste la veille hors des six valeurs actuelles.
      Logs `log/v7-pipeline-rouge.log` (rouge **nommée**, pas supposée) : **10** tests écrits (six engagés, quatre de plus), **9 failed / 1 passed** — et la **seule** verte est la non-régression des six étapes acquises. Sept `AssertionError` (dont la liste rendue **6** contre **10** attendues) et **2** `TypeError` : les trois fonctions auxiliaires n'existaient pas encore. Forme de la rougeur **dite**, pas masquée.
- [x] **T012** `src/lib/crm/pipeline.ts` : `DEAL_STAGES` **10**, `OPEN_STAGES` **7**, labels et probabilités
      complétés, `isRelanceStage`, `relanceRank`, `nextRelanceStage`. Les **six** premières étapes et leurs
      transitions **ne bougent pas**, et `buildPipelineView` rend désormais **sept** colonnes et **trois** issues (`dead` ajouté, `deadCount` additif — deux consommateurs relus : `Crm.tsx:1313`, `crmClient.ts:478`, tous deux itèrent génériquement). Rejoué **sans** assertion affaiblie : voir T013.
- [x] **T013** `canTransition` **étendue** : veille ordonnée (`proposal`/`negotiation` → `relance_1`, puis
      `relance_N` → `relance_{N+1}` **sans saut**), sortie de veille vers `won`/`lost` permise, `dead`
      atteignable **seulement** depuis `relance_3` et **terminal**, `won` terminal, `lost` → `negotiation`
      seulement, tout recul refusé. Vert : `log/v7-pipeline-vert.log` — **2 fichiers · 31 passed · 0 failed** (les **10** nouveaux + les **21** de la feature 016 rejoués). **Une** assertion acquise a été **resserrée en place avec son motif** (`pipeline.test.ts:80`, `allowedStagesFrom("new")`) : elle comparait la liste atteignable depuis `new` à `[...DEAL_STAGES]` (six valeurs à l'époque) ; la règle nouvelle refuse `new → relance_1`, donc l'attente est **écrite littéralement sur six** et **prouve l'absence de raccourci** — le rouge était motivé par la spec ratifiée, la correction la rend **plus** stricte, pas moins.
- [x] **T014** `src/lib/crm/crm-input.ts` : les **deux** `z.enum(DEAL_STAGES)` (mesuré `:137`, `:159`) portent un message qui **nomme la borne** (`STAGE_ENUM_MESSAGE`, patron mesuré des `z.enum(..., { message })` de `erp-input.ts`), et `relance_4` sort en `invalid_input` **avec la clef `stage`** dans l'enveloppe de `mustParse` (détail lu dans `KernelError.details`, `errors.ts:43`). `src/lib/crm/crm-input-stages.test.ts` — **2 tests** ; rejeu des quatre fichiers CRM : **4 fichiers · 48 passed · 0 failed** (`log/v7-e2-t014.log`). **Aucune** validation ajoutée à l'écran.

## E3 — Modèle `0032` + `schema.ts` + journal

- [x] **T015** `drizzle/0032_pipeline_followups_schedules.sql` : `crm_followups` (listes fermées, pairing
      `completed_on`/`result`, FK composites dont **`SET NULL (mail_outbox_id)`** qualifiée — invariant **12**),
      `erp_document_installments` (XOR `percent_bps`/`amount_cents`, `UNIQUE (tenant_id, document_id, position)`,
      déclencheurs bornés, `source_terms_code` trace), `ALTER TABLE erp_payments ADD COLUMN installment_id` +
      FK `RESTRICT`, index partiel des relances ouvertes, `CREATE UNIQUE INDEX IF NOT EXISTS
      crm_deals_tenant_id_unique_index` (D-6), `DROP CONSTRAINT IF EXISTS crm_deals_stage_chk` **puis**
      `ADD CONSTRAINT` à dix valeurs. Idempotent, **aucune** ligne touchée.
      Écrit le 03/11 (**187** lignes, `IF NOT EXISTS` sur chaque objet, `statement-breakpoint` partout). La
      colonne de la table d'échéances est `share_bps` **et non** `percent_bps` : le nom mesure le dépôt
      (`erp_payment_terms_lines`, `0031:163-213` — `share_bps`), l'écart avec FR-004 est dit ici plutôt que
      corrigé en silence. **Non appliqué** : l'acte D-1 manque (T010).
- [x] **T016** `src/lib/db/schema.ts` additif : `crmFollowups` (l. 2518), `erpDocumentInstallments` (l. 1303,
      **relocalisée** avant `erpPayments` — le miroir engendre une référence JS, l'ordre du fichier n'est pas
      un goût), colonne `installmentId` (l. 1374), FK `erp_payments_installment_fk` `RESTRICT` + index partiel
      miroir, `uniqueIndex("crm_deals_tenant_id_unique_index")` ajouté à `crmDeals` (cible des FK composites
      de `0031` **et** `0032`, d'où D-6), et `crm_deals_stage_chk` **porté à dix valeurs** dans le miroir
      (l. 1078) : les deux lieux se **croisent**. `npx tsc --noEmit` **à froid** (`rm tsconfig.tsbuildinfo`) :
      **0 erreur** (aucune ligne de sortie, `TSC_EXIT=0`).
- [x] **T017** Journal **reconstruit par dérivation** : `node --env-file=.env.local scripts/build-journal.mjs
      --write` → « **28 → 29 entrées** », original sauvegardé sous `log/v4-journal-avant-2026-11-03.json`,
      provenance régénérée (`drizzle/meta/RECONSTRUCTION-P072.md`, 29 entrées avec source nommée ; `0031` et
      `0032` portent **`when: 0` écrit comme tel** — ni en base ni suivis au dépôt, et c'est la règle 3 de D-3
      de `specs/048`, pas un oubli). `--check` : **`CHECK_EXIT=0`**, « journal 29 · produit 29 · trous
      0005/0006/0007/0008 », aucun fantôme (`log/v7-journal-check.log`).
      **Accident consigné, pas caché** : la première exécution de `--check` était **rouge** (`CHECK_EXIT=1`,
      « fichier présent sans entrée de journal : 0032 ») parce que `--write` n'avait pas encore été joué ; le
      `--check` nu **n'écrit rien** (mode lecture seule, refus explicite de `--check --write`).
- [x] **T018** Sonde de **relecture** `log/v7-probe-0032.mjs` → `log/v7-probe-0032.log` (`PROBE_EXIT=0`) :
      **5 lignes conformes, 0 écart** — `crm_followups` **ABSENTE**, `erp_document_installments` **ABSENTE**,
      `erp_payments.installment_id` **absente**, `crm_deals_stage_chk` **à six valeurs** (définition lue en
      entier : `stage = ANY (ARRAY[…])`), `crm_deals_tenant_id_unique_index` **absent** ; base **28**
      enregistrements / max id **28**, volumes `{"deals":0,"documents":0,"reglements":0}`. Attente **nommée**,
      aucune écriture, aucune valeur d'environnement affichée (longueur **151** seulement).
      **Rougeur d'outillage consignée** : au premier jeu, la ligne « nombre de valeurs » comparait `"6 (la borne
      étroite d'avant-unité)`" à `"6"` — faux négatif **de la sonde**, pas du dépôt ; libellé déplacé dans le
      nom de la ligne, rejouée, **5/5**.
- [x] **T019** Garde `fk-set-null.test.ts` rejouée : **9 passed / 0 failed**, liste gelée toujours **vide**.
      Une assertion **ajoutée** (et non un affaiblissement) : `crm_followups.crm_followups_mail_outbox_fk` est
      **lue** dans `0032_pipeline_followups_schedules.sql`, `colonnes = ["tenant_id","mail_outbox_id"]`,
      `qualifiee = true`, `colonneQualifiee = "mail_outbox_id"` — la qualification est vérifiée **dans le
      fichier**, pas admise sur parole. Le trio `src/lib/db` + `src/lib/db/migrations` : **4 fichiers ·
      31 passed · 0 failed** (`log/v7-t019-gardes.log`). Compte tenu : `apply-all-plan.test.ts:248` portait
      `toHaveLength(28)` et a **rougi** à l'arrivée de `0032` ; corrigé **en place avec son motif** (28 → 29,
      filiation 27 → 28 → 29 écrite en commentaire), garde toujours **serrée**.

## E4 — L'acte (CONDITIONNEL — D-1)

- [x] **T010** **Appliquer `0032` à la base de l'atelier** — exige la **confirmation datée du propriétaire**
      consignée ici. Sans elle : la case reste ouverte, la sonde de relecture rend le même compte qu'en T018,
      et **aucune** preuve live n'est simulée. (Le même acte manque pour `0031` — demande unique au
      propriétaire, `C-122` T008 et `C-123` **T010**.)
      → **ACTE JOUÉ LE 04/11/2026.** L'accord est **daté et mot pour mot** : à la question « j'applique `0031`
      et/ou `0032` à la base Neon de l'atelier ? », le propriétaire répond **« Les deux, 0031 puis 0032 »** —
      l'ordre est respecté (`0031` d'abord, `specs/043` **T008** ; `0032` ensuite, ici). La date et la phrase sont
      portées **dans le code de l'acte** (`scripts/apply-0032.mjs`, en-tête) autant qu'ici.
      **Épreuve avant, jouée (`log/v8-apply-0032.log`) :** l'état est **relu en base**, pas dans le fichier —
      `crm_followups : ABSENTE · erp_document_installments : ABSENTE · erp_payments.installment_id : ABSENTE ·
      erp_payments_installment_fk : ABSENTE · journal : 0032 absente`, puis **les six défauts attendus chacun par
      leur SQLSTATE** : `42703` (drizzle relit la colonne de rattachement), `42P01` la relance, `42P01`
      l'échéancier, et **trois `23514` nommés** — `crm_deals_stage_chk` refuse les trois étapes de relance,
      `kernel_notifications_kind_chk` refuse `followup_due`, `kernel_notifications_entity_kind_chk` refuse
      `followup`.
      **Application : 15 instructions, 15 `OK`, `RECORDED hash=fedda4f296e5`.** Structure relue en base (FR-005) :
      les deux tables **PRÉSENTES**, la colonne additif **PRÉSENTE (nullable)**, la FK relue dans sa forme
      qualifiée — `FOREIGN KEY (tenant_id, installment_id) REFERENCES erp_document_installments(tenant_id, id)
      ON DELETE RESTRICT` — **4 index sur 4**, et les trois `CHECK` **élargis sans être relâchés** :
      `crm_deals_stage_chk` passe de 6 à **10** valeurs avec les **4 nouvelles** (`relance_1`, `relance_2`,
      `relance_3`, `dead`) et les **6 anciennes conservées** ; `kernel_notifications_kind_chk` 11 → **13**
      (`followup_due`, `installment_due`), 3 anciennes revérifiées ; `…entity_kind_chk` 6 → **8**
      (`followup`, `installment`). Compte « `SET NULL` brut non qualifié » rendu en base : **0** (invariant 12).
      **Épreuve après, avec ses refus :** `relance_1`/`relance_2`/`dead` licites, **une étape inventée reste
      refusée en `23514`**, `won` toujours licite et `'gagné'` refusé, les canaux et modèles hors liste refusés,
      **clôture partielle refusée** (`crm_followups_closure_chk` : un résultat sans jour, puis jour+résultat sans
      auteur), clôture complète acceptée, gel d'échéance (rang/part/montant), **part ET montant refusés**,
      **rang dupliqué refusé en `23505`**, les deux gardes de date refusées, règlement rattaché à l'échéance
      d'**un autre tenant** refusé en `23503`, relance accrochée à l'affaire d'**un autre tenant** refusé en
      `23503`, part à 10 001 bps refusée.
      **BILAN de la première course : 1 écart, `APPLY_EXIT=1` — consigné, non effacé (invariant 14).**
      La suppression d'une **échéance rapprochée** rend `SQLSTATE=23001` (`restrict_violation`, message
      « violates RESTRICT setting of foreign key constraint ») alors que l'assertion attendait `23503`
      (`foreign_key_violation`). **Mesure : c'est mon attente qui était fausse, pas la garde.** Une
      `DELETE` bloquée par `ON DELETE RESTRICT` sort bien en `23001` ; `23503` est le code d'une
      insertion/référence orpheline. L'attente est corrigée **à `23001`** et l'assertion **ajoutée** au lieu
      d'être déplacée : la ligne fille **et son lien** sont relus intacts (`log/v8-apply-0032-rejeu.log` :
      « ✓ … suppression refusée en 23001, ligne fille et lien intacts (8a3718d0-…) ») — la scène
      `SET NULL` voisine (purge du message de relance) continue de prouver, elle, que la relance **survit**
      avec son `tenant_id` intact. Aucune borne n'a été élargie pour faire tomber le vert : le refus est
      toujours exigé, seulement **nommé par son vrai code**.
      **Idempotence mesurée, pas racontée :** 2ᵉ exécution →
      `SKIP — déjà enregistrée, AUCUNE instruction rejouée. hash=fedda4f296e5`, épreuves rejouées,
      **`BILAN === 0 écart(s)`**, `APPLY_EXIT=0`. Le `hash` est **le même** aux deux courses.
      **Residu et cloisonnement :** les huit tables sont comptées **avant** et **après** les gestes pour les
      AUTRES tenants (`erp_payments` 0, `crm_followups` 0, `kernel_mail_outbox` 1, `crm_contacts` 10 aux deux
      relevés — FR-011 rendu par le compte, pas par une phrase), et le **résidu des deux tenants de preuve est 0**
      sur dix tables, `kernel_tenants` compris. `DATABASE_URL` rendu par sa **longueur 151**, `grep -c "postgres://"`
      sur les deux logs → **0**. L'atelier de démo n'est pas touché : les deux tenants sont
      `epreuve-0032-…`, créés et supprimés par le script.

## E5–E9 — Modules purs (relances, message, échéancier, rapprochement, signaux)

- [x] **T020** `src/lib/crm/followups.ts` — `FOLLOWUP_CHANNELS`, `FOLLOWUP_RESULTS`, `RELANCE_TEMPLATES`
      bornés, `dueStateOf` **dérivé** (`done`/`scheduled`/`overdue`, date **injectée**), `assertFollowupInput`,
      refus « une relance à date future n'est pas exécutable », `plannedNextRelance`. **7** tests, rouge jouée
      avant verte.
      → **joué, 16 tests** (prévu 7 : les refus nommés de `assertFollowupInput` font dix champs, et une
      liste fermée sans chaque refus ne serait pas fermée). Rouge `log/v7-followups-rouge.log`, verte
      `log/v7-followups-vert.log`. Un refus mal nommé de mon fait (`texteLibre` rendait
      `FOLLOWUP_TITLE_LENGTH` sur un `decided_by` non texte) est consigné et corrigé **en place** par un
      paramètre `code` — la liste des codes est celle de `0032`, pas celle du test.
- [x] **T021** `src/lib/crm/relance-policy.ts` + `src/lib/crm/followup-message.ts` — politique **`per_case`
      par défaut** (D-3 : la cadence pré-approuvée est **rendue atteignable**, pas activée ; une politique
      signée exige auteur + date sinon **refus**) ; message → **contrat** de ligne d'outbox (sujet/corps
      bornés, `dedupeKey` déterministe, **aucun** `fetch`). **4** tests.
      → **joué, 4 + 4 tests** : `log/v7-e6-t021-rouge.log`, `log/v7-e6-t021-vert.log`.
      `automationAllowed` rend `allowed: false` **littéral** ; depuis T025 son motif **nomme** ce qui a été
      vérifié (cadence, signataire, date) — une refus sans origine serait indatéable à l'écran, et le
      passage a fait repasser la garde `eslint` de 49 à **48** avertissements (mot compté, pas décrété).
- [x] **T022** Garde d'**absence d'I/O** sur les modules purs nouveaux de `044` (motifs interdits `fetch`,
      `node:fs`, `node:net`, `process.env`, `new Date()` hors paramètre ; commentaires et chaînes retirés
      **avant** jugement) **et démontrée capable de rougir**. Patron mesuré `pricing/absence-io.test.ts`.
      **1** test de plus que le strict besoin : la rougeur **jouée**.
      → **ORDRE DIT, PAS RAVALÉ** (principe VI) : T022 est joué **après** T023/T024, à dessein — la garde
      couvre les **six** modules purs de `044` (`crm/pipeline.ts`, `crm/followups.ts`, `crm/relance-policy.ts`,
      `crm/followup-message.ts`, `erp/installments.ts`, `erp/reconcile.ts`) et l'aurait été deux fois sinon.
      → **joué, 6 tests** (`src/lib/absence-io-044.test.ts`) : `log/v7-t022-rouge.log`, `log/v7-t022-vert.log`.
      Compte : **4 failed / 2 passed** d'abord (rouge jouée sur un fichier **réel**, `crm/repository.ts`
      temporairement engagé dans la liste), puis **6 passed** et **547 passed** sur les suites pures
      (47 → 48 fichiers). Portes froides : `tsc` **EXIT=0**, `eslint` **0 / 48 avertissements**
      (compte mesuré du dépôt, le nouveau fichier n'y ajoute **rien**).
      **Ce que la rougeur a trouvé**, consigné parce que c'est le seul intérêt d'une rougeur jouée :
        1. la garde **transitive** mord plus loin que le texte des six modules — la cible
           `@/lib/projects/repository`, atteinte par un rappel, a été désignée pour `@/lib/db`, `drizzle`
           **et** `new Date()` ;
        2. une de mes assertions était fausse (`PORTS_INTERDITES` jugée sur la **ligne** d'import au lieu
           du **spécificateur** : `db` y est suivi d'un `"`, donc le motif ne matche pas) — corrigée en
           jugeable sur le spécificateur, seule chose que le compilateur résout, garde non relâchée ;
        3. le **contingent d'horloge** est né d'une rougeur qui n'aurait pas dû passer : `erp/schedule.ts`
           lit l'heure en **un** endroit (`todayIsoUtc`, `:133`) et c'est la passerelle du jour du dépôt.
           Deux mauvaises réponses refusées (mettre la cible hors garde, ou retirer `new Date()` des
           motifs) ; la liste `TOLERANCES_HORLOGE` nomme le fichier, **1** occurrence maximum (mesurée),
           sa raison, et mord dans les deux sens — hors liste = rouge, entrée morte = rouge. Les six
           modules restent jugés **sans concession** sur l'horloge.
      Écart de patron **dit** : `043` fermait par le **dossier**, `044` ferme par le **graphe** — la loi
      FR-003 de *rappeler* l'arithmétique prouvée interdit la fermeture géographique (voir l'en-tête du
      test). Les trois motifs propres à `044` (`setInterval(`, `setTimeout(`, le mot `cron` en code
      exécutable) encodent D-3/D-5 et la ligne de `0032` : « aucun cron, aucun planificateur ».
- [x] **T023** `src/lib/erp/installments.ts` — **rappelle** `assertScheduleLines` et `scheduleAmounts`
      (`pricing/schedule.ts`, aucune re-rédaction de la somme ni du solde), résout les dates par déclencheur,
      contrôle la somme contre `total_cents`, refuse au nommage (`position`, `share_bps`, `trigger_kind`).
      **5** tests.
      → **joué, 11 tests** ; `log/v7-e8e9-rouge.log`, `log/v7-e8e9-vert.log`. La somme et le solde ne sont
      **pas** redits ici : `buildInstallments` rappel `assertScheduleLines`, et le refus `SCHEDULE_SHARE_SUM`
      qui sort est celui de `pricing/schedule.ts`. Une date d'ancêtre absente est refusée
      (`INSTALLMENT_ANCHOR_MISSING`) au lieu d'être inventée — invariant 3.
- [x] **T024** `src/lib/erp/reconcile.ts` — état **dérivé** par échéance, capacité restante par échéance,
      « acompte encaissé ? » (FR-008), trop-perçu = anomalie **dite**. **Test de non-duplication** : le même
      calcul rendu par `erp/schedule.ts` et par `reconcile.ts` est **égal** (patron `signals.delegation.test.ts`).
      **5** tests.
      → **joué, 8 tests**. Non-duplication **prouvée par égalité** : `installmentCapacityCents` égale
      `outstandingCents` de la feature 018 sur la même entrée, et `reconcileDocument.settlement` égale
      `settlementOf`. Rouge consignée : mon propre cas « en retard » déclarait `totalCents: 1 000 000` avec
      une seule ligne à 300 000 et tombait sur `RECONCILE_PLAN_TOTAL` — le module avait raison, la phrase
      était fausse ; total corrigé à 300 000, re-joué au vert, garde non touchée.
- [x] **T025** `src/lib/notifications/signals.ts` additif — `fromFollowups` (relances dues/En retard,
      contenus bornés, **jamais** de montant ni d'adresse) et `fromInstallments` (échéances à rappeler),
      arithmétique **rappelée** ; `SignalsInput` enrichi **sans** régresser les kind existants. **3** tests.
      → **joué, 3 tests + 4 extensions** (`followup_due`/`installment_due`) :
        * `signals.test.ts` — 2 groupes nouveaux, 5 cas (retard vs rappel, clôture humaine = silence,
          date absente vs illisible, **bord structurel** sans montant ni destinataire, titre borné avec marque) ;
        * `signals.delegation.test.ts` — `dueStateOf` **rappelé** sur 6 paires de dates (bissextile,
          changement d'année, jour même) + la garde de texte qui exige `from "@/lib/crm/followups"` ;
        * `limits.test.ts` — 11 mesures en sus d'un côté, 13 valeurs lues **dans `0032` § 5** de l'autre,
          écart nommé en test séparé, sources portées à 8 avec leurs portées de domaine.
      Compte : `npx vitest run src/lib/notifications` → **136 passed / 0 failed** (rouge préalable
      **3 failed / 116 passed**, `log/v7-t025-rouge.log`) ; suites pures `notifications`+`crm`+`erp`+`pricing`+
      `production` → **541 passed** en 47 fichiers. Portes froides après coup : `npx tsc --noEmit`
      **EXIT=0** (`log/v7-t025-tsc.log`), `npx eslint src --ext .ts,.tsx` **0 erreur / 48 avertissements**
      (`log/v7-t025-eslint.log`).
      DEUX ROUGEURS FROITESES CONSIGNÉES (le froid les a vues, pas le vitest) :
        1. `src/lib/crm/followup-message.ts:23` importait `type RelanceTemplate` de `./pipeline` alors que
           le type vit dans `./followups` — `vitest` ne typecheck pas (esbuild efface les types), donc la
           rougeur est restée **latent depuis T021/T023** jusqu'au `tsc` froid de ce soir. Import corrigé,
           `TS2305` éteint. Leçon écrite dans T022 : la garde d'absence d'I/O ne remplace **pas** la porte
           de compilation, et l'inverse non plus.
        2. `ServerNotifications.tsx:50` — `KIND_LABELS` est un `Record<NotificationKind, string>` : la liste
           fermée de `limits.ts` **interdit** un libellé manquant à la compilation (`TS2739`), et c'est
           l'effet sur l'écran demandé par l'invariant 11 (« Relance à faire », « Échéance à rappeler »).
           Le panneau ne les affichera qu'**après** l'acte D-1 : la borne de base est encore à onze valeurs
           et refuserait `23514` une telle ligne — c'est écrit dans le composant, pas seulement ici.
      NON-RÉGRESSION : les six sources de la feature 021 rendent **les mêmes `dedupeKey`** avec et sans les
      deux sources nouvelles (test écrit pour ça). `repository.ts` ne lit pas encore `crm_followups` ni
      `erp_document_installments` (T026/T027) : `sourceOfDedupeKey` les nomme mais `read.judged` ne les
      contient pas, donc **aucune révocation** n'y est jugée — l'absence de lecture n'éteint rien, par
      construction et avant même que le store existe.

## E10 — Stores et routes gouvernées

- [x] **T026** `src/lib/crm/followups-store.ts` — lecture **tenant-en-premier**, programmation, clôture **CAS**
      (`result` posé **une fois**, second geste = `already_closed`), aucune écriture d'outbox implicite.
      `src/lib/erp/installments-store.ts` — pose/regénération **en transaction**, refus si une ligne est déjà
      rapprochée, `position` unique.
      → **joué, 21 + 17 = 38 tests.** Compte : `npx vitest run src/lib/crm/followups-store.test.ts` **21 passed /
      0 failed**, `src/lib/erp/installments-store.test.ts` **17 passed / 0 failed** ; suites pures
      `crm`+`erp`+`notifications` → **432 passed / 0 failed en 27 fichiers** contre la baseline **394 en 25**
      (＋2 fichiers, ＋38 = le compte exact des deux stores, écart justifié par comptage et non par copie,
      `log/v7-t026-vert-pur-044.log` ; le jeu élargi avec `pricing` rend **482 en 45**, `…-vert-pur.log`).
      Portes froides : `npx tsc --noEmit` **0 ligne** (`log/v7-t026-tsc.log`), `npx eslint src --ext .ts,.tsx`
      **0 erreur / 48 avertissements** — baseline exacte, aucune dérive (`log/v7-t026-eslint.log`).
      ROUGEURS CONSIGNÉES, JUGÉES SUR LE TEST, LA GARDE N'EST PAS TOUCHÉE :
        1. `log/v7-t026-rouge.log` — les deux modules n'existaient pas encore : la porte les a réclamés.
        2. `log/v7-t026-relance.log` — **5 findings** : (a) `getFollowup` lie `limit` en **troisième**
           paramètre, mon attente en comptait deux ; (b) `KernelError.invalidInput` est **400**, pas 422 — le
           422 appartient au vocabulaire `FollowupError` que **la route** mappe (précédent `crm/contacts`), la
           phrase du test a donc été corrigée en place ; (c) `not.toMatch(/mail_outbox_id/)` sur un
           `INSERT … RETURNING` était une **fausse garde** : Drizzle nomme toutes les colonnes avec `default`
           pour celles qu'on n'écrit pas — remplacée par `colonnesEcrites()`, qui apparie la liste de colonnes
           à sa liste de valeurs et n'admet **que** `[tenant_id, deal_id, channel, due_on, template_code,
           title, notes, created_by]` (elle mord dans les deux sens : la vérification a été rejouée sur une
           écriture volontaire de `mail_outbox_id`) ; (d) Drizzle **enveloppe** l'erreur du pilote
           (`DrizzleQueryError`, `Failed query: …`, `cause` conservé) — l'attente et le `pgErrorCode` portent
           maintenant le `cause` ; (e) mes propres commentaires mentionnaient `kernel_mail_outbox` : le scan
           d'absence **retire les commentaires avant de juger** (précédent 043 T017), et la garde est rejouée
           sur un faux module qui, lui, doit **mordre**.
        3. `log/v7-t026-rouge-installments.log` — **3 findings** : (a) une ligne unique à 6 000 bps lève
           légitimement `SCHEDULE_SHARE_SUM` — module juste, **monture** fausse, part portée à 10 000 ;
           (b) `h.reset()` vide aussi `h.data` : sans le document en fixture, le test « la garde a bloqué »
           retournait `not_found` avec **1** instruction au lieu de 2 — le refus serait alors le mauvais ;
           (c) `db.transaction(` se lisait dans mon docblock → même correction que 2(e) : scan **hors
           commentaires**.
      ÉCIT DIT, PAS RAVALÉ (principe VI) : la case écrit « pose/regénération **en transaction** ». Le pilote
      est `neon-http` et le dépôt compte **zéro** `db.transaction(` dans `src` (mesuré, feature 043) : la
      pose est donc jouée en **une seule instruction** — `UPDATE … WHERE` qui porte les deux gardes (total
      inchangé **et** aucune ligne rapprochée, patron `addPayment`), `INSERT … ON CONFLICT (tenant_id,
      document_id, position) DO UPDATE`, puis `DELETE` du surplus conditionné par `EXISTS (SELECT 1 FROM depose)`.
      La **propriété** demanded par la case — les gardes et les écrits ne peuvent pas s'intercaler — est tenue ;
      c'est le **moyen** qui diffère, et deux tests de garde l'imposent structurellement (les deux stores sont
      scannés hors commentaires, aucune `db.transaction(`). Le `DELETE`+`INSERT` sur les mêmes clés
      `(tenant, document, position)` dans une même instruction a été **abandonné** en cours de route : il peut
      lever `23505` contre sa propre écriture ; l'upsert l'a remplacé, motif écrit dans le docblock.
      LIMITATION NOMMÉE : rien de ce T026 n'a été **écrit** dans la base de l'atelier. `crm_followups` et
      `erp_document_installments` n'existent pas tant que `0032` n'est pas appliqué (acte **D-1**, case
      **T010**) : les deux docblocks portent la phrase `42P01`, et la porte de concurrence
      (`scripts/race-atomicity.mjs`) ne peut juger la pose que **après** D-1 — elle serait aujourd'hui rouge
      pour une raison qui n'est pas la sienne. Aucune valeur de `.env.local` lue ni affichée, aucun commit,
      aucun push.
- [x] **T027** `src/app/api/crm/followups/route.ts` (GET/POST/PATCH/DELETE, `crm:read`/`crm:write`, enveloppe
      `runGuarded`, refus **dans** l'enveloppe) + `route.test.ts` — **4** refus nommés (401 sans session,
      403 sans portée, 422 étape/canal/result hors liste, 409 clôture double).
      → **joué, 28 tests, les quatre refus rendus.** 401 sans que le dépôt soit appelé ; 403 pour `crm:write`
      seul en lecture comme en écriture ; **422** `unprocessable` portant le **code du module pur** dans
      `error.details.code` (`FOLLOWUP_CHANNEL_UNKNOWN`, `FOLLOWUP_RESULT_UNKNOWN`, `FOLLOWUP_DUE_DATE_INVALID`)
      — la route ne redonne pas un message inventé, elle **traduit** `FollowupError` ; **409** sur clôture
      double, avec les faits **relus en base** (`result`, `completedOn`, `decidedBy`) et non ceux du corps.
      Trois refus de plus, mesurés ici parce que l'écran les affichera : `closed_before_due` (409 +
      `joursAvant`), `closed_protected` en DELETE (409 + le résultat qui empêche l'effacement),
      et l'identité cross-site refusée **avant** `resolveAuth`.
      TROIS VOIES REFUSÉES PAR CONSTRUCTION, et testées comme telles : aucun `?asOf=` ne voyage jusqu'au
      dépôt (le jour du jour appartient au serveur), `mail_outbox_id` n'est nommé par **aucun** verbe
      (invariant 4 — scan du fichier **hors commentaires**, avec `setInterval`/`cron(`/`fetch(`), et
      `decidedBy` passé dans le corps n'atteint jamais l'écriture (le quatrième argument du dépôt est le
      principal authentifié).
      UNE ROUGEUR CONSIGNÉE : `log/v7-t027-premier-jouer.log` **1 failed / 27 passed** — l'assertion
      « la voie d'écriture ne rend pas d'état dérivé » était **fausse d'office** : ma monture unique
      `relance()` portait `dueState: "scheduled"`, donc le test se trompait lui-même. Corrigée en
      **deux** montures (`ligne()` sans état, `vue()` avec) : la distinction est devenue le test.
      ORDRE DIT : la route a été écrite **avant** son contrat (l'inverse de l'ordre de T026) ; le rouge
      disponible ce soir-là était donc l'assertion fausse, pas le module absent — consigné pour que le
      compte des rougeurs ne se lise pas comme un rituel.
      Portes froides : `npx tsc --noEmit` **0 ligne**, `npx eslint src --ext .ts,.tsx` **0 erreur /
      48 avertissements** = baseline exacte (`log/v7-t027-tsc.log`, `log/v7-t027-eslint.log`).
- [x] **T028** `src/app/api/erp/installments/route.ts` (GET/POST/PATCH/DELETE, `erp:read`/`erp:write`) +
      `route.test.ts` — **4** refus nommés (401, 403, 422 somme ≠ 10 000 / XOR violé, 409 ligne rapprochée).
      `src/app/api/erp/payments/route.ts` **additif** : `installmentId` optionnel validé, capacité **par
      échéance**, **aucune** voie parallèle ; test de non-régression du `over_capacity` existant.
      → **joué, 24 + 22 + 6 + 6 = 58 tests.** Les quatre refus sont rendus : 401 ; 403 (`erp:read` seul
      refuse la pose, `erp:write` seul refuse la lecture) ; **422** avec le code du module dans l'enveloppe
      (`INSTALLMENT_LINE_KIND` pour le XOR, `INSTALLMENT_POSITION`, `INSTALLMENT_TRIGGER_UNKNOWN`,
      `SCHEDULE_SHARE_SUM` pour la somme) ; **409** `reconciled` **avec le compte réellement rapproché**,
      plus `total_changed` et `position_conflict` (le `23505` de l'index unique).
      **LE TOTAL NE VIENT PAS DU CLIENT** : `totalCents` n'est pas un champ d'entrée, la route le relit sur
      le document (`getDocument`) et le scan de la voie refuse `body.totalCents`. Test clé : un corps
      portant `totalCents: 999999999` fait poser le plan sur **10 000** (le total lu), et `assertInstallmentPlan`
      juge la forme **avant** cette lecture — un XOR violé n'ouvre **aucune** I/O.
      `PATCH` **NON LIVRÉ, et c'est dit** (principe VI) : la loi d'une échéance est une loi de **somme**,
      donc retoucher une ligne sans retoucher le plan produirait un plan faux, et retoucher le plan entier
      **est** `POST`. Un quatrième verbe aurait été une seconde voie vers la même écriture (invariant 2).
      Le test de garde l'écrit dans le fichier : trois verbes, `runGuarded` trois fois, pas de `PATCH`.
      `deleteSchedule` est ajouté au dépôt de T026 pour que `DELETE` ne soit pas une promesse : **une**
      instruction, `DELETE` subordonné à `EXISTS (SELECT 1 FROM verrou)`, la garde « aucune ligne
      rapprochée » dans le `WHERE` du verrou, et le refus nommé après coup par relecture (5 tests,
      `installments-store.test.ts` **17 → 22**).
      PAIEMENTS, additif **sans voie parallèle** : `PaymentCreateInputSchema.installmentId` (uuid,
      nullish) ; le **même** `addPayment`, la **même** instruction, avec trois gardes de plus quand une
      cible est nommée — `EXISTS` sur `erp_document_installments` rattachée à **ce** document,
      `d."total_cents" = ${total}` (le total qui a servi à résoudre la part), et la **capacité par
      échéance** comparée à la somme relue sous le verrou. Le plafond du document **reste exigé**.
      Sans cible, l'instruction ne nomme **ni** la table **ni** la colonne : c'est le test de
      **non-régression**, en plus des tests existants de la feature 018 joués **sans une assertion
      touchée** (`repository.test.ts` **25 → 31**, `payments/route.test.ts` **17 → 23**). Refus neufs :
      `installment_over_capacity` (409 + la place de la **ligne**), `installment_not_found` (404, voisin
      et absent rendus identiques), `plan_changed` (409, la part stale n'est pas utilisée).
      SIX ROUGEURS CONSIGNÉES, toutes jugées sur le test ou la porte, aucune garde affaiblie :
        1-5. `log/v7-t028-payments.log` **5 failed** — mes comptes d'instructions comptaient les
           **lectures builder** comme des instructions. Le faux de `repository.test.ts` (feature 018)
           n'enregistre **que** le SQL **nu** (`db.execute`) : `select`/`insert` consomment une étape
           sans journal. Corrigé à **1 / 2 / 1 / 0** instructions selon le chemin, avec `pending()` à
           zéro pour prouver qu'aucune écriture n'a même été tentée. Leçon écrite : ce dépôt contient
           **deux** faux au pilote, et leurs comptes ne signifient pas la même chose — `faithful-fake`
           journalise tout, celui de 018 seulement le nu.
        6. `log/v7-t027-tsc-rouge.log` — **la porte froide, pas vitest** : `position_conflict` ne porte
           pas `totalCents`, et la route le lisait quand même (`TS2339`). Le test passait, parce
           qu'esbuild efface les types et que `{ totalCents: undefined }` disparaît au JSON. Deuxième
           occurrence de la leçon écrite à T025. Fix : branches explicites par raison.
           Et `log/v7-t027-eslint.log` **49 warnings** = +1 dérive nommée (`InstallmentError` importé
           pour rien depuis que le VRAI module pur juge le XOR) : import retiré, baseline **48** rendue.
      Compte agrégé après les trois cases : `npx vitest run` **3122 passed / 22 skipped** en 246 fichiers.
      Périmètre des suites pures `crm`+`erp`+`notifications` (hors `src/app`, où vivent les contrats de
      route) : **394 → 432 → 443** (T026, puis +5 `deleteSchedule` et +6 règlements ciblés). Phrase
      d'abord écrite « 520 » et **corrigée ici** : elle additionnait des fichiers de route qui ne tombent
      pas dans ce périmètre — le compte se recalcule, il ne se copie pas.
      LIMITATION NOMMÉE : `PATCH` des échéances (ci-dessus) et, comme pour T026, **rien n'est écrit en
      base** — `erp_document_installments` et `erp_payments.installment_id` attendent l'acte **D-1** ; un
      appel live répondrait `42P01` / `22003`, et la capacité par échéance n'est **prouvée en base** que
      par T033/T034 après l'acte. Aucun commit, aucun push, aucune valeur de `.env.local` affichée.
- [x] **T029** `routes-governance.test.ts` (liste gelée des voies sans enveloppe) rejoué : **aucune** route
      nouvelle hors gouvernance — égalité d'ensemble dans les deux sens.
      → **rejoué, 6 → 7 tests, vert** (`log/v7-t027-vert.log` pour la série, et `npx vitest run
      src/lib/kernel/routes-governance.test.ts` **7 passed / 0 failed**). Mesure : **77** fichiers
      `src/app/api/**/route.ts` (la phase 046 en comptait 71 — le compte du titre a été **corrigé en
      place** avec sa date, pas laissé comme une fausse phrase). Les six exceptions gelées rendent
      **exactement** la liste triée, ni une de plus ni une de moins ; case **ajoutée** (et non retirée) :
      `crm/followups/route.ts` et `erp/installments/route.ts` sont **vues par le scan**, `estGouvernee`
      répond `true`, et elles **n'entrent pas** dans `horsGouvernance` — l'égalité dans les deux sens est
      ainsi vérifiée **pour les voies de ce soir**, pas seulement contre la liste.

## E11–E12 — Écrans (invariant 11)

- [x] **T030** `src/components/apps/Crm.tsx` — pipeline à **sept** colonnes ouvertes (quatre de plus), bloc
      **Relances** sur la fiche d'affaire (liste + « programmer » + « clore par un résultat »), options d'étape
      **lues** de `allowedStagesFrom`. **Aucun** calcul local d'étape, **aucun** bouton d'envoi.
      → **joué, vert** : `npx vitest run src/components/apps/CrmRelances.test.ts` **7 passed / 0 failed**
      (`log/v7-t030-vert.log`), périmètre touché `npx vitest run src/lib/crm src/lib/crmClient*.test.ts
      src/app/api/crm src/lib/kernel/routes-governance.test.ts src/lib/absence-io-044.test.ts src/components`
      → **243 passed / 0 failed (21 fichiers)** (`log/v7-t030-perimetre.log`) ; portes froides :
      `npx tsc --noEmit` **0 ligne** (`log/v7-t030-tsc.log`), `npx eslint src --ext .ts,.tsx`
      **0 erreur / 48 avertissements** = borne d'avant-unité exacte (`log/v7-t030-eslint.log`).
      Rouge **jouée**, trois fois, aucune affaiblie : `log/v7-t030-tsc-rouge.log` (`TS2657` — deux éléments
      enfants d'un ternaire, le `label` et le `select` de clôture), `log/v7-t030-tsc-2e-rouge.log`
      (`TS2305` — `isRelanceStage` est exporté par `crm/pipeline.ts`, pas par `crm/followups.ts` ; le
      `TS7053` derrière confirme que sans le garde, la table `RELANCE_TEMPLATE_BY_STAGE` n'est pas indexable
      par une chaîne), et `log/v7-t030-rendu.log` (1 failed / 6 : `renderToString` échappe l'apostrophe de
      « Relance d'attente » en `&#x27;` — la décodette est appliquée au **seul** texte comparé, les trois
      modèles restent demandés les trois). Dérive de compte **+2 → 50** avertissements vue une fois, ramenée
      à **48** : le `stubFetch` du test consommait ses paramètres au lieu de les laisser inutilisés.
      **Effet sur l'écran (invariant 11)**, mesuré dans le HTML rendu et dans la source :
      (1) la planche **Pipeline** rend `pipeline.columns.map(...)` — **sept** `<section>` porteuses
      (`crm-column-new` … `crm-column-relance_3`), `2xl:grid-cols-7` (`Crm.tsx:1244-1250`) ; **aucune**
      étape n'est écrite en dur dans l'écran, la liste vient de `pipeline.ts` (longueur **7** prouvée par
      T011–T013, rejouée dans `log/v7-t030-perimetre.log`) ; le pied rend les **trois** issues
      (`crm-outcome-won|lost|dead`) ;
      (2) la **fiche d'affaire** ouvre un bloc `Relances` (`crm-relances-toggle-<dealId>`, `Crm.tsx:1332`,
      un seul ouvert à la fois, fermé au changement d'`epoch` comme le panneau d'identité) — nouveau
      composant `src/components/apps/CrmRelances.tsx` : liste relue (`GET`), formulaire de programmation
      (2 canaux, 3 modèles, intitulé, **jour choisi par l'humain**), clôture par un résultat (select à
      **6** `<option>` : l'appel + les 5 résultats), et la ligne close **ne propose plus** de clôture ;
      (3) les options d'étape restent **lues** de `allowedStagesFrom(full.stage)` (`Crm.tsx:1302`) — inchangé,
      et le test nomme que l'étape courante est dite « relue du serveur », jamais recomposée.
      **Aucun calcul local d'étape ni d'état** : `CrmRelances` n'appelle **ni** `canTransition`, **ni**
      `dueStateOf` ; l'état affiché est le `dueState` de `GET`, et le test le prouve en rendant une ligne
      **incohérente** (`due_on` futur + état « en retard », puis `due_on` `2026-02-30` + état « Date
      invalide ») qui s'affiche **telle quelle** — patron `ChiffrageResultat` de `C-122`. Après chaque
      écriture le bloc **relit** au lieu d'insérer : une programmation rend des faits, seule la lecture
      rend un état.
      **Aucun bouton d'envoi** : le HTML rendu ne contient ni `Envoyer`, ni `Exécuter`, ni `mailto:` ; le
      texte affiché dit « Programmer n'envoie rien : … l'envoi se décide dans la voie e-mail gouvernée »
      (FR-008 : la condition est **dite** à l'écran). La couche navigateur est ajoutée à `crmClient.ts`
      (`GovernedFollowup` / `GovernedFollowupView`, `listCrmFollowups`, `createCrmFollowup`,
      `closeCrmFollowup` — lignes 501-602) et ** sépare les deux formes** : `dueState` est **exigé** en
      lecture et **absent** en écriture, une ligne sans état lisible lève `CrmClientError` au lieu d'afficher
      une case vide. L'URL testée porte `dealId`, `limit`, `openOnly` et **ni** `tenantId` **ni** `asOf`/
      `today`. `deleteCrmFollowup` a été **retiré** sitôt écrit : `T030` ne demande pas de suppression à
      l'écran et un chemin client sans consommateur est du poids mort (la voie `DELETE` de la route reste
      livrée et prouvée par T027).
      Ajout au module pur : `DUE_STATES` + `isFollowupDueState` (`crm/followups.ts`) — la liste fermée des
      cinq états dérivés, pour que le navigateur **juge** la valeur relue au lieu de la deviner ; la garde
      d'absence `absence-io-044.test.ts` passe toujours sur les six modules (7 fichiers de périmètre, vert).
      Limitation **dite** : tant que l'acte **D-1** n'est pas joué, `crm_followups` est absente de la base de
      l'atelier — à l'ouverture du bloc, l'écran rendra le refus de la route (`42P01` derrière
      l'indisponibilité), **pas** « Aucune relance sur cette affaire » ; le trajet complet réseau → base se
      joue en T034 après l'acte.
- [x] **T031** `src/components/apps/Erp.tsx` — **Échéancier** du document : lignes, part **ou** montant,
      déclencheur, date, état **dérivé**, somme **relue du serveur**. Et `ServerNotifications.tsx` : les
      deux nouveaux kinds de signaux s'affichent, **sans** bouton d'exécution ni de relance (la ligne `:26`
      du fichier reste vraie).
      → **joué, vert** : `npx vitest run src/components/apps/ErpEcheancier.test.ts
      src/components/os/ServerNotifications.test.ts` **14 passed / 0 failed** (10 + 4,
      `log/v7-t031-vert.log`) ; périmètre touché `npx vitest run src/lib/erp src/lib/erpClient*.test.ts
      src/app/api/erp src/lib/notifications src/lib/crm src/lib/pricing src/lib/absence-io-044.test.ts
      src/lib/kernel/routes-governance.test.ts src/components` → **649 passed / 0 failed (60 fichiers)**
      (`log/v7-t031-perimetre.log`) ; socle agrégé `npx vitest run` → **3144 passed / 22 skipped
      (249 fichiers joués + 4 fichiers d'intégration sautés)** (`log/v7-t031-socle.log`) — le compte se
      **refait**, il ne se copie pas : **3122** (relevé d'après T028) **+ 1** (le test de garde ajouté par
      T029) **+ 7** (`CrmRelances.test.ts`, T030) **+ 14** (les deux suites de ce soir, 10 + 4) =
      **3144**. Aucun écart à justifier. Portes froides : `npx tsc --noEmit` **0 ligne**
      (`log/v7-t031-tsc.log`), `npx eslint src --ext .ts,.tsx` **0 erreur / 48 avertissements** =
      baseline exacte (`log/v7-t031-eslint.log`).
      ROUTAGE DIT (principe VI) : la case nomme `Erp.tsx`, le plan § 2.4 nomme la surface — « **sur le
      détail d'un document** ». Le détail est tenu par le module Facturation de l'ERP : le bloc se monte
      donc **là** (`Facturation.tsx`, après la liste des règlements), et `Erp.tsx` porte l'en-tête qui
      l'écrit (aucun onglet nouveau, aucune `AppId` nouvelle). Nouveau composant
      `src/components/apps/ErpEcheancier.tsx` ; `AlertRow` de `ServerNotifications.tsx` passe en `export`
      **pour être jugée au rendu** (seule pièce du panneau qui rende un `kind`), et la ligne `:26` du
      fichier n'a **pas** bougé de place ni de sens.
      **Effet sur l'écran (invariant 11)**, mesuré dans le HTML rendu et dans la source :
      (1) le détail d'un document rend une **table d'échéances** (`erp-echeance-<id>`) avec, par ligne :
      le **rang** et l'intitulé, le **déclencheur** (libellé lu de `installments.ts`), le **jour** — date
      rendue pour une échéance « à date fixe », et pour une conditionnelle le décalage **avec son ancre
      manquante** (`30 j après la livraison — ancre non constatée`), la **promesse** (part `30.00 %
      (3000 bps)` **ou** montant, jamais les deux), le montant **résolu**, ce qui est **réglé**, ce qui
      **reste**, et l'**état dérivé** (`erp-echeance-state-<id>` : « Non réglée » / « Partiellement
      réglée » / « Réglée ») plus le retard en jours quand le serveur en rend un ;
      (2) le **pied de somme** (`erp-echeancier-totals`) rend le total du document, l'encaissé, le reste
      **aux échéances**, l'état de règlement, le retard agrégé, **tels que relus** ; s'y ajoutent deux
      limitations affichées (`invariant 14`) : l'encaissé **sans échéance ciblée** et le **trop-perçu**,
      ligne par ligne, dit comme anomalie et non comme un crédit ;
      (3) le centre de notifications rend les deux kinds neufs — « **Relance à faire** » et
      « **Échéance à rappeler** » — et **rien d'autre** que ses deux gestes.
      **Aucun calcul client, et c'est gardé** : le bloc n'appelle **ni** `settlementOf`, **ni**
      `scheduleAmounts`, **ni** `computeDocumentTotals`, **ni** `installmentStateOf` ; l'état affiché est
      le `state` de `GET`, prouvé par un rendu **incohérent** (`paid` alors qu'il reste 4 000,00 → l'écran
      montre « Réglée » **et** le reste servi, plus « Retard 12 j »). La distinction est écrite dans la
      loi 4 ajoutée à l'en-tête de `erpClient.ts` : les totaux de **document** restent recalculés par la
      fonction partagée (loi 3, feature 018), les sommes d'**échéancier** sont lues, parce que leur somme
      est **déjà jugée dans le chemin de lecture du serveur** (`readSchedule` rappelle
      `buildInstallments` → `assertScheduleLines`) et que le jour qui dérive l'état n'existe que là.
      `getDocumentSchedule` exige `state` dans la liste fermée (`INSTALLMENT_STATES` / `isInstallmentState`
      — ajout au module pur `erp/reconcile.ts`, même raison que `DUE_STATES` en T030), exige un `asOf`
      non vide, juge `settlement` dans `SETTLEMENTS`, refuse une monnaie flottante, et rend `aggregate` à
      `null` quand aucun plan n'est posé. L'URL testée porte `documentId` et **ni** `tenantId` **ni**
      `asOf`/`today`.
      **Aucun bouton d'exécution ni de relance, mesuré** : le bloc Échéancier ne rend **aucun**
      `<button>` (compte = 0) et dit lui-même « Cet écran lit et n'encaisse rien » ; le panneau de
      notifications rend **vingt-six** boutons pour treize lignes, d'étiquettes exactement
      `Marquer lu` et `Écarter`, et une ligne `dismissed` n'en rend **plus aucun**.
      TROIS ROUGEURS **JOUEES**, aucune garde affaiblie :
        1. `log/v7-t031-rendu-rouge.log` — le grep de mots a rougi sur **le titre de ma propre fixture**
           (« devis à relancer »), pas sur le composant. Leçon écrite dans l'en-tête du test : un grep de
           mots sur un rendu mêle la chrome de l'écran et les données qu'il affiche ; la garde qui mord
           est l'**extraction des étiquettes de boutons**. Fixture rendue neutre **et** assertion
           structurelle ajoutée — la rougeur a produit une garde plus forte, pas un compte plus bas.
        2. `log/v7-t031-tri-rouge.log` — `[...new Set(etiquettes)].sort()` compare `["Marquer lu",
           "Écarter"]` et non l'ordre de mon attente : `É` (U+00C9) trie **après** `M`. Le jeu était bon,
           l'ordre écrit était mon goût. Corrigé en place avec son motif.
        3. `log/v7-t031-tsc-rouge.log` — **la porte froide, pas `vitest`** (troisième occurrence de la
           leçon de T025/T027) : **5 lignes**, trois fautes latentes — `TS2322` dans `erpClient.ts`
           (`value.settlement` reste `unknown` après un `SETTLEMENTS.includes(... as Settlement)` : le
           narrow ne traverse pas ; remplacé par `asSettlement`, qui **rend la valeur étroite** au lieu
           de la forcer), et deux dans le test (`TS2352` / `TS2698` : une monture « illisible » fabriquée
           par cast d'interface → `Record`, puis un spread sur `unknown`). Les deux montures sont écrites
           **en forme brute** (`ligneBrute` / `agregatBrut`) : un cast commode aurait annulé le défaut que
           ces tests cherchent à produire.
      `npx vitest run` ne voyait **aucune** de ces trois fautes : le vert du soir est joué **après** le
      froid, dans cet ordre. Le périmètre a été rejoué après correction : **642 → 649** sur les fichiers
      passés, l'écart est exactement les **7** tests de `routes-governance`, seul fichier ajouté entre les
      deux jeux (59 → 60 fichiers).
      LIMITATION **DITE** : `T031` ne demande **pas** de formulaire de pose à l'écran — l'écran **lit**.
      La voie d'écriture (`POST`/`DELETE` de `/api/erp/installments`) est livrée et prouvée par **T028**,
      et la pose d'un échéancier de preuve se joue en **T033** (sonde live) puis **T034** (E2E), après
      l'acte **D-1**. Tant que `0032` n'est pas appliqué, `erp_document_installments` est absente de la
      base de l'atelier : le bloc rendra le **refus** de la route (`42P01` derrière l'indisponibilité),
      jamais « aucun échéancier » — une panne ne se déguise pas en vide. De même les deux kinds de
      signal ne sont **visibles** qu'après l'acte : la borne de base est encore à onze valeurs
      (`23514` refuserait une telle ligne) — ici c'est le **rendu** qui est prouvé, pas la production.
      Aucun commit, aucun push, aucune valeur de `.env.local` lue ni affichée.
- [x] **T032** **Rendu testé hors navigateur** (patron `C-122` : composants montés, `fetch` simulé) + greps
      de garde : « pas de recalcul client », « aucun `fetch` dans un module pur », « aucun bouton d'envoi ».
      **2** tests.
      → **COMPTE TENU, PAS REJOUE** : les **2** tests sont les greps de garde. Le « rendu testé hors
      navigateur » demandé par la même case est **déjà** joué et compté — `CrmRelances.test.ts` **7**
      (T030), `ErpEcheancier.test.ts` **10** + `ServerNotifications.test.ts` **4** (T031) = 21 tests de
      rendu, à `log/v7-t030-vert.log` et `log/v7-t031-vert.log`. Les refaire ici eût été gonfler un
      compte, pas prouver quelque chose : `src/components/apps/ecrans-gardes-044.test.ts` apporte
      exactement ce que le rendu **ne voit pas**, la **structure des fichiers**.
      → **joué, vert** : `npx vitest run src/components/apps/ecrans-gardes-044.test.ts` → **2 passed / 0
      failed** (`log/v7-t032-vert.log`) ; **rouge jouée après la première verte, et l'ordre est consigné**
      (`log/v7-t032-rouge.log`) : le premier jet du fichier portait **3** tests (le budget de la case est
      **2**), la verte a donc été vue avant la rouge ; le compte ramené à 2, la morsure a été jouée : un
      `{settlementOf(schedule?.lines ?? [])}` et un `<button type="submit">Envoyer le rappel</button>`
      ajoutés **pour de vrai** dans `ErpEcheancier.tsx` → **2 failed**, la garde nommant le fichier, le
      motif et le compte (`{"fichier":"…ErpEcheancier.tsx","nom":"settlementOf","compte":1}` et
      `{"…","verbe":"Envoyer","compte":1}`), puis dépôt rendu à son état mesuré et vert rejoué. Aucun
      résidu vérifié après rejeu (`grep` du couple de motifs sur le composant).
      → **portes froides, dans l'ordre** : `npx tsc --noEmit` **EXIT=0, 0 ligne**
      (`log/v7-t032-tsc.log`) — la leçon de T031 est **appliquée**, pas rejouée : la garde est écrite
      sans cast d'`unknown` du premier coup, donc **aucune** rougeur froide à nommer ce soir, et le
      fichier de test n'a pas été « validé » par `vitest` seul ; `npx eslint src --ext .ts,.tsx`
      **EXIT=0, 48 problems (0 errors, 48 warnings)** = compte exact du socle, le nouveau fichier n'y
      ajoute **rien** (**0** ligne citant `ecrans-gardes-044` dans `log/v7-t032-eslint.log`).
      → **comptes recalculés** : périmètre touché (mêmes fichiers qu'en T031) **651 passed / 0 failed
      (61 fichiers)** (`log/v7-t032-perimetre.log`) = 649 + **2**, 60 + **1** ; socle agrégé
      `npx vitest run` **3146 passed | 22 skipped** (`log/v7-t032-socle.log`) = 3144 + **2**, skipped
      inchangé. Non-régression donc **mesurée**, pas affirmée.
      → **LE PÉRIMÈTRE DE LA GARDE EST MESURÉ AVANT D'ÊTRE ÉCRIT** (`log/v7-t032-sonde.log`,
      `log/v7-t032-sonde2.log`, `log/v7-t032-sonde3.log`, `log/v7-t032-sonde4.log`, sondes tenues dans
      `log/` parce qu'elles sont la preuve des attentes) :
        1. les trois écrans 044 rappellent **zéro** fonction de dérivation et **zéro** lecture d'horloge
           dans leur code exécutable — l'attente est un **fait**, et la garde n'a pas été rabotée pour
           passer ;
        2. **les commentaires sont ôtés avant jugement, et ce n'est pas un détail** : `CrmRelances.tsx`
           **nomme** `dueStateOf` dans sa prose (« il ne rappellerait `dueStateOf` ») et
           `ErpEcheancier.tsx` nomme **huit** fonctions de dérivation dans son bloc de documentation.
           Juger la prose eût fait rougir la garde sur une phrase vraie — même raison, même retrait que
           T022 ;
        3. `Facturation.tsx` rappelle `settlementOf` **une** fois : **légitime** (loi 3 de `erpClient.ts`,
           feature 018 — les **totaux de document** se refont par la fonction pure partagée, les
           **sommes d'échéancier** se **lisent**, loi 4 écrite en T031). L'exclure en silence eût caché
           la frontière ; elle est donc **nominée et contingentalée dans les deux sens** (0 rappel =
           exception morte = mensonge sur l'état du dépôt, 2 = un second recalcul installé), sur le
           patron de `TOLERANCES_HORLOGE` de T022 ;
        4. surface **comptée** : `<button>` = **1 / 0 / 3** et `type="submit"` = **1 / 0 / 0** sur
           `CrmRelances` / `ErpEcheancier` / `ServerNotifications`. Le seul submit est celui de la
           **pose** (`CrmRelances.tsx:345`) et sa phrase rendue (`:356`, « Programmer n'envoie rien »)
           est la preuve visible de l'invariant 4 ; le bouton « Réveiller » de `ServerNotifications.tsx:190`
           **déclenche une lecture** et son `title` (`:188`) dit lui-même « N'exécute, ne relance et
           n'approuve rien ».
      → **LES MOTIFS NE SONT PAS COPIÉS DE T022** : chez T022, `client`, `route` et `session` sont des
      portes (un module de calcul ne doit ni appeler le réseau ni ouvrir de session) ; les **reprendre
      pour un écran** eût été une garde qui rougit d'existence, un écran n'existant **que** par sa porte
      `*Client`. La liste d'interdits d'écran porte donc la **base** et l'**écriture** (`@/lib/db`,
      `drizzle`, `neondatabase`, `repository`, `-store`, `outbox`, `kernel`, `node:fs|net|child_process`),
      et la moitié **positive** fait le reste : **12** spécificateurs fermés, mesurés sur les **16**
      importations réelles des trois écrans.
      → **leçon de T031 appliquée au grep** : les verbes d'envoi sont jugés sur le **code exécutable** et
      non sur le rendu, parce qu'un mot-outil sur une sortie mélange l'habillage et les données affichées
      (rouge 1 de T031 : `/Relancer/i` mordait le **titre d'une fixture**). Un compte de `<button>` ne se
      laisse pas abuser par le mot « relance » dans un libellé de document.
      **EFFET SUR L'ÉCRAN (invariant 11)** : **aucun changement de rendu** — cette unité n'ajoute ni
      ligne ni libellé. Son effet écran est **défensif et mesurable** : la surface des trois écrans 044
      est désormais **gelée au compte** (1 / 0 / 3 boutons, 1 formulaire), donc un bouton de plus sur un
      écran de relance ou d'échéancier, un rappel de `dueStateOf`/`settlementOf` dans un composant ou un
      `fetch` dans un module pur **rougira un test** au lieu de passer inaperçu entre deux campagnes.
      LIMITATIONS **DITES** : (a) la liste des dérivations est **nominative** — un recalcul écrit « à la
      main » (`lignes.reduce((s, l) => s + l.amountCents, 0)`) ne serait **pas** désigné ici ; ce que
      cette garde tient est la **frontière des responsabilités** (le serveur dérive, l'écran lit), pas une
      preuve d'arithmétique, qui est celle des suites de rendu T030/T031 et du trajet live T033/T034 ;
      (b) la garde du compte **fige ce qui est mesuré ce soir** : si un geste humain légitime est demandé
      plus tard, c'est le **compte** qu'on discutera, pas la garde ; (c) les portes chaudes (Playwright,
      `next build`) ne sont **pas** rejouées pour cette unité — elle ne change aucun code exécuté, et
      leur rejeu agrégé est la case **T036–T038**. Aucun commit, aucun push, aucune valeur de `.env.local`
      lue ni affichée.

## E12 bis — Preuve live et E2E (CONDITIONNELLES — D-1)

- [x] **T033** `scripts/verify-pipeline-live.ts` — **écrit** et rejouable : préflight **qui s'arrête** (sortie
      **3**, **0** assertion jouée) si `crm_followups` est absente, cinq mouvements et neuf refus nommés si
      les tables existent, **résidu compté à 0**, cloisonnement **lu depuis un tenant voisin**, **aucune**
      valeur d'environnement affichée. Log `log/v7-verify-pipeline.log`.
      **JOUÉ** : `node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-pipeline-live.ts`
      → **T033_EXIT=3** (`log/v7-verify-pipeline.log`), et le compte du log est vérifié, pas raconté :
      `grep -cE "\[OK\]|\[ROUGE\]"` → **0 assertion jouée**, `grep -cE "^M[1-5] "` → **0 mouvement atteint**,
      `grep -c "postgres://"` → **0** ; la seule ligne d'environnement rendue est
      `DATABASE_URL : présent, longueur 151 (valeur jamais affichée)`.
      **Le préflight mesure TROIS objets, pas deux** : les deux tables (`to_regclass`) **et** la colonne
      additif `erp_payments.installment_id` (`information_schema.columns`) — le rendu est
      « tables absentes : **2 / 2**, colonne … présente : **false** ». Cette troisième mesure n'est pas un
      ornement : c'est **exactement** elle qui a rougi la porte Playwright (cause établie à T036,
      `log/v7-gate-7-sonde.log` → `column "installment_id" does not exist`). Un préflight à deux objets
      aurait pu passer sur une base à moitié à jour et **mentir** sur les cinq mouvements.
      **CE QUI EST ÉCRIT, ET CE QUI N'EST PAS JOUÉ** (invariant 15 — la distinction est la case entière) :
      cinq mouvements (`M1` contact+affaire+facture relus, `M2` pose de trois lignes à 30/30/40 % avec le
      montant **résolu** et non la promesse figée, `M3` relance `mail` relue `result = null` / `dueState`
      dérivé, `M4` **0 ligne** `kernel_mail_outbox`, `M5` règlement ciblé puis état **dérivé** relu — et
      `T-F` qui mesure que le schéma de la table ne porte **aucune** colonne d'état), neuf refus nommés
      (`R1` `crm_deals_stage_chk` **en base**, `R2` `SCHEDULE_SHARE_SUM` + le plan d'avant intact,
      `R3` `INSTALLMENT_LINE_KIND` **et** `erp_document_installments_kind_chk`, `R4` pose refusée
      `reconciled` avec le **compte** rendu, `R5` `illegal_transition` puis relecture de l'étape restée,
      `R6` `closed_before_due`, `R7` `not_found` rendu **au voisin** + 0 relance vue + `readSchedule` à
      `null`, `R8` `crm_followups_closure_chk` mordu par une écriture nue `result` sans auteur, `R9`
      `deleteSchedule` refusé `reconciled`), nettoyage **explicite** des dix tables liées et résidu
      **compté** à 0 par `count()` (pas par `t.id` : `erp_number_sequences` n'a pas de colonne `id` —
      faute relevée par `tsc`, `log/v7-t033-tsc.log`). Le tout passe **`npx tsc --noEmit` → 0 ligne**,
      **avec** ce fichier : c'est la seule preuve dont cette case est capable tant que D-1 n'est pas signé,
      et elle prouve la **forméité**, pas le comportement.
      **PORTES REJOUÉES POUR CETTE CASE** : `tsc` **0** (`log/v7-t033-tsc.log`), socle **3146 passed /
      22 skipped / 0 failed** (`log/v7-t033-socle.log`) = **zéro écart** avec T036, le script vivant dans
      `scripts/` et non dans `src/`. **Une phrase du plan corrigée en place, avec son motif** : le § 2.5
      annonçait `M4` comme « relire la ligne d'outbox en `approval_required` » ; mesuré contre
      `scheduleFollowup` (`src/lib/crm/followups-store.ts:158`), programmer n'écrit **aucune** ligne
      d'outbox — le mouvement vérifie donc **0** ligne, ce qui est **plus fort** que la phrase, et la
      phrase restait fausse (`specs/044-.../plan.md` § 2.5, encart « Phrase corrigée en place »).
      **EFFET SUR L'ÉCRAN (invariant 11)** : **aucun** — ni code exécuté, ni rendu, ni compte de test ;
      l'écran qui restait cassé par l'absence de `0032` (Facturation, dépliage d'une pièce) n'est **pas**
      réparé par ce fichier, et la case le dit au lieu de le taire. **Gouvernance** : **aucune** écriture
      en base (le script s'arrête avant la première instruction d'écriture, et sa seule lecture est
      `to_regclass` / `information_schema`), aucun commit, aucun push, aucune valeur de `.env.local` lue
      ni affichée. **Rejouable tel quel dès l'acte D-1** : les cinq mouvements et les neuf refus sont
      écrits et typés, **rien n'est crédité** pour ce qui n'a pas été joué.
      → **REJOUÉ LE 04/11/2026, APRÈS L'ACTE T010 — et c'est la case qui se retourne, pas le script.**
      Même commande, `node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-pipeline-live.ts`,
      nouveau relevé `log/v8-verify-pipeline.log`. Le préflight à **trois objets**, qui rendait
      « tables absentes : **2 / 2**, colonne … présente : **false** » et sortait **3**, rend
      **`PRÉFLET 0032 — tables absentes : 0 / 2, colonne erp_payments.installment_id présente : true`** et
      laisse jouer : **les cinq mouvements sont atteints** (`M1` affaire `stage = new` + facture relue à son
      **total serveur** `FA-2026-0001 / 1 440 000`, `M2` trois lignes **3000/3000/4000 bps** avec les montants
      **stockés vides** — la part est écrite, le montant est **résolu** — et somme **10 000** jugée avant
      l'écriture, `M3` **une** ligne `crm_followups`, `result = null`, `due_on = 2026-11-04`, état **dérivé**
      `today`, `M4` **0** ligne `kernel_mail_outbox` créée par la programmation, `M5` facture émise `sent` puis
      échéance 1 à **432 000** = 3 000 bps du total, règlement accepté, `paid` / deux `unpaid`, `paid_cents` du
      document relu à 432 000, et `T-F` qui **compte 0 colonne d'état** dans le schéma).
      **Les neuf refus viennent tous** : `R1` `crm_deals_stage_chk` en base (`23514`), `R2` `SCHEDULE_SHARE_SUM`
      **et** le plan d'avant **relu à 3 lignes**, `R3` `INSTALLMENT_LINE_KIND` **et** `…kind_chk`, `R4` pose
      refusée `reconciled` avec le **compte** (1 ligne rapprochée), `R5` `illegal_transition` nommé **et**
      l'étape restée relue `qualified`, `R6` `closed_before_due` (jour attendu dans 30 jours), `R7` `not_found`
      rendu **au voisin** + `0` relance vue + échéancier `aucun`, `R8` `crm_followups_closure_chk` mordu par une
      écriture nue, `R9` `deleteSchedule` refusé `reconciled` avec le plan **entier à 3 lignes**.
      **Compte lu, pas recopié :** `grep -cE "\[OK\]" log/v8-verify-pipeline.log` → **30**,
      `grep -cE "\[ROUGE\]"` → **0**, `grep -c "postgres://"` → **0**, résidu **0** sur **11** tables comptées.
      Ce que le plan annonçait (« cinq mouvements, neuf refus ») rend **30** assertions : un mouvement juge
      plusieurs faces (écrit **et** relu, refus **et** non-écriture, refus **et** état d'avant conservé) — le
      **compte** bouge, la **garde** non. **La distinction d'invariant 15 tombe d'elle-même** : les phrases
      « CE QUI EST ÉCRIT, ET CE QUI N'EST PAS JOUÉ » ci-dessus restent **dans le fichier** avec leur date, car
      elles décrivent l'état d'avant l'acte ; ce qui les suit est le rejeu, daté et loggé.
      **Effet sur l'écran (invariant 11) : toujours aucun** — ce script ne touche ni rendu ni code exécuté ;
      l'effet écran est la case **T034**, jouée le même jour. **Gouvernance :** écritures **uniquement** dans
      deux tenants éphémères (`kelyos-v8-…` A et son voisin B), résidu compté à 0, atelier de démo non touché,
      aucun commit, aucun push.
- [x] **T034** `e2e/crm-relances.spec.ts` et `e2e/erp-installments.spec.ts` — **après** l'acte T010 :
      `programmer une relance → la voir dérivée → la clore par un résultat` et
      `poser un échéancier → rapprocher un règlement → lire l'étape` ; socle Playwright **rejoué**
      (compte comparé au relevé d'avant-unité **86 passed / 4 skipped**), jamais crédité à la feature.
      **Rejeu final du même jour : 90 passed / 4 skipped / 0 failed / 0 did not run, `PW_EXIT=0`**
      (`log/v8-socle-playwright-rejeu.log`) — le détail du delta et l'attribution des deux rouges sont à la
      suite de cette case.
      → **JOUES LE 04/11/2026, après T010 signé et joué.** Deux specs, **1** test chacune
      (`grep -c '^  test('` → 1 et 1 — pas un de plus : la case dit « le parcours », pas « le inventaire »),
      **aucune interception réseau**, opérateur réel (`provisionRealUser` → `POST /api/auth/login` → cookie
      `kelyos_session`), écritures avec `headers: { origin: BASE }`, juge **double** à chaque étape :
      l'écran **et** la base relue.
      **`e2e/crm-relances.spec.ts` — `R1`, vert `log/v8-t034-crm-2.log` (1 passed, 17,3 s) :** le vide est rendu
      **comme vide** (`crm-relances-empty`, **0** relance en base) ; la programmation passe par le
      **formulaire de l'écran** (canal, modèle, intitulé, jour) et le corps envoyé ne porte **ni tenant, ni
      auteur, ni jour de clôture** ; l'état affiché (`Programmée` / `En retard`) est relu **et** la base est
      comptée colonne par colonne pour constater qu'**aucune colonne d'état n'existe** ; la clôture **avant le
      jour** est refusée `closed_before_due` **à l'écran** et n'écrit rien ; une relance **passée** est clôturée
      par un résultat (`refused`), puis `result` / `completedOn` / `decidedBy` sont **relus en base** ; la
      **seconde** clôture sur la même relance reçoit `409 already_closed` **avec les faits réellement en base**
      (l'écran rend le *premier* résultat, jamais celui que la seconde tentative envoyait) ; et
      `kernel_mail_outbox` est compté **à chaque étape — 0**, la programmation n'envoie rien. Résidu vérifié à 0
      en `afterAll`.
      **Rouge d'abord, avec sa cause (`log/v8-t034-crm.log`) :** `crm-column-new` introuvable. Mesure : **le CRM
      s'ouvre sur l'onglet Contacts**, pas sur le pipeline. Corrigé **dans le parcours** (cliquer l'onglet
      `Pipeline` avant de déplire la file, `e2e/crm-relances.spec.ts` → `ouvrirFile`), pas en contournant
      l'écran.
      **`e2e/erp-installments.spec.ts` — `E1`, vert `log/v8-t034-erp-4.log` (1 passed, 9,0 s) :** neuf phases —
      l'échéancier **vide** est dit ; le plan (30/30/40 %) est posé par la **voie gouvernée** et la base ne
      stocke que des **parts** (`amountCents === null` lu en SQL) ; les montants attendus sont **recalculés par
      la sonde** avec `buildInstallments({ totalCents : total-du-document, lines : PLAN })` et leur somme doit
      tomber sur le total (1 440 000), **rien n'est recopié de l'écran** ; l'écran rend `part 30.00 %`, le
      montant résolu, le **retard** (`Retard 2 j`) et la ligne `erp-echeancier-overdue` ; un **règlement ciblé**
      rapproche sa ligne ; un second règlement **au-dessus** de la capacité reçoit
      `installment_over_capacity` **avec son `allowedCents`** et **n'écrit rien** ; un règlement **saisi à
      l'écran** sans échéance ciblée tombe dans `erp-echeancier-unassigned` (« rien n'est réparti au prorata ») ;
      la **re-pose** sur un plan rapproché est refusée `reconciled` **avec un plan valide à 10 000 bps** ;
      `SCHEDULE_SHARE_SUM` (3333×3) est refusé **sans entamer** le plan ; le `DELETE` est refusé `reconciled` ;
      résidu **0**.
      **Trois rougeurs avant la verte, toutes nommées et attribuées (invariant 14) :**
      (a) `400 tax_rate_not_in_pack, allowed: []` à la création de la facture — la **garde TVA** juge le **profil
      vendeur**, absent du tenant de preuve : ajouté `company:read`/`company:write` et un `PATCH /api/company`
      **réel** en `beforeAll` (`log/v8-t034-erp.log`). (b) clic sur « Encaisser » **intercepté** par le dock
      fixe (`z-[110]`) : remplacé par une activation **clavier** (`press("Enter")`, `log/v8-t034-erp-2.log`) —
      pas de `force: true`, qui aurait validé un geste que l'humain ne peut pas faire. (c) une assertion
      `toContainText` **jointe** échouée parce que le DOM rend `100,00encaissé(s) …` sans séparateur : scindée en **deux**
      assertions après lecture du JSX (`log/v8-t034-erp-3.log`), le motif est écrit dans le fichier.
      **Erreur de garde que j'ai commise et corrigée avant de jouer :** la « re-pose » testait d'abord un plan
      à **3333×3**, qui lève `SCHEDULE_SHARE_SUM` (contrôle du formulaire, dans `buildInstallments`, **avant** le
      verrou) — le test aurait donc cru prouver la garde de **rapprochement** en prouvant une autre. Le plan de
      re-pose est devenu **valide à 10 000 bps**, pour que le refus jugé soit bien `reconciled`.
      **SOCLE PLAYWRIGHT REJOUÉ, comparé au relevé d'avant-unité (86 passed / 4 skipped) — et non crédité à la
      feature.** `KELYOS_DEMO_ENABLED=1 node --env-file=.env.local node_modules/@playwright/test/cli.js test`
      → `log/v8-socle-playwright.log` : **94 tests** = les **90** du relevé (86 + 4 `prod-serve-smoke` skipped)
      **+ les 4** specs neuves de ce jour (`settings-pricing`, `erp-services`, `crm-relances`,
      `erp-installments`), compte croisé par les dates des fichiers `e2e/*.spec.ts`. Premier rendu :
      **85 passed / 4 skipped / 2 failed / 3 did not run**. Les deux rouges sont **attribuées par mesure**, pas
      par intention : `crm-relances R1` et `p062-company-settings S3` **passent seules** —
      `log/v8-socle-2rouges-seul.log` → **7 passed (43,4 s)**, `R1` en **13,7 s** et `S3` en **5,6 s** — alors
      qu'elles meurent à **30 s** dans la suite à 4 ouvriers : le budget par test
      (`playwright.config.ts:16`, `timeout: 30_000`) est consommé par les chargements de page, pas par une
      attente qui aurait échoué. Preuve du même effet sur une spec **verte** : `erp-installments E1` rend
      **29,4 s** dans la suite (`log/v8-socle-playwright.log:22`) pour 9,0 s seule. **Correction apportée au
      budget seulement** (`test.setTimeout(90_000)` dans les deux specs T034, sur le modèle de
      `e2e/lot18-operator-core.spec.ts:80` et `e2e/orchestrated-approval.spec.ts:60`), **aucune assertion ni
      aucun timeout propre relâchés**, et `p062 S3` n'est **pas** touchée : elle n'est pas de cette feature.
      **Rejeu joué après correction** — `log/v8-socle-playwright-rejeu.log`, même commande exacte :
      **90 passed / 4 skipped / 0 failed / 0 did not run**, `PW_EXIT=0`, **3,1 m**. Les **4** skips sont
      toujours les **mêmes** (`e2e/prod-serve-smoke.spec.ts`, lignes 94/102/114/146, constantes du relevé
      d'avant-unité) — vérifié dans le log, pas supposé. Le delta contre les **90** tests d'avant-unité est
      donc exactement **+4 passés** : les **4** specs neuves, nommées et chronométrées dans ce rejeu —
      `settings-pricing P1` **16,8 s**, `erp-services S1` **11,0 s**, `crm-relances R1` **26,7 s**,
      `erp-installments E1` **23,3 s**. Les deux anciennes rouges sont vertes : `R1` passe à **26,7 s** sous
      son budget de **90 s** (et non tué à 30 s), et `p062 S3`, que **je ne touche pas**, repasse — sa
      rougeur d'avant-correction était donc bien un effet du budget partagé, pas de cette feature. Aucun
      compte du socle n'est porté au crédit de T034 : **le socle dit « rien n'est cassé », pas « c'est
      prouvé »** ; ce que T034 revendique tient dans **2** specs et **2** tests verts, avec leurs logs nommés.

## E13 — Catalogue, portes agrégées, registres

- [x] **T035** Entrée catalogue `pipeline-suivi-echeances` : **numéro rendu par la mesure** de l'audit
      (`30` moteurs / max `29` au 03/11 → `#30`, **31ᵉ** à l'inventaire), preuves `exact`, statuts **dicités
      par la mesure**, limitations qui **nomment** ce qui reste hors service ; garde de fraîcheur `specs/041`
      appliquee ; audit → `total : 0`.
      → **LE NUMÉRO VIENT DE LA MESURE, PAS D'UNE INTENTION** : `log/v7-t035-audit-avant.log` (avant
      l'entrée) rend **30** moteurs recensés et un `legacyNumber` **maximal de 29** — le numéro libre
      suivant est donc **30**, et l'entrée devient la **31ᵉ** de l'inventaire. Même discipline qu'en
      `specs/043` pour `#29` : le numéro est **constanté**, pas décrété.
      → **26 preuves, 26 exact** : `log/v7-t035-audit.log`, bloc isolé par `log/v7-t035-sonde.mjs` —
      `#30 pipeline-suivi-echeances IMPLEMENTED/UNIT-PASSED COMPLETE`, **exact : 26**, `ABSENT : 0`,
      `IMPRECIS : 0`, `hors dépôt : 0`, `prose : 0` ; dénominateurs agrégés **31** moteurs /
      **213** preuves déclarées / **199** chemins exacts ; garde de fraîcheur `specs/041`
      (`src/lib/catalogue/evidence.test.ts`, jouée dans le suite `src/lib/catalogue`) →
      **121 passed / 0 failed (6 fichiers)**, `log/v7-t035-catalogue.log` ; violations d'invariant
      **`total : 0`**. Les **cinq** premières preuves écrites **par groupes** (`{a,b}.ts`, patron de
      l'entrée `#29`) couvraient **13** fichiers mais l'audit **ne résout que le premier membre** de
      chaque groupe : le verdict `COMPLETE` ne prouvait donc que **5** fichiers sur 13. Les groupes ont
      été **dépliyés** en 26 chemins nommés — le compte déclaré est passé de **18** à **26**, tous `exact`.
      → **STATUTS DICTÉS PAR LA MESURE** : `IMPLEMENTED` / **`UNIT-PASSED`**, **pas** `PROVEN` et **pas**
      `PROVEN-LIVE` : la seule porte jouée est celle des tests, `drizzle/0032` n'étant **pas** appliqué
      (acte **D-1** non consigné), donc **aucune** ligne `followup_due` / `installment_due` n'a été rendue
      en base et `scripts/verify-pipeline-live.ts` (T033) n'a **pas** de preuve live à citer. Six
      limitations **nomment** ce qui reste hors service : l'absence de preuve live et l'absence des deux
      specs e2e (suspendues, pas oubliées), les deux `kind` **rendus mais jamais produits**, l'absence
      d'envoi/minuteur/cron (D-3, D-5), la frontière du recalcul (loi 3 vs loi 4), et la pose d'un
      échéancier de preuve non demandée à l'écran.
      → **Révisé le 04/11/2026, après l'acte D-1 (T010) — le paragraphe ci-dessus reste écrit avec sa date et
      sa prémisse levée.** `#30` passe de `UNIT-PASSED` à **`PROVEN-LIVE`** pour les trois mêmes raisons
      **mesurées** : `drizzle/0032` est **appliqué** (`log/v8-apply-0032.log`, rejeu `…-rejeu.log` à
      **0 écart**), `scripts/verify-pipeline-live.ts` est **écrit et joué** — **30 assertions / 0 rouge**
      (`log/v8-verify-pipeline.log`) — et les **deux** specs e2e existent et passent dans le socle
      (`e2e/crm-relances.spec.ts` `R1`, `e2e/erp-installments.spec.ts` `E1`). Cinq preuves de plus entrent dans
      l'entrée (le script d'acte, le script de preuve, `src/app/api/erp/payments/route.ts` et les deux specs),
      toutes **résolues** par la garde de résolution réelle. Les limitations passent de **6** à **5** et sont
      **réécrites pour ce qui manque encore** : **aucun envoi**, **aucun planificateur**, **les deux `kind`
      acceptés en base mais sans aucun producteur**, **`SC-004` non tenu dans sa lettre** (décision du
      propriétaire), le non-recalcul client et la voie `DELETE` non demandée à l'écran. Les trois limitations
      d'avant — « preuve live non jouée », « e2e suspendues », « la borne refuse `23514` tant que `0032` n'est
      pas joué » — sont **levées par mesure**, et la troisième est remplacée par son contraire constaté : la
      borne est **élargie** (`kernel_notifications_kind_chk` **11→13**), donc le refus n'existe plus, **mais
      personne n'émet ces lignes**. Audit rejoué : **`total : 0`** · **221** preuves · **207** exact ·
      **`PROVEN-LIVE` 26** (`log/v8-gate-g6-catalogue-revision.log`).
      → **ACCIDENT CONSIGNÉ, CORRIGÉ EN PLACE AVANT TOUTE VERTE** : le premier jet de l'entrée portait un
      `errorContract` **inventé de neuf codes** (`RELANCE_TROP_LOIN`, `MODELE_INCONNU`,
      `PARTS_ET_MONTANTS`, `SOMME_PARTS`, `ANCRE_NON_CONSTATEE`…) et **une permission que nul n'exige**
      (`settings:read`), plus une phrase fausse deux fois (« treize refus nommés sur les **trois** voies
      d'écriture »). Rattrapé **par la mesure** (`grep` des modules et des deux routes, pas de la
      mémoire) : **24** codes domaine réels (`FOLLOWUP_*` ×10, `INSTALLMENT_*` ×7, `RELANCE_POLICY_*` et
      `RELANCE_CADENCE_*` ×5, `RECONCILE_*` ×2), six raisons de conflit nommées
      (`already_closed`, `closed_before_due`, `closed_protected`, `reconciled`, `total_changed`,
      `position_conflict`) et **quatre portées seulement** — `SCOPE.crmRead`/`crmWrite`
      (`src/app/api/crm/followups/route.ts:71,109`), `SCOPE.erpRead`/`erpWrite`
      (`src/app/api/erp/installments/route.ts:92,107`), `crm:read` pour la vue
      (`src/app/api/crm/pipeline/route.ts:14`). **CE QUE ÇA DIT DE L'OUTIL, et c'est le seul intérêt de
      l'aveu** : l'audit de `041` juge des **chemins**, pas des **codes** — un `errorContract` faux ne
      rougit **rien** et passe avec `total : 0`. La chaîne `0032 → route → catalogue` n'est donc pas
      automatiquement cohérente ; la vérification des codes reste un **geste humain nominatif**.
      → **SEPT GARDES DE COMPTE REJETÉES À 31** (`src/lib/catalogue/catalogue.test.ts`), chacune **avec sa
      raison écrite**, aucune effacée : longueur `ENGINES`, `legacyNumber` hors plage
      (`[29]` → `[29, 30]`), `totals.engines`, les deux `breakdown` (sommes = total), deux ×
      `getEngineSummaries` longueur, et `ids.size` du garde anti-fantaisie. Ce dernier, intitulé
      « candidats **30**–60 fantasmé », devient « candidats **31**–60 » **sans perdre sa morsure** : sa
      liste reste **nominative** (`29 → services-pricing`, **`30 → pipeline-suivi-echeances`**), donc un
      troisième moteur qui revendiquerait `#30`, ou un moteur inventé en `#31`, rougit — vérifié par les
      deux nouvelles assertions `toEqual(["pipeline-suivi-echeances"])`.
      **EFFET SUR L'ÉCRAN (invariant 11)** : le catalogue est **rendu** — `src/app/api/runtime/engines` et
      `src/app/api/runtime/catalogue` le lisent, et leurs suites passent (**28 passed / 4 fichiers**,
      `log/v7-t035-runtime.log`) : le panneau de runtime affiche désormais **trente et une** entrées de
      moteurs, dont la ligne « **Pipeline, Relances & Échéances** — `IMPLEMENTED` / `UNIT-PASSED` » avec
      ses six limitations lisibles. Aucun nouveau composant React : c'est le **nombre** et le **libellé**
      rendus qui bougent.
      → **portes froides et non-régression, après les corrections** : `npx tsc --noEmit` **EXIT=0, 0
      ligne** (`log/v7-t035-tsc.log`) ; `npx eslint src --ext .ts,.tsx` **EXIT=0, 48 problems
      (0 errors, 48 warnings)** = compte exact du socle, **0** ligne citant `engines.ts` ou
      `catalogue.test.ts` (`log/v7-t035-eslint.log`) ; socle agrégé `npx vitest run`
      **3146 passed / 22 skipped (250 fichiers + 4 skipped)** = le **même compte qu'avant** l'entrée
      (`log/v7-t032-socle.log`, joué à la clôture de T032 : **3146 / 22** ; `log/v7-t035-socle.log` et
      `log/v7-t035-socle-apres.log` avant/après les corrections de l'entrée) : cette case **n'ajoute aucun
      test**, elle **déplace sept compteurs** — et c'est précisément pour ça que l'écart nul est une
      preuve, pas un silence. Aucun commit, aucun push, aucune valeur de `.env.local` lue ni affichée.
- [x] **T036** **Huit portes** agrégées, dans l'ordre du plan § 6 (`tsc` **à froid**, `eslint`, socle,
      intégrations 4 fichiers, `race-atomicity`, audit catalogue, **Playwright puis** `next build`), chacune
      avec commande, compte et log nommé — et le compte **comparé** au relevé d'avant-unité.
      **SEPT SUR JOUÉES VERTES, UNE ROUGE — et la rouge est jouée, nommée et cause mesurée, pas effacée.**
      1. `rm -f tsconfig.tsbuildinfo` puis `npx tsc --noEmit` → **0 ligne, G1_EXIT=0**
         (`log/v7-gate-1-tsc-froid.log`) ; le `rm` est **prouvé** par l'état d'avant, consigné :
         `-rw-r--r-- … 404368 Nov 4 07:34 tsconfig.tsbuildinfo` — porte jouée **à froid**, pas sur cache.
      2. `npx eslint src --ext .ts,.tsx` → **0 erreur / 48 warnings, G2_EXIT=0**
         (`log/v7-gate-2-eslint.log`) = **borne d'avant-unité exacte** (`log/v7-t030-eslint.log`).
      3. `node_modules/vitest/vitest.mjs run` **sans** `--env-file` → **3146 passed / 22 skipped / 0 failed,
         G3_EXIT=0** (`log/v7-gate-3-socle.log`) contre le relevé d'avant-unité **2936 / 22**
         (`log/v6-e11-socle.log`, relevé ratifié de P067). **Écart +210 attribué, pas invoqué** : les
         `skipped` restent à **22** (les 4 fichiers d'intégration, `describe.skipIf`), **aucun test n'a été
         supprimé ni mis en skip** pour obtenir ce compte ; la trajectoire **consignée** de la feature est
         **3144 → 3146** (`log/v7-t031-socle.log` → `log/v7-t032-socle.log`, les **2** gardes de T032) puis
         **3146, 3146, 3146** (T035 avant/après, et cette porte) — le reste de l'écart (2936 → 3144) est la
         trajectoire des suites T019–T030, chacune consignée par son rouge et son vert nommés (voir la liste
         des `log/v7-*-{rouge,vert}.log` ci-dessus), **pas** un raccourci d'outillage. **Ce que ce compte ne dit
         pas** : il ne dit pas que la base est à jour — porte 4 et porte 7 le contredisent ensemble.
      4. `node --env-file=.env.local node_modules/vitest/vitest.mjs run` sur les **4** fichiers nommés
         (`rag`, `login`, `session-lifecycle`, `fail-closed`) → **4 fichiers passed / 22 tests passed /
         0 failed, G4_EXIT=0** (`log/v7-gate-4-integration.log`) = relevé d'avant-unité (`docs/GUIDE-PREUVES`
         § 1.3). **Contrôle de discrétion jouée** : `grep -ciE "postgres(ql)?://|neon|key="` sur le log →
         **0** occurrence ; la sonde de longueur ne rend que `151 caractères`, **jamais** la valeur.
      5. `node scripts/race-atomicity.mjs` → **9 PASS / 0 FAIL, G5_EXIT=0** (`log/v7-gate-5-race.log`),
         ligne de clôture rendue telle quelle : `=== RESULTS: 9 PASS, 0 FAIL ===`, résidu nettoyé par le
         script lui-même (`Deleted 8 test records`).
      6. `node node_modules/tsx/dist/cli.mjs scripts/audit-catalogue-evidence.ts` → **`total : 0`,
         G6_EXIT=0** (`log/v7-gate-6-audit.log`) ; dénominateurs mesurés : **31** moteurs recensés, **213**
         preuves déclarées, **199** chemins exacts, **4** tables de schéma committées, **0** citation
         imprécise, **0** introuvable, **6** prose, **4** hors dépôt, **31** moteurs à preuve `COMPLETE`,
         `0` SANS preuve exacte. Comparé à P067 (**30** moteurs / **187** preuves / **173** exacts) :
         l'écart est l'entrée `#30` de T035 (**+1** moteur, **+26** preuves dont **26** exactes, dont les
         **4** tables committées de `0032`). **Ce que le `total : 0` ne juge pas** : ni les codes de refus ni
         les portées (leçon consignée en T035) — la correction des faits inventés de l'entrée est celle du
         grep, pas de l'audit.
      7. `KELYOS_DEMO_ENABLED=1 node --env-file=.env.local node_modules/@playwright/test/cli.js test`
         → **83 passed / 1 FAILED / 2 did not run / 4 skipped, G7_EXIT=1** (`log/v7-gate-7-playwright.log`)
         contre le relevé d'avant-unité **86 passed / 4 skipped** (`log/v6-e11-playwright.log`).
         **Dénominateur constant** : `Running 90 tests` dans les deux cas, l'écart est **entièrement** la
         rouge, pas un test retiré. **Rouge** = `e2e/navigation-parcours.spec.ts:224` N2 (« une pièce dépliée
         renvoie vers le CRM sur SON contact ») : `locator.click` attend `erp-doc-<uuid> → erp-contact-link`
         jusqu'au timeout de 30 s. **Rejouée seule, `--workers=1` → même rouge, 30,1 s**
         (`log/v7-gate-7-n2-rejeu.log`) : **ce n'est pas une contention**, c'est un fait.
         **Cause MESURÉE de bout en bout, et elle est réelle** : `Facturation.tsx:339`
         (`Promise.all([getDocumentDetail, listPayments])`) → `src/app/api/erp/payments/route.ts:55` →
         `src/lib/erp/repository.ts:1374`, dont le `.select()` **sans liste de colonnes** (ligne 1385) émet
         **toutes** les colonnes du schéma — or `installment_id` est **déclaré** au schéma
         (`src/lib/db/schema.ts:1378`, créé par `drizzle/0032_pipeline_followups_schedules.sql:169`) et
         **absent de la base** : la sonde lecture seule rend `colonnes erp_payments présentes parmi
         {installment_id, document_id, amount_cents} : amount_cents, document_id`,
         `crm_followups en base : false`, `erp_document_installments en base : false`, et sur la forme exacte
         de la requête : **`column "installment_id" does not exist`** (`log/v7-gate-7-sonde.mjs`,
         `log/v7-gate-7-sonde.log`). Le `Promise.all` rejette donc, `setExpandedId` (`:345`) n'est **jamais**
         atteint, la ligne ne se déplie pas, le lien n'existe pas. **Ce qu'impose la règle « aucune garde
         affaiblie pour changer un compte »** : cette feature a **déplacé** l'écart schéma/base sur un
         **chemin de lecture navigateur** préexistant (`listPayments`
         est antérieure à 044) ; **aucun contournement n'a été écrit pour verdir cette porte** :
         aucune colonne retirée du `select`, aucun `try/catch` ajouté pour masquer la 500, aucune garde
         affaiblie — le remède légitime est **l'acte D-1 daté du propriétaire**, et lui seul. Ce que la porte
         prouve **contre** cette unité : les 4 fichiers d'intégration (porte 4) ne couvrent **pas** la
         liste des encaissements, et le socle (porte 3) tourne sur dépôt en mémoire — **aucune** des deux
         portes vertes n'aurait pu voir ce manque ; **seule la porte navigateur l'a vu**. C'est consigné
         comme **leçon de couverture**, pas comme hasard.
         **Rejeu du 04/11/2026, après l'acte D-1 (T010)** — même commande, `log/v8-socle-playwright-rejeu.log` :
         la rouge de cette porte est **partie sans qu'aucune ligne de code ne soit touchée pour elle**.
         Mesure dans le log : `navigation-parcours N2` **vert en 10,4 s** (ligne 56), et N1/N3/N4 verts
         aussi (**9,3 / 15,9 / 9,0 s**). Le compte rendu par le rejeu est **90 passed / 4 skipped /
         0 failed / 0 did not run**, `PW_EXIT=0` ; dénominateur **94** tests (les 90 d'avant + les 4 specs
         neuves de ce jour, nommées en T034). **Ce que ce rejeu prouve pour la porte 7** : la cause mesurée
         ci-dessus (`column "installment_id" does not exist`) était **la** cause — elle ne demandait que la
         base à jour, et le remède légitime n'était ni un `select` appauvri, ni un `try/catch`, ni une garde
         relâchée. Le compte reste **un relevé de socle**, pas une preuve de la feature : la preuve de T034
         est dans ses deux specs à elle.
      8. `node node_modules/next/dist/bin/next build` **sans** `--env-file`, **après** la porte 7 →
         **`✓ Compiled successfully in 39.0s`, `BUILD_EXIT=0`** (`log/v7-gate-8-build.log`). Le build ne
         **joue pas** la porte 7 : il compile les modules, il n'appelle pas Neon — sa verdeur ne **rénove**
         donc pas le compte Playwright et ne se substitue à lui nulle part. **Routes `/api` rendues par le
         log : 77** contre **75** au relevé P067 (`log/v6-e11-build.log`, même méthode de comptage) — écart
         **+2**, et **deux** voies seulement : `/api/crm/followups` (T027) et `/api/erp/installments` (T028).
         **Ce que la re-mesure corrige (invariant 14, écrit en place à T040)** : ce relevé annonçait
         d'abord **80 routes** et un écart **+5** dont « 3 nommément cette feature », en créditant aussi
         `/api/crm/pipeline` et les deux `/api/notifications*`. Le recomptage **par la même méthode sur les
         deux logs** rend **77** et **+2** : `/api/crm/pipeline`, `/api/notifications` et
         `/api/notifications/[id]` **étaient déjà dans les 75 du relevé P067** (vérifié : les trois lignes
         figurent dans `log/v6-e11-build.log`). La fausse phrase reste **lisible ici avec son motif** : une
         liste « triée » comptée à la main est une **affirmation**, un `grep -cE "^[├└] ƒ /api"` rejoué sur
         les deux logs est une **mesure**. `/api/erp/payments` est **étendue** (rattachement `installment_id`,
         **+6** tests) et **non comptée** comme route nouvelle.
      **Effet sur l'écran (invariant 11)** : cette case **ne change aucun code** et **rend un écran moins
      riche** que la veille aux yeux d'un humain — déplier une pièce 044 dans Facturation **ne montre plus**
      le rattachement CRM tant que `0032` n'est pas en base ; c'est l'effet **réel**, nommé ici plutôt que
      couvert par le compte de T035. **Gouvernance** : huit portes jouées **dans l'ordre du plan § 6**,
      aucune inversion (Playwright **avant** build), **huit logs nommés** rendus ci-dessus, **aucun**
      commit, **aucun** push, **aucune** valeur de `.env.local` lue ou affichée, **aucune** écriture en base.
- [x] **T037** `docs/CHAINE-PRODUCTION-CLIENT.md` § 3 **corrigé en place** avec son motif (dix étapes,
      `proposal` gardé, une table d'échéances, état dérivé non stocké, relance = ligne `crm_followups` et non
      une étape de cadence) — une fausse phrase se corrige, elle ne s'enterre pas.
      **Forme tenue** : le tableau § 3 n'est **pas réécrit** (ses lignes fausses restent lisibles, `quoted`,
      `crm_pipeline_stages`, `erp_payment_schedules` + `_lines`, « passe par l'outbox ») ; un bloc
      « **Re-mesure du 04/11/2026 (specs/044 T037) — … corrigées en place, pas effacées (invariant 14)** »
      est inséré **sous** le tableau avec **cinq** faits numérotés, chacun rendu par sa source :
      (1) **dix** étapes `new, qualified, proposal, negotiation, relance_1..3, won, lost, dead`
      (`src/lib/crm/pipeline.ts:21-32`) et **aucune** table `crm_pipeline_stages` livrée ;
      (2) **`proposal` gardé** — le `quoted` de § 3 n'existe pas, et la borne est **remplacée**
      (`DROP`+`ADD` de `crm_deals_stage_chk`, `drizzle/0032_pipeline_followups_schedules.sql:187-189`),
      parce que deux `CHECK` se cumulent en **ET** : la créer « à côté » aurait refusé chaque étape neuve ;
      (3) **une** table d'échéances (`erp_document_installments`, `0032:116`) + la colonne additif
      `erp_payments.installment_id` (`0032:169`), **pas** d'en-tête parallèle — l'en-tête **est** le
      document, dont le total vient du serveur (invariant 3) ; (4) état **dérivé** : la table ne porte
      **aucune** colonne `state`/`status`/`settled`/`paid_cents` (`src/lib/db/schema.ts:1307-1356`), l'état
      se calcule à la lecture (`src/lib/erp/reconcile.ts:32`) et la vue le **date** (`readSchedule.asOf`) ;
      (5) relance = **ligne** `crm_followups`, **0** ligne `kernel_mail_outbox` écrite par la programmation
      (`src/lib/crm/followups-store.ts:158`, « Programmer n'envoie rien ») et **0** mouvement du pipeline —
      les paliers `relance_1..3` s'ouvrent par un geste humain (`canTransition`, `pipeline.ts:165`), la
      cadence reste un **nombre de jours**, pas un emploi du temps (D-3/D-5). La **seconde** demi-phrase de
      § 3 (« une relance à date future n'est pas exécutable ») est **tenue** et nommée : `closed_before_due`.
      **Discretions ajoutées, pas seulement corrigées** : le bloc **dit** ce que la correction ne fait pas —
      rien de tout ceci n'est **en base** (`log/v7-gate-7-sonde.log` : les deux tables et la colonne
      **absentes** ; `log/v7-verify-pipeline.log` : **0 assertion jouée**, sortie **3**), l'acte s'appelle
      **D-1** et exige l'accord **daté** du propriétaire. Sans cette fin de bloc, la correction aurait
      remplacé une fausse phrase par une **vraie phrase au temps présent**.
      **Accident d'édition consigné** : la première insertion a **emporté** la phrase d'ouverture du
      paragraphe suivant (« **Le point qui rend la chaîne fiable** : `estimate_lines` porte à la fois
      `cost_cents` … »), laissant une ligne orpheline commençant par « à Kelyos : temps relevé… ». Relevé à
      la relecture immédiate du rendu, **remis en place**, et le contrôle structurel du document est
      rejoué après coup : `grep -cE "^#{2,3} "` → **14** titres, l'ordre § 0 → § 9.4 inchangé
      (§ 3 en 64, § 4 en 142), et le paragraphe **relu** rétabli mot pour mot.
      **EFFET SUR L'ÉCRAN (invariant 11)** : **aucun** — ce sont des lignes de prose dans un document de
      cadrage ; son effet est **préventif** : la prochaine unité qui lira § 3 n'écrira plus de migration
      contre une table `erp_payment_schedules` qui n'existera jamais. **Gouvernance** : aucun commit, aucun
      push, aucune valeur de `.env.local` lue ni affichée, **aucune** écriture en base.
- [x] **T038** `specs/REGISTRE.md` P068 : état **réel** rendu par la mesure (les SC tenues et celles
      **nommément suspendues** à D-1) ; **frontière réciproque** avec P067 écrite dans les deux sens ;
      `crm_deals_stage_chk` consigné comme **remplacé**, pas comme créé.
      — **JOUE le 04/11/2026.** Quatre écritures dans `specs/REGISTRE.md`, plus une dans la ligne d'index :
      (1) **Statut** de la section P068 → « admise · spécifiée · planifiée · taskifiée · **IMPLÉMENTÉE
      le 04/11/2026 — preuve LIVE suspendue à l'acte D-1** » ; le mot « LIVRÉE-PROUVÉE » n'est **pas**
      employé (invariant 15 : un label de clôture ne se décrète pas, il se mérite par les portes).
      (2) Ligne **« État réel du 04/11/2026 »** : les **huit** portes avec leur commande, leur compte et
      leur log (`tsc` à froid **0 ligne** · `eslint` **0 erreur / 48 warnings** · socle **3146/22** contre
      **2936/22** · intégrations **4 fichiers / 22 passed** · race **9/0** · audit **`total : 0`** ·
      Playwright **83 passed / 1 FAILED / 2 did not run / 4 skipped** · build **EXIT 0, 77 routes**), la
      **cause mesurée** de la rouge (chaîne `Facturation.tsx:339` → `payments/route.ts:55` →
      `repository.ts:1374` → `schema.ts:1378` → `0032:169`, rendue par `log/v7-gate-7-sonde.log`), la liste
      des **SC tenues** (`SC-002`, `SC-003`, `SC-005`, `SC-006` **au sens où la phrase l'écrit**,
      `SC-007` partiellement) et des **SC nommément suspendues** (`SC-001` moitié base, `SC-006` première
      branche `0/26`, `SC-004` et T034), et l'**écart SC ↔ livré dit au lieu d'être lissé** : le premier
      segment de `SC-004` (une relance `mail` crée une ligne d'outbox) **n'est pas** livré, la décision
      jouée étant « aucune écriture d'outbox implicite » — mesuré, le seul `insert(kernelMailOutbox)` du
      dépôt est `src/lib/mail/repository.ts:202` (feature 022) et `src/lib/crm/followup-message.ts` ne rend
      qu'un contrat. La correction **appartient au propriétaire** : elle n'est pas réécrite en silence.
      (3) Ligne **« Frontière réciproque avec P067 »** : la ligne jumelle préexistait **déjà** à P067
      (`specs/REGISTRE.md:1519`, écrite par T036 de `specs/043`) — les deux registres **se nomment l'un
      l'autre**, ce qui est le sens de « dans les deux sens » ; vérifié par la relecture des deux lignes,
      pas par une déduction. (4) Ligne **« Borne d'étape : remplacée, pas créée »** : `crm_deals_stage_chk`
      consignée comme **existante** (`0017_crm_governed.sql:73`, six valeurs, relue en base le 03/11) et
      **remplacée** par `0032:187-189` (`DROP` puis `ADD`, dix valeurs) — citation vérifiée à l'écriture :
      `grep -n "crm_deals_stage_chk" drizzle/0032_pipeline_followups_schedules.sql` rend 15, 42, 182,
      **187** (`DROP CONSTRAINT IF EXISTS`) et **189** (`ADD CONSTRAINT … CHECK ("stage" IN (`).
      (5) **Ligne d'index P068** : elle portait encore « Admise · **À spécifier** » et la phrase
      **fausse** « `varchar(30)` DEFAULT `'new'` **sans `CHECK`** ». Les deux sont **corrigées en place,
      pas effacées** (invariant 14) : la fausse affirmation reste **citée** dans la ligne, avec sa
      re-mesure en face — sinon le registre perd la trace de ce qui a rendu l'acte D-1 nécessaire.
      La ligne **« Livraison visée »** de la section porte la même correction pour `quoted` : l'étape
      **n'existe pas**, et un nom d'étape inventé aurait conduit la prochaine unité à écrire une migration
      contre une valeur que la base refuse.
      **Contrôle structurel rendu par la mesure** : table P068 = **13** lignes `|` (2 d'en-tête + 11 de
      champs, aucune perdue), l'index conserve **une** ligne par entrée. **Un accident d'outillage
      consigné, pas caché** : la première insertion a **remplacé** la ligne « Décision à trancher au P1 »
      au lieu de s'insérer avant elle ; la ligne a été **réintégrée mot pour mot** (vérifié à la relecture
      de son texte : la recommandation **(b) « cadence pré-approuvée »** et « la décision appartient au
      propriétaire, pas à l'agent » y figurent toujours).
      **EFFET SUR L'ÉCRAN (invariant 11)** : **aucun** — le registre est un document d'état ; son effet est
      que la question « où en est P068 ? » se répond par **sept portes vertes, une rouge à cause nommée,
      un acte manquant** et non par un label. **Gouvernance** : aucun commit, aucun push, aucune valeur de
      `.env.local` lue ni affichée, **aucune** écriture en base.
- [x] **T039** `specs/CHANTIERS.md` : ligne `C-123` du § 2 avec ses **cinq** cellules tenues (étapes,
      phases, tests engagés/rendus, E2E engagées/rendues), section `### C-123` en § 3 avec le tableau
      E1→E13, journal en § 5, et **aucun label de clôture volé** (invariant **15**, reçu la veille).
      Contrôle structurel après édition : `grep -nE "^#{2,3} "` + **rejeu** de `log/v0-totaux.mjs`
      avant/après, `diff` nommé.
      — **JOUE le 04/11/2026.** Quatre écritures dans `specs/CHANTIERS.md`.
      **§ 2, ligne `C-123`** : ses **cinq** cellules sont tenues et **aucune** n'est décrétée —
      *Statut* `IMPLÉMENTÉ le 04/11/2026 · PREUVE LIVE SUSPENDUE à l'acte D-1` (le mot de clôture n'y est
      **pas**, et la cellule **dit pourquoi** : la sonde `log/v7-gate-7-sonde.log` rend les deux tables et la
      colonne **absentes**) ; *Étapes* **13** (**11** jouées, **2** suspendues) ; *Phases OK* P0–P2 · P3
      **écrit, typé, journal dérivé, non appliqué** · P4–P6 **rendus et testés** · P7 **joué mais rouge à
      cause nommée** ; *Tests* **40** engagés · **179** rendus et remesurés ce jour ; *E2E* **2** engagées ·
      **0** rendue, socle **rejoué** (83/1/4) **pas crédité à la feature**. L'intitulé d'admission (« relances
      gouvernées **via l'outbox** ») porte une **correction en place** (invariant 14) : la relance est une
      **ligne `crm_followups`**, l'enfilement d'outbox **n'est pas** implicite.
      **§ 3, nouvelle section `### C-123`** : tableau **E1 → E13** (ligne par ligne : ce qui était engagé, ce
      qui a été **joué**, le **log nommé**, le **compte** rendu par ce log), puis **écart engagé/rendu**
      (40 → 179, décomposé **55 purs · 43 stores · 52 routes · 29 écrans et gardes**), **les trois cases
      ouvertes nommées une par une** (T010, T034, T040), **l'écart `SC-004` ↔ livré**, **l'accident d'outillage
      de cette case**, **ce que cette unité ne dit pas** (six énoncés qu'elle **refuse**), et **l'effet sur
      l'écran** (invariant 11 : trois surfaces apparaissent, l'unique régression du socle a sa cause en base).
      **§ 5, ligne du journal 04/11/2026** : **cinq** colonnes (Date · Chantier · Analyse · Constat · Décision),
      comme les lignes jumelles.
      **Contrôles joués, pas déclarés** : (a) `grep -nE "^#{2,3} "` → la section `### C-123` est **bien** entre
      `### C-122` (525) et `## 4. Historique` (639), et **le titre `## 4.` est rendu** — c'est le contrôle qui a
      attrapé l'accident de `C-122` la veille, il est rejoué ici ; (b) sonde `log/v0-totaux.mjs` rejouée
      **avant** (`log/v7-totaux-avant-C123.log`) et **après** (`log/v7-totaux-apres-C123.log`),
      **`SONDE_EXIT=0`** dans les deux cas, puis un troisième relevé de contrôle après toutes les éditions
      (`log/v7-t039-totaux-controle.log`) — `diff` avec le relevé « après » : **aucune différence** ;
      (c) le `diff` avant/après est **nommé** et rend **exactement quatre lignes** : le classement
      (`à ouvrir` **14 → 13**, `implémenté · preuve live suspendue` **1 → 2**), les sommes
      **262 · 467 · 32 → 275 · 507 · 34** (**+13 · +40 · +2**, précisément la ligne qui **entre dans la
      somme**, la veille `C-122` ne changeait que de **catégorie**), la liste « hors somme » qui ne contient
      plus **`C-123`**, et la ligne détaillée `[à ouvrir] étapes=- tests=- e2e=-` →
      `[implémenté · preuve live suspendue] étapes=13 tests=40 e2e=2`. **Aucun autre compteur n'a bougé** ;
      (d) le paragraphe § 2 qui mettait `C-121` **et** `C-123` hors somme est **corrigé en place** avec sa date,
      pas réécrit.
      **Mesures nouvelles jouées pour que les cellules disent vrai** : `log/v7-t039-tests-unite.log`
      (**16** fichiers propres · **179** passed · **0** failed), `log/v7-t039-tests-extends.log`
      (**6** fichiers préexistants étendus · **165** passed), balayage des codes de refus : les **24** codes
      domaine des modules purs sont **tous** présents dans au moins un test de l'unité (**24/24**), et les
      deltas `HEAD` ↔ travail des fichiers préexistants sont rendus fichier par fichier
      (`signals +8`, `limits +2`, `signals.delegation +1`, `erp/repository +6`, `payments route +6`).
      **Une égalité qui n'est PAS affirmée** : le contrôle « delta du socle = somme des tests de la feature »,
      joué chez `C-122`, est **impossible ici** — `HEAD` est antérieur à **quatre** unités non commitées, donc
      un delta `git` ne peut pas isoler ce qui revient à `044`. C'est **écrit dans les deux sections** au lieu
      d'être remplacé par une somme qui aurait l'air propre.
      **Trois accidents d'outillage de cette case, écrits au lieu d'être effacés** : (1) la ligne du journal est
      d'abord sortie avec **quatre** colonnes au lieu de cinq (Constat et Décision **fusionnées** par un `|`
      oublié) — constaté au contrôle de structure (`split('|')` ligne par ligne), corrigée à la frontière
      **décidée ailleurs** (avant « État nommé, pas de label volé »), recontrôlée : **5** colonnes ;
      (2) un **caractère non français** (idéogramme) s'est glissé dans la prose du journal (« le工具的 raccourci »)
      — corrigé en place, et le fichier est **rescané** : **0** ligne à caractère CJK ; (3) une coquille livrée
      **à l'écran** — la limitation n° 5 de l'entrée catalogue `#30` portait « **Auc** recalcul client à l'écran »
      (`src/lib/catalogue/engines.ts`) : corrigée **après** la porte E13, donc son **rejeu est joué**
      (`log/v7-t039-catalogue-rejeu.log` : 6 fichiers · **121** passed · `VITEST_EXIT=0` ;
      `log/v7-t039-audit-rejeu.log` : **`total : 0`**, **31** moteurs · **213** preuves · **199** chemins exact
      **inchangés**). Une coquille dans un libellé **servi par `/api/runtime/engines`** est un effet sur
      l'écran, pas une prose de plus.
      **EFFET SUR L'ÉCRAN (invariant 11)** : **aucun** — `CHANTIERS.md` est un registre ; son effet est que le
      **total de la vague** passe de **262 · 467 · 32** à **275 · 507 · 34** par la **sonde**, et que la ligne
      `C-123` n'est plus une case « À OUVRIR (P0 admis) » mais un état **nommé avec sa cause**.
      **Gouvernance** : **aucun label de clôture volé** — le mot `LIVRÉ` n'apparaît **pas** dans la cellule de
      statut, et la catégorie de la sonde est `implémenté · preuve live suspendue` (**2** lignes désormais :
      `C-122` et `C-123`, la branche ajoutée la veille étant rejouée à l'identique). Aucun commit, aucun push,
      aucune valeur de `.env.local` lue ni affichée, **aucune** écriture en base.
- [x] **T040** `rapport-unite.md` : engagement vs rendu, mesures **avant**/**après**, huit portes avec logs,
      bloqueur **unique** nommé (D-1) + ce que l'unité **n'a pas fait** pour le contourner, accidents
      consignés, « ce que cette unité ne dit pas », effet sur l'écran, gouvernance (aucun commit/push, aucune
      valeur lue).
      **Rendu** : `specs/044-pipeline-relances-echeancier/rapport-unite.md`, **9** sections `##`, **233** lignes,
      calé sur la forme de `specs/043/rapport-unite.md` (le précédent de la **même** famille de bloqueur) et non
      sur une synthèse de satisfaction. Ce qui y est écrit **et nulle part ailleurs** :
      1. **§ 1 — engagement vs rendu**, quatre lignes comparées cellule par cellule : **13** étapes engagées →
         **11** jouées + **2** suspendues (E4 = l'acte D‑1, moitié en base de E12) ; **40** tests engagés →
         **179** rendus (**16** fichiers, `log/v7-t039-tests-unite.log`) ; **2** E2E engagées → **0** rendue ;
         **1** preuve live à 100 % → script **écrit**, **sortie 3**, **0** assertion jouée. Le label de clôture
         n'y est **pas** écrit, et la ligne dit expressément que le mot `LIVRÉ` n'apparaît pas dans la cellule
         de statut.
      2. **§ 2 — mesures AVANT** écrites **avant** la première ligne de code : sonde `log/v7-probe-pipeline.log`
         (**4** tables absentes sur **9** attendues, **17** contraintes lues, **28** enregistrements de journal),
         la `CHECK` **vivante** à **six** valeurs, l'absence de toute table d'échéancier, et le fait que
         `crm_followups` existait **sans** producteur.
      3. **§ 3 — mesures APRÈS**, rendues par la sonde et non soustraites de mémoire : socle **3146 passed /
         22 skipped / 0 failed**, build **`BUILD_EXIT=0` · 77 routes `/api`** contre **75** (écart **+2**,
         comptées par `grep -cE "^[├└] ƒ /api"` sur les **deux** logs — **formule rejouable**, pas liste triée à
         la main), catalogue **31 · 213 · 199 · `total : 0`**, `0032` **écrit, typé, journal dérivé, non
         appliqué**, base de l'atelier **inchangée**, **24/24** codes de relance testés.
      4. **§ 4 — les huit portes** en table avec leur log, **et la rougeur G7 attribuée par mesure** :
         **83 passed / 1 FAILED / 2 did not run / 4 skipped**, `G7_EXIT=1` (contre **86/4** la veille), chaîne
         causale `repository.ts:1374` → `payments/route.ts:55` → `Facturation.tsx:339` → timeout de l'E2E N2 ;
         **leçon de couverture** écrite en toutes lettres : ni le socle (dépôt en mémoire) ni les fichiers
         d'intégration (qui ne couvrent **pas** la liste des encaissements) ne pouvaient voir le désaccord
         schéma/base — **seule la porte navigateur l'a vu**.
      5. **§ 5 — le bloqueur unique** : l'acte **D-1** (`0032` en base, `tasks.md` **T010**), sa dépendance à
         **W1** (`0031`, `specs/043` T008), la liste **explicite** de ce que l'unité **n'a pas fait** pour le
         contourner (aucun DDL tenté « pour voir », aucun tenant éphémère présenté comme une migration, aucun
         `describe.skip` déguisé en preuve, aucun statut monté à `PROVEN-LIVE`, **aucune** garde affaiblie pour
         faire passer G7), et l'**écart `SC-004` ↔ livré** rendu comme **décision à prendre**, pas comme une
         réinterprétation. Les deux demandes tenant chacune en **une ligne** sont écrites là.
      6. **§ 6 — neuf accidents**, tous à mon compte sauf la ligne finale : le **80 → 77** (total de routes
         sur-coté trouvé au recomptage **de ce rapport**, corrigé **en place avec son motif** à quatre endroits
         de registres — invariant 14) ; **trois lignes de tableau cassées** par mes propres retours à la ligne
         (détectées par un contrôle `split('|')` sur les colonnes, pas par relecture, sonde de totaux **rejouée
         identique** `log/v7-t039-totaux-controle2.log`) ; la ligne de journal rendue avec **4** colonnes au lieu
         de **5** ; l'**idéogramme CJK** glissé dans de la prose française (rescan **`0`** sur les trois
         registres) ; la coquille **servie à l'écran** (`Auc recalcul` → corrigée **après** la porte E13, donc
         rejeu **joué**) ; **six** fautes `tsc` ; un `UnicodeEncodeError: charmap` qui n'a **rien** écrit ;
         **deux** remplacements à « 0 occurrence » non signalés ; l'amputation du paragraphe T037 et le
         remplacement non voulu d'une ligne de `REGISTRE.md`.
      7. **§ 7 — ce que cette unité ne dit PAS** (7 puces) ; **§ 8 — effet sur l'écran** : trois surfaces, **et**
         la phrase honnête sur Facturation **moins** riche qu'hier tant que `0032` n'est pas en base ;
         **§ 9 — gouvernance** : aucun commit, aucun push, aucune valeur de `.env.local` lue ni affichée, aucune
         écriture en base, totaux rendus par la sonde (`262 · 467 · 32` → **`275 · 507 · 34`**, `C-123` entrant
         dans la somme pour **exactement** `+13 · +40 · +2`).
      **Contrôles joués sur le rapport lui-même** : `grep -cE "^## "` → **9** sections ; scan CJK → **0** ligne
      (la citation brute de l'accident n° 4 a été remplacée par sa **description** pour que le rapport ne
      contienne plus ce qu'il dénonce) ; les compteurs cités ont été **relus dans les logs nommés**, pas récités
      de mémoire — deux affirmations de ma propre § 3 (« 44 tests du périmètre écran », rattachement de
      `ServerNotifications` à `v7-t032-perimetre.log`) ont été trouvées **fausses** à la relecture et réécrites
      avec les relevés réels (**21 · 243** / **60 · 649** / **61 · 651** ; `v7-t031-vert.log` = ErpEcheancier
      **10** + ServerNotifications **4**).
      **Cases ouvertes après ce rendu** : **32** `[x]` sur **34**, et les **2** restantes sont **nommées une par
      une** — **T010** (l'acte D-1, propriété du propriétaire) et **T034** (cérémonie navigateur, dépendante de
      T010). Aucune n'est « reportée » : leur cause est écrite dans le § 5 du rapport et dans la cellule de
      statut des deux registres.
      **Effet sur l'écran (invariant 11)** : **aucun** — un rapport d'unité ne change pas le produit ; son effet
      est que l'état du chantier est **lisible sans relire les logs**, et que l'écart engagé/rendu est écrit en
      face plutôt que porté à une somme.
      **Gouvernance** : **aucun** commit, **aucun** push, **aucune** valeur de `.env.local` lue ou affichée,
      **aucune** écriture en base, **aucun** label de clôture volé (invariant 15).
