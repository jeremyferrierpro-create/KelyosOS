# Rapport d'unité — `specs/044` · Pipeline, relances et échéancier (C-123 / P068 / moteur `#30`)

**Daté du 04/11/2026.** Périmètre : les **13** étapes du `plan.md` § 4, telles que `tasks.md` les a jouées.
Ce rapport met à plat **ce qui a été mesuré**, **ce qui manque**, **pourquoi ça manque**, et **ce qui s'est cassé
en route** — y compris quand c'est moi qui l'ai cassé. Il dit aussi une chose que les rapports précédents
n'avaient pas à dire : **une porte agrégée est restée rouge**, et ce rapport explique pourquoi elle n'a pas été
verdie.

---

## 1. L'engagement, et ce qui en est rendu

| Engagé (`plan.md` § 4 et § 8, ligne `C-123` du tableau maître) | Rendu | Comment c'est vérifiable |
|---|---|---|
| **13** étapes | **13** jouées depuis l'acte D-1 du **04/11** — les **2** suspendues (**E4** l'acte lui-même, moitié « en base » de **E12**) l'étaient faute de base, pas faute de code | `tasks.md` : **34** cases `[x]` sur **34**, **0** ouverte (avant l'acte : **32/34**, ouvertes **T010**, **T034**) ; chacune avec commande + compte + log |
| **40** tests unitaires minimum | **179** dans **16** fichiers propres à la feature | `log/v7-t039-tests-unite.log` (remesuré à la clôture : **16 fichiers · 179 passed · 0 failed**), décomposé **55 purs · 43 stores · 52 routes · 29 écrans et gardes** |
| **2** specs E2E | **2**, jouées et vertes le **04/11** (`crm-relances R1`, `erp-installments E1`) | `log/v8-t034-crm-2.log` (1 passed, 17,3 s), `log/v8-t034-erp-4.log` ; dans le socle rejeu : **26,7 s** et **23,3 s** (`log/v8-socle-playwright-rejeu.log:21-22`) — avant l'acte : **0**, et la cause était écrite (`§ 5`) |
| **1** preuve live à 100 % d'assertions jouées | **30** assertions **jouées**, **0** rouge, résidu **0** sur **11** tables | `log/v8-verify-pipeline.log` — préflight **`0 / 2`** tables absentes, `installment_id` **présent**, cinq mouvements atteints, **R1…R9** nommés, **0** ligne d'outbox produite (avant l'acte : `log/v7-verify-pipeline.log`, **0** assertion jouée, sortie **3**) |
| Pipeline **borné**, transitions refusées | **dix** valeurs, **sept** étapes ouvertes + **trois** issues, recul et saut refusés **avec motif**, borne **duo** (module + `CHECK`) | `src/lib/crm/pipeline.ts:21-32`, `pipeline-relances.test.ts` **10**, `crm-input-stages.test.ts` **2**, rouge jouée `log/v7-pipeline-rouge.log` |
| Relances **gouvernées**, **aucun envoi** | lignes `crm_followups` à état **dérivé**, clôture par un humain, **0** ligne d'outbox produite, **aucun** appel réseau | `followups.ts` **16**, `relance-policy.ts` + `followup-message.ts` **8**, `absence-io-044.test.ts` **6**, `ecrans-gardes-044.test.ts` **2** |
| Échéancier en **parts OU montants**, somme **exactement** 10 000 bps, état **jamais stocké** | `installments.ts` **11**, `reconcile.ts` **8** (dont test de **non-duplication** contre `erp/schedule.ts`), **0** colonne d'état dans le modèle | `log/v7-e8e9-vert.log`, `schema.ts` relu par la greffe de surface |
| Trois écrans (invariant 11) | CRM › pipeline + fiche relance · ERP › échéancier · notifications › deux nouveaux `kind` dans la **vue** | `CrmRelances` **7**, `ErpEcheancier` **10**, `ServerNotifications` **4**, rendus **hors navigateur** |
| Entrée catalogue `#30` | **créée**, `IMPLEMENTED` / `UNIT-PASSED`, preuve **COMPLETE**, **26** chemins `exact`, **6** limitations — puis **révisée le 04/11 après les deux actes** : `PROVEN-LIVE` par la mesure, **5** limitations disant ce qui manque encore | `log/v7-t035-audit.log`, rejouée `log/v7-t039-audit-rejeu.log` ; révision : `log/v8-catalogue-statuts-revision.log`, `log/v8-gate-g6-catalogue-revision.log` |

**Le label de clôture, écrit le 04/11 par mesure et pas par complaisance.** À la clôture de la veille, `P068` et
`C-123` portaient « **IMPLÉMENTÉ · preuve LIVE SUSPENDUE à l'acte D-1** » avec les exigences non tenues **nommées**
(`SC-001` moitié base, `SC-004` premier segment, `SC-006` première branche, `SC-007` partielle). L'acte ayant été
**accordé, daté et joué** (`§ 10`), les trois premières sont **mesurées tenues** : le registre porte donc
**LIVRÉ‑PROUVÉ**. Trois choses **restent dites comme non tenues**, et elles ne sont pas des formalités : la
**recette humaine** des trois écrans n'est pas jouée (Playwright ne remplace pas un œil), `specs/042` **ne
consomme pas** encore `#30`, et **`SC-004` garde un écart de lettre** avec la décision livrée — la programmation
d'une relance n'écrit **aucune** ligne d'outbox, ce qui est **plus strict** que le SC et la **contredit** dans ses
mots ; cette décision appartient au propriétaire (`§ 5`). Les compteurs engagés (**40** tests, **2** specs) sont
**dépassés** (**179**, **2**) et l'écart d'avant-unité reste écrit dans les sections `§ 2`, `§ 3`, `§ 5`.

---

## 2. Mesures AVANT (terrain, écrites avant toute ligne de code)

Sonde `log/v7-probe-pipeline.mjs` → `log/v7-probe-pipeline.log` (**`PROBE_EXIT=0`**, **lecture seule**,
`DATABASE_URL` rendu par sa **longueur 151** uniquement) :

- **4 / 9** tables candidates **absentes** : `crm_followups`, `crm_activities`, `erp_document_schedules`,
  `erp_document_installments`. **0** table homonyme (aucun `followup` / `relance` / `installment` / `schedule` /
  `échéance` / `term` à réemployer).
- `crm_deals` : **15** colonnes, **17** contraintes, et **`crm_deals_stage_chk` EST VIVANTE** à **six** valeurs
  (`new`, `qualified`, `proposal`, `negotiation`, `won`, `lost`) — le `pg_get_constraintdef` est **dans le log**.
  **La ligne d'admission de P068 (« `varchar(30)` … sans `CHECK` ») était donc fausse** ; elle est corrigée en
  place au REGISTRE, avec sa date et sa mesure. Conséquence de plan : `0032` **n'est pas purement additive** —
  elle **remplace** une borne (`DROP`+`ADD`), parce que deux `CHECK` se cumulent en **ET**.
- `erp_documents` : **35** colonnes, **une seule** `due_on` (+ `payment_term_days`) → pas d'échéancier multi-lignes.
- `erp_payments` : rattachée à `document_id`, **à aucune échéance**.
- `kernel_mail_outbox` : **18** colonnes, **1** état présent, **1** ligne, DEFAULT `approval_required` → la
  relance « automatique » exige une **décision de cadence**, pas un `fetch` improvisé.
- Journal : **28** enregistrements. Volumes : deals / documents / règlements / notifications **0 / 0 / 0 / 0**
  (base de travail saine, pas d'historique à migrer).
- Catalogue avant : **30** moteurs, `legacyNumber` max **29** → la nouvelle entrée est **`#30`**, pas « 31ᵉ ».
- Références d'avant-unité : socle **2936 passed / 22 skipped** · `eslint` **0 erreur / 48 warnings** ·
  build **75** routes `/api` · Playwright **86 passed / 4 skipped**.

## 3. Mesures APRÈS

- Socle `vitest` : **3146 passed / 22 skipped / 0 failed** (250 fichiers passés + 4 skipés, 3168 testés) —
  delta **+210** depuis le relevé d'avant-unité, trajectoire consignée (`log/v7-t031-socle.log` **3144** →
  `log/v7-t032-socle.log` **3146**, et `skipped` **constant à 22**).
- Build : **77** routes `/api` (75 → 77, **+2** : `/api/crm/followups`, `/api/erp/installments`) —
  voir l'accident n° 1 en § 6, le chiffre avait d'abord été rendu **80**.
- Catalogue : **31** moteurs · **213** preuves · **199** chemins exact · **`total : 0`** violation, compteurs de
  population tenus **par test** (`catalogue.test.ts` **56** passed).
- Modèle : `drizzle/0032_pipeline_followups_schedules.sql` **écrite, typée, journal dérivé, `--check` vert**
  (`log/v7-journal-check.log`). **Une** table d'échéances + additif `erp_payments.installment_id` (et non deux
  tables promises par le document de chaîne) ; borne `CHECK` **remplacée** (l. 187 `DROP` / l. 189 `ADD`, dix
  valeurs) ; kinds de notification **onze → treize**.
- Codes de refus : **24** codes domaine dans les modules purs, et le balayage rendu par `grep` (modules puis
  fichiers de test) est **24/24** — chaque refus nommé a **au moins un** test.
- Base de l'atelier : le 03/11, **rien de créé** — sonde `log/v7-gate-7-sonde.log` : `crm_followups` **absente**,
  `erp_document_installments` **absente**, `erp_payments.installment_id` **absente**. **Aucun effet persistant**
  de sonde à signaler, contrairement à `C-122` (`btree_gist`) : celle-ci n'exécute que des `SELECT`.
  **Le 04/11, après l'acte D-1, cette ligne est fausse et le rejeu la remplace** (la phrase d'avant reste écrite
  ici avec sa date, invariant 14) : les **quatre** objets sont **en base** — préflight de `log/v8-verify-pipeline.log`
  « tables absentes : **0 / 2** » (`crm_followups`, `erp_document_installments`), `installment_id` **présent** ;
  `log/v8-apply-0032.log` rend **15** instructions `OK`, `hash=fedda4f296e5`, les **trois** bornes `CHECK`
  **élargies avec leurs anciennes valeurs conservées** (`crm_deals_stage_chk` **6→10**,
  `kernel_notifications_kind_chk` **11→13**, `kernel_notifications_entity_kind_chk` **6→8**), et la 2ᵉ course est
  **tout `SKIP`**, `BILAN === 0 écart(s)`. Les **deux** autres tables candidates du relevé d'avant
  (`crm_activities`, `erp_document_schedules`) restent **absentes** : le plan livré ne les **crée pas** (la
  relance est une ligne `crm_followups`, l'échéance est une ligne `erp_document_installments`) — la dire absente
  n'est pas un manque, c'est la conception.

---

## 4. Les huit portes (formes validées, aucune garde affaiblie)

| # | Porte | Mesure | Log |
|---|---|---|---|
| G1 | `npx tsc --noEmit` **à froid** (`rm -f tsconfig.tsbuildinfo`, 404 368 octets supprimés) | **0 ligne, `G1_EXIT=0`** | `log/v7-gate-1-tsc-froid.log` |
| G2 | `npx eslint src --ext .ts,.tsx` | **0 erreur · 48 warnings** = borne d'avant-unité **exacte** | `log/v7-gate-2-eslint.log` |
| G3 | `node_modules/vitest/vitest.mjs run` **sans** `--env-file` | **3146 passed / 22 skipped / 0 failed** (250 fichiers + 4 skipés) | `log/v7-gate-3-socle.log` |
| G4 | intégrations **avec** `--env-file`, 4 fichiers nommés | **4 fichiers · 22 passed**, **0** chaîne de connexion dans le log | `log/v7-gate-4-integration.log` |
| G5 | `node scripts/race-atomicity.mjs` | **9 PASS / 0 FAIL** (résidu nettoyé, 8 lignes d'essai supprimées) | `log/v7-gate-5-race.log` |
| G6 | `audit-catalogue-evidence` | **`total : 0`** · **31** / **213** / **199** | `log/v7-gate-6-audit.log`, rejeu `log/v7-t039-audit-rejeu.log` |
| G7 | suite Playwright **entière** (`KELYOS_DEMO_ENABLED=1`, `--env-file`) | **83 passed / 1 FAILED / 2 did not run / 4 skipped**, `G7_EXIT=1` — **rouge, jouée, pas masquée** | `log/v7-gate-7-playwright.log` (+ `…-n2-rejeu.log`, `…-sonde.log`) |
| G8 | `node node_modules/next/dist/bin/next build` **sans** `--env-file`, **après** G7 | `✓ Compiled successfully in 39.0s`, **`BUILD_EXIT=0`**, **77** routes `/api` | `log/v7-gate-8-build.log` |

**Ce que G7 a vu et que rien d'autre ne pouvait voir.** Le test `e2e/navigation-parcours.spec.ts` (N2) timeoute
sur l'écran Facturation. Cause **mesurée** par une sonde **en lecture seule** et non supposée : `schema.ts:1378`
**déclare** `installment_id` (objet de `0032`) ; drizzle `.select()` sans liste de colonnes émet **toutes** les
colonnes du schéma ; la base ne les a **pas** → `column "installment_id" does not exist` →
`repository.ts:1374` (`listPayments`) rejette → `payments/route.ts:55` rend un défaut → `Facturation.tsx:339`
(`Promise.all`) ne déplie pas → l'écran n'atteint jamais l'état attendu. La rouge a été **rejouée seule en
`--workers=1`** : même rouge (`log/v7-gate-7-n2-rejeu.log`, 30,1 s) — ce n'est **pas** une contention.
**Leçon de couverture, consignée** : G3 (3146 tests) tourne sur dépôt en mémoire, G4 ne couvre **pas** la liste
des encaissements — **aucune** des portes vertes n'aurait pu voir un schéma **en avance sur la base** ; seule la
porte navigateur l'a vu. Le remède légitime est **l'acte D-1 daté**, et lui seul.

**Rejeu des portes après les deux actes (04/11)** — mêmes formes exactes, rien de rattrapé à l'arraché :

| Porte | Rejeu du 04/11 | Log |
|---|---|---|
| G1 `tsc --noEmit` **à froid** | **0 ligne, `EXIT 0`** (la froideur est exigée : une verte sur cache ne se dit pas) | `log/v8-gate-tsc-froid-2.log` |
| G2 `eslint src` | **0 erreur · 48 warnings**, borne d'avant-unité **reprise** (avait dérivé à **50** : deux variables mortes, dont une de mon nettoyage) | `log/v8-gate-eslint-3.log` |
| G3 socle `vitest` | **3146 passed / 22 skipped / 0 failed** — **identique** : rejouer les preuves live ne fait pas bouger le socle | `log/v8-socle-vitest.log` |
| G7 Playwright **entière** | **90 passed / 4 skipped / 0 failed / 0 did not run**, `PW_EXIT=0`, **3,1 m** — la rouge N2 est **partie sans qu'aucune ligne ne soit touchée pour elle** (`R1` **26,7 s**, `E1` **23,3 s**) | `log/v8-socle-playwright.log` (rouge attribuée par mesure) puis `log/v8-socle-playwright-rejeu.log` |
| Gardes spécifiques aux deux actes | **21 fichiers · 79 tests** verts (`0031`/`0032` : bornes, XOR, somme, clôture CAS, non-duplication) | `log/v8-gate-gardes-0031-0032.log` |
| G4 intégrations **avec** `--env-file`, 4 fichiers nommés | **4 fichiers passed (4) · 22 tests passed (22) · 0 failed**, `INT_EXIT=0`, **0** chaîne de connexion dans le log | `log/v8-gate-g4-integration.log` |
| G5 `node scripts/race-atomicity.mjs` | **`=== RESULTS: 9 PASS, 0 FAIL ===`**, `RACE_EXIT=0`, `[CLEANUP] Deleted 8 test records.` — les lignes d'essai sont **créées puis supprimées** par le script, résidu **0** rendu par le log | `log/v8-gate-g5-race.log` |
| G6 `audit-catalogue-evidence` | **`total : 0`** · **31** moteurs · **221** preuves · **207** chemins exact · statuts **`PROVEN-LIVE` 26** (contre **24** avant la révision du catalogue) · `AUDIT_EXIT=0` | `log/v8-gate-g6-catalogue.log`, rejoué après révision `log/v8-gate-g6-catalogue-revision.log` |
| G8 `node node_modules/next/dist/bin/next build` **sans** `--env-file`, **après** G7 | `✓ Compiled successfully in 41s`, **`BUILD_EXIT=0`**, **77** routes `/api` (comptage `grep -cE "^[├└] ƒ /api"`, même méthode que les relevés d'avant) | `log/v8-gate-g8-build-apres-catalogue.log` |
| Catalogue `#29` / `#30` | `validationStatus` relevé de `UNIT-PASSED` à **`PROVEN-LIVE` par la mesure** — les preuves citées existent et sont **résolues** (`evidence.test.ts` : « les chemins cités par un moteur PROVEN-LIVE existent » **vert**), et les limitations sont **réécrites pour dire ce qui manque encore** (aucun envoi, aucun producteur des deux `kind`, `SC-004` en lettre non tenue) | `src/lib/catalogue/engines.ts` · `log/v8-catalogue-statuts-revision.log` (**121 passed**, 6 fichiers) |

**Huit portes sur huit rejouées après les deux actes**, dans l'ordre du plan (Playwright **avant** build).

**La porte G7 a rougi une fois avant de reverdir, et le rouge est dit avec ses deux verts** : après la
révision du catalogue, la suite entière rend **84 passed / 2 failed / 4 did not run / 4 skipped**
(`log/v8-socle-playwright-apres-catalogue.log`) — `p062-company-settings` **S3** (`company-lookup-note` introuvable,
l'écran attend une réponse de `recherche-entreprises.api.gouv.fr`) et `p062-reception` **R2** (`[role="alert"]`
sans le refus « total (BT-112) » attendu, `Timeout: 5000ms`). Attribution **jouée avant toute conclusion**, dans
l'ordre : les **deux specs seules en `--workers=1`** → **9 passed, `PW_EXIT=0`**
(`log/v8-socle-playwright-p062-rejeu.log`, 48,7 s) ; puis la **suite entière re-jouée sur le même arbre, sans
aucune ligne changée entre les deux** → **90 passed / 4 skipped / 0 failed / 0 did not run, `PW_EXIT=0`**
(`log/v8-socle-playwright-apres-catalogue-rejeu.log`, 3,0 m). C'est donc une **contention de temps sous 4
workers** sur deux parcours qui dépendent l'un d'un appel réseau externe et l'autre d'un bornage à 5 s, **pas** un
écart de produit : **aucune garde n'a été touchée, aucun budget n'a été relevé, aucune assertion affaiblie** pour
faire verdir — et le log rouge reste dans le dépôt avec les deux verts à côté de lui.

G4, G5, G6 et G8 sont **désormais rejoués** (lignes ci-dessus) ; les logs `v7-*` d'avant-acte restent lisibles et
ne sont pas effacés.

---

## 5. Ce qui manque, et pourquoi cela manque

**État au 04/11 : le bloqueur d'exécution est levé, la décision du propriétaire reste ouverte.** Les lignes
d'avant-unité restent écrites **telles quelles** avec leur date (invariant 14) ; chacune porte maintenant son
rejeu.

- `tasks.md` **T010** : appliquer `drizzle/0032_pipeline_followups_schedules.sql` à la base Neon de l'atelier
  **exige une confirmation explicite consignée avec sa date** (acte **D-1**). Non consignée.
  → **Consignée et jouée le 04/11** : le propriétaire a répondu **« Les deux, 0031 puis 0032 »**, l'acte est
  joué (`log/v8-apply-0032.log`, **15** instructions `OK`, `hash=fedda4f296e5`, 2ᵉ course **tout `SKIP`**,
  `BILAN === 0 écart(s)`) et la case **T010** est fermée avec sa date.
- Sans ces objets : **T033** ne peut jouer **aucune** de ses assertions (le script **s'arrête** au préflight,
  sortie **3**, **0** assertion — c'est sa conception, pas son échec), **T034** écrirait deux specs E2E dans le
  vide, donc `SC-001` (moitié base), `SC-004` (segment outbox), `SC-006` (première branche) restent suspendues.
  → **Rendu le 04/11** : T033 joue **30** assertions, **0** rouge, résidu **0** (`log/v8-verify-pipeline.log`) ;
  T034 joue **2** specs vertes ; `SC-001` (moitié base) et `SC-006` (première branche) sont **tenues**.
  **`SC-004` ne l'est pas de la même manière** : sa première branche est jouée **et** sa branche outbox est
  **mesurée à zéro écriture** — ce qui est l'écart de lettre décrit ci-dessous, pas une absence d'exécution.
- **`0032` dépend de `0031`** (acte **W1**, lui aussi non accordé) : une échéance se résout sur le total d'un
  document chiffré par `#29`. L'unité **ne fait pas semblant** de croire que l'un existera sans l'autre.
  → **Les deux actes ont été joués dans l'ordre demandé** : `0031` d'abord (`log/v8-apply-0031.log`), `0032`
  ensuite (`log/v8-apply-0032.log`). La dépendance est **vérifiée**, pas seulement annoncée : la preuve live de
  l'échéancier chiffre le document par le moteur `#29` avant de poser ses parts.
- Ce que l'unité **n'a pas fait** pour contourner : **aucune** écriture de DDL tentée « pour voir » ; **aucun**
  tenant éphémère utilisé pour simuler une migration ; **aucune** colonne retirée du `select()` de
  `listPayments` pour que la page se remette à rendre ; **aucun** `try/catch` ajouté pour masquer la 500 ;
  **aucune** exception ajoutée à la liste gelée de `routes-governance.test.ts` ; **aucun** `describe.skip` ;
  **aucun** statut de catalogue monté à `PROVEN-LIVE` ; **aucune** garde affaiblie pour faire changer un compte.
  → **Vrai avant, vrai pendant, vrai après l'acte** : la porte G7 est devenue verte **par la base**, pas par le
  code — aucune des huit lignes ci-dessus n'a été levée pour la faire verdire (mesure : `log/v8-socle-playwright-rejeu.log:56`,
  N2 vert en **10,4 s** sans modification de `listPayments`). **Ajout de ce jour, même discipline :** la rouge
  du premier socle rejeu n'a pas été traitée par une assertion relâchée mais par un **budget de temps** mesuré
  (`test.setTimeout(90_000)` sur les deux specs neuves seulement) — § 6, point **11**.

**Une deuxième absence, qui n'est pas un acte mais une décision : l'écart `SC-004` ↔ livré.** Le SC promettait
« une relance `mail` crée **une** ligne d'outbox `approval_required` ». La décision jouée (T026, T028) est «
**aucune écriture d'outbox implicite** » : mesuré, l'unique `insert(kernelMailOutbox)` du dépôt est
`src/lib/mail/repository.ts:202` (feature **022**) et `followup-message.ts` ne rend qu'un **contrat**
(sujet, corps, `dedupeKey`) dont le docblock promet une écriture « ira l'écrire » qui **n'existe pas**. La
lecture livrée est **plus stricte** que le SC (programmer n'envoie **rien** et ne met **rien** en file) mais en
**contredit la lettre**. L'unité **n'a pas** réécrit la spec pour se mettre d'accord avec elle-même : l'écart
est écrit ici, au REGISTRE, dans `CHANTIERS.md` § 3 et dans le docblock du script de preuve live. **La correction
appartient au propriétaire** — soit convenir du SC, soit demander l'enfilement gouverné à la programmation.

**La demande, en deux lignes, et l'agent ne les joue pas lui-même** : « j'applique `0032` à la base de
l'atelier ? » (débloque T010, T033 en entier, T034, les trois SC suspendues et la porte G7) — et, toujours
ouverte depuis la clôture de `C-122` : « j'applique `0031` ? » (**W1**).
→ **Reçue le 04/11, réponse reçue : « Les deux, 0031 puis 0032 ».** Les deux lignes sont jouées, dans cet ordre.
**La seule demande encore ouverte est la décision de `SC-004`** (ci-dessus) : elle n'est pas un acte de base, un
`yes` technique ne la résout pas — il faut que le propriétaire dise si la programmation d'une relance **met en
file** (gouvernée, `approval_required`) ou si le SC est ramené à « programmer n'écrit rien ».

---

## 6. Accidents consignés (tous de mon fait)

1. **Un total de routes sur-coté, trouvé au recomptage de ce rapport.** Les registres écrivaient « **80** routes
   `/api`, écart **+5** dont 3 de cette feature ». La mesure rejouée par la **même** méthode sur les deux logs
   (`grep -cE "^[├└] ƒ /api"` sur `log/v7-gate-8-build.log` et `log/v6-e11-build.log`) rend **77** et **+2** :
   `/api/crm/pipeline`, `/api/notifications` et `/api/notifications/[id]` **étaient déjà comptés dans les 75**.
   Corrigé **en place avec son motif** à quatre endroits (T036, T038, `CHANTIERS.md` § 2, REGISTRE ×2), et non
   effacé. Leçon : une liste « triée » comptée à la main est une **affirmation** ; un compte doit être **une
   commande rejouable**.
2. **Une ligne de tableau coupée en deux par mes retours à la ligne.** Trois lignes de table (`REGISTRE.md`
   index P068, `REGISTRE.md` « État réel », `CHANTIERS.md` § 2 `C-123`) sont devenues **multi-lignes** sous mes
   éditions — donc **cassées** en rendu. Constaté par un contrôle de structure (`split('|')` cellule par
   cellule : 3 colonnes au lieu de 5, 3 au lieu de 8), **recollé**, recontrôlé (**5 / 2 / 8**), et la sonde de
   totaux **rejouée** après réparation : **identique** (`log/v7-t039-totaux-controle2.log`, `diff` vide avec le
   relevé précédent). Le contrôle n'est pas « je relis ce que j'ai écrit », c'est « je redemande la mesure ».
3. **Une ligne du journal `§ 5` sortie avec quatre colonnes au lieu de cinq** (Constat et Décision fusionnées
   faute d'un `|`). Trouvé au même contrôle, corrigé à la frontière **décidée ailleurs** (avant « État nommé,
   pas de label volé »), revérifié.
4. **Un idéogramme glissé dans de la prose française** (les trois caractères CJK entre « le » et « raccourci »,
   dans la ligne de journal de `specs/CHANTIERS.md` § 5). Corrigé en place, et `CHANTIERS.md` **rescané** :
   **`0`** ligne à caractère CJK. La ligne ci-dessus **cite** l'accident et porte donc ces caractères
   délibérément — le rescanné est fait sur **le registre réparé**, pas sur ce rapport.
5. **Une coquille livrée À L'ÉCRAN.** La limitation n° 5 de l'entrée catalogue `#30` portait « **Auc** recalcul
   client » (`src/lib/catalogue/engines.ts:1170`) — texte **servi** par `/api/runtime/engines`. Corrigée **après**
   la porte E13, donc son rejeu est **joué** : catalogue **6 fichiers · 121 passed** (`log/v7-t039-catalogue-rejeu.log`),
   audit **`total : 0`** et **31 / 213 / 199 inchangés** (`log/v7-t039-audit-rejeu.log`).
6. **Six erreurs `tsc` dans le script de preuve live** (propriétés lues sur des unions non étroites, un `t.id`
   inexistant sur `erp_number_sequences`) : corrigées **à leur niveau** (aiguillage explicite, `select({ n:
   count() })`), `tsc` rejoué **0 octet** (`log/v7-t033-tsc.log`) et socle rejoué **sans delta**
   (`log/v7-t033-socle.log`).
7. **Un échec d'outillage qui n'a rien écrit.** Une réécriture de paragraphe par `python -c` a rendu
   `UnicodeEncodeError: charmap` — la casse est survenue **avant** l'écriture, donc le fichier est resté intact ;
   l'éditeur `Edit` a pris le relais. Le raccourci est dit, pas oublié.
8. **Deux échecs d'édition « 0 occurrence »** dus à ma mémoire plutôt qu'au fichier : un `old_string` partiel et
   une faute d'accord (**« transitions refusés »** là où le fichier écrivait **« refusées »**). Les deux fois, la
   correction a été de **relire la ligne exacte** avant de rééditer.
9. **Deux paragraphes/amplutations de registres, trouvés par contrôle.** (a) À T037, mon insertion dans
   `docs/CHAINE-PRODUCTION-CLIENT.md` a **avalé** l'ouverture d'un paragraphe existant (une ligne orpheline
   « à Kelyos : temps relevé… ») — restaurée, contrôle structurel `14` en-têtes rendu. (b) À T038, mon insertion
   au REGISTRE a **remplacé** la ligne « Décision à trancher au P1 » au lieu de s'insérer avant elle — réintégrée
   **mot pour mot** et revérifiée. Le réflexe « contrôler la structure après avoir écrit » (reçu la veille de
   `C-122`) est ce qui a trouvé les deux.
10. **04/11 — une attente de SQLSTATE qui était mienne, pas de la base.** La première course de
    `scripts/apply-0032.mjs` rend **1 écart** (`APPLY_EXIT=1`) : mon contrôle attendait **`23503`**
    (`foreign_key_violation`) sur une suppression bloquée par `ON DELETE RESTRICT`, la base rend **`23001`**
    (`restrict_violation`) (`log/v8-apply-0032.log`). **La garde est intacte, l'attente est fausse.** La
    correction est allée **du bon côté** : l'attente est alignée sur la sémantique Postgres **et** le contrôle a
    été **renforcé** (la ligne enfant et son lien sont **relus présents** après le refus — avant, un refus
    quelconque aurait verd). Rejeu : **`BILAN === 0 écart(s)`**. Leçon : une attente de refus est une
    **hypothèse**, elle se **mesure** avant d'être écrite ; et un refus sans relecture de l'état d'avant ne prouve
    rien.
11. **04/11 — deux rouges de socle qui n'étaient pas des défauts de la feature, et le raccourci que je n'ai pas
    pris.** Le premier socle rejoué rend **85 passed / 4 skipped / 2 failed / 3 did not run**
    (`log/v8-socle-playwright.log`) : `crm-relances R1` et `p062-company-settings S3`. Les deux **passent seules**
    (**13,7 s** et **5,6 s**, `log/v8-socle-2rouges-seul.log`), et **meurent à 30 s** dans la suite à 4 ouvriers —
    le budget par défaut (`playwright.config.ts:16`) est consommé par les chargements de page, pas par une attente
    qui échoue. Preuve du même effet sur une spec **verte** : `E1` rend **29,4 s** dans la suite pour 9,0 s seule.
    **Le raccourci consistait à relâcher une assertion ou à ajouter un `timeout` patient à un `expect` ; il n'a pas
    été pris** : la correction est **uniquement le budget** (`test.setTimeout(90_000)`, même forme que
    `e2e/lot18-operator-core.spec.ts:80`), sur **mes deux specs seulement**, et `p062 S3` — qui n'est pas de cette
    unité — n'est **pas** touchée. Rejeu : **90 passed / 4 skipped / 0 failed**. Leçon collatérale, mesurée :
    `did not run` (**3**) n'est pas un skip, c'est un test **non joué** — un compte qui le contient n'est pas un
    compte de socle vert.
12. **04/11 — une casse fabriquée par le nettoyage d'une porte, trouvée par la porte suivante** (effet partagé
    avec `C-122`, détail complet au § 6.10 de son rapport) : supprimer **la déclaration** d'une variable morte
    dans `e2e/erp-services.spec.ts` sans supprimer **son assignation** orpheline → `tsc` **à froid** rend
    `TS2304`. Ce qui est consigné ici côté `C-123` : la verte `tsc` que j'avais annoncée avant cette erreur
    était **une verte sur cache** ; une porte `tsc` se dit **froide** (`rm -f tsconfig.tsbuildinfo` avant le
    relevé) ou ne se dit pas.
13. **04/11 — une preuve que je n'ai pas retrouvée, donc pas écrite.** Un bloc « `D-FK-11` · neuf gardes /
    ✗ `23505` » me demandait d'affirmer un résultat que **ni `grep` dans le dépôt ni aucun log nommé ne
    rendaient**. Plutôt que de recopier une affirmation invérifiable, la mesure a été **rejouée** par le harnais
    qui existe (`scripts/verify-fk-set-null-live.ts`) → **21 assertions / 21 vertes / COUVERTURE 100 % /
    `LIVE_EXIT=0`** (`log/v8-verify-fk-0031-0032.log`). Leçon : **ce qui n'a pas de log n'a pas de ligne dans un
    registre** — et le coût de la re-mesure est toujours inférieur au coût d'une preuve inventée.

---

## 7. Ce que cette unité ne dit PAS

- Elle ne dit pas qu'une relance a été **posée en base**, ni qu'un échéancier y a été **rapproché** : **0** ligne
  écrite, **0** objet créé. → **Depuis le 04/11, cette ligne est à lire autrement** : des lignes **ont** été
  écrites et rapprochées, **dans deux tenants éphémères** (`kelyos-v8-…`), **résidu compté à 0** sur **11** tables
  (`log/v8-verify-pipeline.log`, `log/v8-t034-*.log`). Ce que l'unité ne dit **toujours pas**, c'est qu'une relance
  ou un échéancier **demeure** dans l'atelier de démonstration : **rien n'y est resté**, et la preuve vit dans le
  log, pas dans la base.
- Elle ne dit pas que `SC-001` (moitié base), `SC-004` (premier segment), `SC-006` (première branche) sont
  tenues, et elle ne se dit **pas** `LIVRÉE-PROUVÉE` ; le catalogue la tient `IMPLEMENTED` / `UNIT-PASSED`, pas
  `PROVEN-LIVE`. → **À l'état du 04/11 : `SC-001` et `SC-006` sont tenues par mesure, `SC-004` ne l'est qu'en
  partie** (sa branche outbox est mesurée à **0 écriture**, ce qui est l'écart de lettre du § 5). Le label de
  régularisation est écrit au § 10 et aux registres ; **le statut de catalogue, lui, se règle par la mesure de
  l'audit, pas par une décision de l'agent** — la révision `#30` est un travail **en cours** à cette date, pas une
  revendication. → **Jouée le 04/11, et rendue par l'audit** : `#30` passe à **`PROVEN-LIVE`** parce que les
  preuves citées **existent et se résolvent** (`scripts/verify-pipeline-live.ts`, `scripts/apply-0032.mjs`,
  `e2e/crm-relances.spec.ts`, `e2e/erp-installments.spec.ts`, `src/app/api/erp/payments/route.ts`) —
  `log/v8-catalogue-statuts-revision.log` (**121 passed**, dont la résolution réelle des chemins `PROVEN-LIVE`) et
  `log/v8-gate-g6-catalogue-revision.log` (**`total : 0`**, **26** moteurs `PROVEN-LIVE`). Les limitations de
  l'entrée sont **réécrites pour dire ce qui manque encore**, non pour le masquer : **aucun envoi**, **aucun
  producteur** des deux `kind`, **`SC-004` non tenu dans sa lettre**.
- Elle ne dit pas qu'un **envoi** a eu lieu : aucun transport n'est implémenté, la porte `blocked` du mail n'a pas
  été ouverte, et **aucune** relance n'a été programmée vers un destinataire réel.
- Elle ne dit pas qu'un **planificateur** existe : pas de cron, pas de réveil, pas de file — la cadence est un
  **nombre de jours** (D-3, D-5), et l'ouverture d'un palier reste un **geste humain** (`canTransition`).
- Elle ne dit pas que les écrans sont en **recette humaine** : ils sont rendus et testés **hors navigateur** ; la
  cérémonie navigateur est précisément ce que D-1 débloque. → **La cérémonie est jouée depuis le 04/11**
  (navigateur réel, serveur de dev réel, **aucune interception réseau**, opérateur réel, double juge écran + base :
  `crm-relances R1`, `erp-installments E1`, et les deux specs de `C-122`). **Ce que ce n'est toujours pas** : une
  recette **humaine** — un œil qui valide l'usage. Un humain n'a pas ouvert ces trois écrans ; la distinction est
  écrite au § 1 et elle tient.
- Elle ne dit pas que `specs/042` (C-121, le hub) est ouvert, ni qu'elle a calculé un prix : les montants viennent
  de `#29` et la frontière avec **P067** est **réciproque**, écrite dans les deux registres.
- Elle ne dit pas que la base est en retard **par sa faute** : le code est **en avance** sur la base, et c'est
  l'acte manquant, pas l'exécution, qui produit l'écart. → **Constaté vrai, et depuis réparé par l'acte** :
  l'écart schéma/base mesuré du 03/11 (`log/v7-gate-7-sonde.log`) est **fermé** le 04/11 par `log/v8-apply-0032.log`
  et ses rejeux. Ce qui **reste** vrai dans l'autre sens : **la base ne prouve rien toute seule** — les **10**
  valeurs de `crm_deals_stage_chk`, les **13** kinds de notification et la colonne `installment_id` n'ont de sens
  que portés par les refus rejoués ; un `CREATE TABLE` sans assertion jouée n'est pas une preuve.

---

## 8. Effet sur l'écran (invariant 11)

**Trois surfaces apparaissent :**

1. **CRM › pipeline** — l'affaire se lit sur **dix** valeurs (sept ouvertes + trois issues), les paliers de
   veille `relance_1..3` sont **ordonnés** et un saut se **refuse** à l'écran avec son motif ; la **fiche relance**
   pose canal, échéance, modèle, titre, notes, et se **clôt par un résultat** choisi par un humain. Programmer une
   relance **n'envoie rien** : l'écran dit « à faire le … », pas « envoyé ».
2. **ERP › échéancier d'un document** — lignes en **parts OU montants** (XOR), somme contrôlée à **10 000 bps**,
   états `unpaid` / `partial` / `paid` / `late` **lus du serveur** avec le `asOf` qui les date ; les totaux
   affichés (**payé · non affecté · dû · trop-perçu · en retard**) sont **relus**, jamais recalculés côté client
   (gel de surface prouvé par `ecrans-gardes-044.test.ts`).
3. **Notifications** — les deux nouveaux `kind` (`followup_due`, `installment_due`) sont **rendus dans la vue**
   (et bornés en longueur) ; ils ne seront **produits** qu'avec la base et un geste humain.

**Et un écran devient objectivement moins riche, c'est l'effet réel du jour** : déplier une pièce 044 dans
Facturation **ne montre plus** le rattachement tant que `0032` n'est pas en base — la liste des encaissements
rejette (porte G7, rouge **nommée**). Le dire est plus utile que de le couvrir sous un compte de tests.

**Rejeu du 04/11 : l'effet s'est inversé, et c'est un effet d'écran, pas un effet de log.** Même navigation,
même pièce : le rattachement **reparaît**. Mesure dans le socle rejeu : `navigation-parcours` **N2** (« une pièce
dépliée renvoie vers le CRM sur SON contact ») **verte en 10,4 s** avec N1/N3/N4 (**9,3 / 15,9 / 9,0 s**) —
`log/v8-socle-playwright-rejeu.log:51,56,64,69`. Deux autres effets d'écran ajoutés ce jour, chacun nommé par sa
spec : la fiche relance **affiche un état dérivé** que la base ne stocke **nulle part** (`R1` : « Programmée » puis
« En retard », avec la colonne **absente** du modèle relu), et l'échéancier affiche les **cinq** totaux relus du
serveur avec le refus **`reconciled`** rendu **tel quel** quand on re-pose un plan sur une ligne rapprochée (`E1`).
**Aucun de ces effets n'a été obtenu en touchant au rendu, et c'est mesuré, pas affirmé** : les trois chemins de la
chaîne incriminée ont pour dernière modification **antérieure** au log de la rouge — `src/lib/erp/repository.ts`
**03/11 20:55**, `src/app/api/erp/payments/route.ts` **03/11 20:56**, `src/components/apps/Facturation.tsx`
**04/11 06:58**, contre `log/v7-gate-7-playwright.log` à **04/11 07:47** (`stat`, mêmes chemins). Seul l'état de la
base a changé entre les deux relevés — exactement ce que la leçon de couverture du § 4 annonçait : **le code était
juste, la base était en retard**.

---

## 9. Gouvernance

**Aucun commit, aucun push** (principe VII / G12) — la régularisation des registres de cette unité reste dans
l'arbre de travail, comme tout le reste depuis le début de la campagne.
**Aucune valeur de `.env.local` lue ni affichée** : longueurs (`151`), noms et compteurs uniquement ; vérifié
**0** chaîne `postgres://` dans les logs de G4, G7-sonde et T033.
**Aucune garde affaiblie pour changer un compte** : la rouge de G7 a été **attribuée par mesure** (sonde
`to_regclass` + `information_schema` + rejeu `--workers=1`) avant toute décision, et **rien** n'a été retiré,
encaissé ou contourné pour la faire verdire.
**Aucune écriture en base** sans l'acte D-1 confirmé et daté par le propriétaire. `0032` est **écrite, typée,
journalisée, non appliquée** au 03/11. → **accordée le 04/11 (« Les deux, 0031 puis 0032 »), alors appliquée** :
la règle n'a **pas** été contournée « pour débloquer » — c'est l'acte qui a débloqué, et la règle reste vraie le
lendemain : `0033`, `0034` et toute autre écriture de DDL attendront, chacune, leur confirmation **datée**.
**Le total de la vague est rendu par la sonde, pas recopié** : `262 · 467 · 32` → **`275 · 507 · 34`**, `diff`
nommé de trois relevés concordants, la ligne `C-123` entrant dans la somme pour **exactement** `+13 · +40 · +2`.

---

## 10. Régularisation du 04/11/2026 — l'acte D-1 est joué, les preuves sont rejouées

**Ce qui a débloqué l'unité n'est pas de l'exécution : c'est un acte du propriétaire, consigné avec sa date et sa
phrase.** À la question « j'applique `0031` et/ou `0032` à la base Neon de l'atelier ? », réponse :
**« Les deux, 0031 puis 0032 »** (04/11/2026). L'ordre demandé est respecté — `0031` (C-122) **puis** `0032`
(cette unité). La date et la phrase sont portées dans `specs/044/tasks.md` **T010**, dans
`specs/043/tasks.md` **T008**, dans l'en-tête des deux scripts d'acte, et dans les deux registres.

| Case | Ce qu'elle disait au 03/11 | Ce qu'elle rend le 04/11 |
|---|---|---|
| **T010** (l'acte) | « confirmation **non consignée** » | `scripts/apply-0032.mjs` : **15** instructions `OK`, `hash=fedda4f296e5`, les **3** bornes `CHECK` élargies **avec leurs anciennes valeurs conservées**, 2ᵉ course **tout `SKIP`**, `BILAN === 0 écart(s)` (`log/v8-apply-0032.log`, `log/v8-apply-0032-rejeu.log`) |
| **T033** (preuve live) | préflight « tables absentes : **2 / 2** », `installment_id` **absente**, **0** assertion jouée, sortie **3** | préflight « tables absentes : **0 / 2** », `installment_id` **présente** : **30** assertions jouées, **0** rouge, **cinq** mouvements atteints (dont parts **3000/3000/4000** et montants **vides en base**), **0** ligne d'outbox, résidu **0** sur **11** tables (`log/v8-verify-pipeline.log`) |
| **T034** (E2E) | « **0** spec : elles écriraient dans des tables absentes » | **2** specs, **2** tests, verts en **navigateur réel sans interception** (`log/v8-t034-crm-2.log` 17,3 s · `log/v8-t034-erp-4.log`), et rejoués dans le socle à **26,7 s** / **23,3 s** |
| **G7** (porte agrégée, restée rouge à la clôture) | **83 passed / 1 FAILED**, rouge **nommée**, non masquée | **90 passed / 4 skipped / 0 failed / 0 did not run**, `PW_EXIT=0` — N2 verte en **10,4 s**, **sans aucune modification de code sur la chaîne fautive** (mtimes mesurés, § 8) |

**Ce que le rejeu change au statut, et ce qu'il ne change pas.** `SC-001` (la moitié « en base »), `SC-006` (la
première branche) et la porte G7 sont **tenues par mesure**. `SC-004` **reste en écart de lettre** : sa branche
outbox est mesurée à **0 écriture**, la décision livrée (« programmer n'envoie **rien** et ne met **rien** en
file ») étant **plus stricte** que le SC tout en contredisant ses mots — c'est une **décision de propriétaire**,
pas un complément d'exécution, et l'unité **ne réécrit pas** sa spec pour se mettre d'accord avec elle-même.
**Le label régularisé** (`P068` / `C-123` → **LIVRÉ‑PROUVÉ**, limitations nommées) est écrit au REGISTRE et à
`CHANTIERS.md` avec la date et la phrase de l'accord. **Le statut de catalogue `#30` n'est pas monté
d'autorité** : il se règle par la mesure de l'audit. Phrase écrite ce jour‑là, **tenue** : la révision a été
**jouée après** les portes, pas décrétée avec elles — l'entrée passe à **`PROVEN-LIVE`** quand l'audit rejoué rend
**221** preuves dont **207** chemins exact, **`PROVEN-LIVE` 26** contre **24** et `total : 0`
(`log/v8-gate-g6-catalogue-revision.log`), et quand la garde de **résolution réelle** des chemins cités passe
(**6 fichiers · 121 passed**, `log/v8-catalogue-statuts-revision.log`). Les huit portes sont **toutes** rejouées
après les actes, build **après** Playwright (`log/v8-gate-g8-build-apres-catalogue.log`, `BUILD_EXIT=0`,
**77** routes `/api`), et la rouge d'une course G7 en fin de journée — deux specs `p062`, **hors périmètre** — est
consignée **avec ses deux verts** d'attribution (§ 4).

**Ce que l'unité ne s'attribue pas.** Le passage de **86 → 90** tests passés du socle n'est **pas** un crédit de
preuve : les **4** tests ajoutés sont les specs des deux unités, nommément, et le socle dit seulement « rien n'est
cassé ». La suspension levée n'efface pas les limitations : **aucun transport de mail** n'existe, **aucun
planificateur** (cron, réveil, file) n'existe, et **la recette humaine des trois écrans n'est pas jouée**.
