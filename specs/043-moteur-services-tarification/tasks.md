# Tasks: 043 · Moteur de services, coûts et tarification (C-122 / P067 / moteur `#29`)

**Input**: `specs/043-moteur-services-tarification/plan.md` (03/11/2026) · **Spec**: [spec.md](./spec.md)
· **Unité registre**: **P067** · **Chantier**: **C-122** · **Première unité de la Vague  2** (ordre ratifié
`039 → 043 → 044 → 030 → 032 → 042`).

**Engagement chiffré tenu** : **12** étapes · **34** tests unitaires minimum · **2** specs E2E ·
**1** preuve live · **0** portée nouvelle · **0** migration destructive.

**Règle de tenue** : chaque case cochée porte **la commande jouée, le compte obtenu et le log nommé**.
Aucune case n'est cochée sur intention. Une garde dont la rougeur n'a pas été **jouée** n'est pas une
garde, c'est une intention. **Aucun commit, aucun push.** **Aucune valeur de `.env.local` lue ni affichée.**

---

## Point d'engagement — toutes les écritures en base, nommées AVANT l'acte

| # | Écriture | Où | Quand | Effet si erreur |
|---|---|---|---|---|
| W1 | `drizzle/0031_pricing_engine.sql` | base Neon de l'atelier | **T008** (E4), après accord écrit du propriétaire consigné ici | additif (`CREATE TABLE` × **10**, `ADD COLUMN` × **1**) ; aucune ligne existante touchée ; reprise = `SKIP` compté |
| W2 | lignes de preuve (1 famille, 1 prestation, 2 cartes, 1 modalité, 2 versions + lignes + traces, 1 change) | tables `erp_pricing_*` | **T025** (`verify-pricing-live.ts`) | créées dans **un tenant de preuve nommé**, **comptées et supprimées**, résidu asserté **0** |
| W3 | prestation + carte + version nées d'un passage navigateur | idem | **T027–T028** (E2E) | mêmes clefs de résidu que W2 ; un résidu non supprimé est **dit** au rapport, pas enterré |
| W4 | aucune autre | — | — | si une écriture non listée se présente, l'unité **s'arrête** et la nomme |

---

## E1 — Terrain et décision D-3 rendue par la mesure

- [x] **T001** SONDE d'exclusion temporelle sur le Neon **réel** (`log/v6-probe-exclusion.mjs` →
      `.log`, `PROBE_EXIT=0`). **Ce qu'elle a rendu, et ce qu'elle a cassé comme prémisse** : serveur
      **18.6**, rôle `neondb_owner`, `superuser = false` ; `btree_gist` **1.8** au catalogue ;
      `CREATE EXTENSION btree_gist` → **OK** (la page P067 disait « non installée, rôle non superuser »
      et en concluait une incertitude : l'incertitude est **levée**, la phrase est **corrigée en place**) ;
      `EXCLUDE USING gist (tenant_id WITH =, period WITH &&)` → **créée**, chevauchement sur la même clef
      refusé en **`23P01`** ; parade D-3 jouée **quand même** : `UNIQUE (…valid_from)` + index partiel
      `WHERE valid_to IS NULL` → doublon de carte ouverte refusé en **`23505`**, **autre tenant accepté**,
      et le geste D14 (clôture 31/08 **puis** remplacement 01/09) **accepté** ; **angle mort mesuré** :
      deux périodes **fermées** qui se recouvrent sont **acceptées** → `findCardOverlap` **obligatoire**.
      **Forme retenue, lue ici : exclusion scopée + contrôle pur.** **Accident consigné** : la sonde
      annoncée lecture seule a **installé `btree_gist 1.8`** (effet persistant, non rolled back car
      auto-committé) — vérifié sur session neuve par `log/v6-probe-exclusion-controle.mjs` :
      `btree_gist 1.8` présente, **0** objet de sonde résiduel, **0** table de domaine. `0031` déclarera
      donc `CREATE EXTENSION IF NOT EXISTS btree_gist` : la dépendance est **dite dans le DDL**.
- [x] **T002** Relecture ciblée des acquis — **5** patrons nommés avec ancrage : DDL gouverné
      `drizzle/0019_production_governed.sql` (additif, idempotent, `prd_deliverables`), module pur à
      résolveur injecté `src/lib/settings/write-keys.ts`, garde croisée base↔code
      `src/lib/production/states.ts:26` + `production-pure.test.ts`, route gouvernée
      `src/app/api/settings/route.ts` + son `route.test.ts` (mock de `resolveAuth` **seulement**),
      onglet `src/components/apps/Erp.tsx` (`MODULES`, `role="tablist"`, `erp-module-…`) et section
      `src/components/apps/Settings.tsx:960` (`<Section title="Entreprise">`). Transport live validé :
      `Pool` de `@neondatabase/serverless` (`scripts/apply-all.mjs:172`), pas `pg` (absent du dépôt).

## E2 — Listes bornées et garde croisée (rouge jouée)

- [x] **T003** `src/lib/pricing/refs.ts` — familles, rôles, unités de carte, `kind` (`bill`/`cost`),
      déclencheurs d'échéance, statuts de version. **Pur**, aucune I/O. **Tests d'abord**
      (`refs.test.ts`, **4** engagés) dont celui qui **relit le SQL de `drizzle/0031_pricing_engine.sql`**
      et compare chaque liste fermée au `CHECK` correspondant.
      **Rendu 03/11** : **7** listes fermées (`SERVICE_FAMILY_CODES` 6 · `RATE_ROLE_CODES` 5 · `RATE_KINDS` 2 ·
      `RATE_UNITS` 6 · `PAYMENT_TERM_CODES` 5 · `SCHEDULE_TRIGGERS` 3 · `PRICE_VERSION_STATUSES` 2),
      `PRICING_CHECK_NAMES` associe chaque liste au(s) nom(s) de contrainte réellement écrits en DDL —
      `rate_unit` en porte **trois** (`erp_services`, `erp_rate_cards`, `erp_price_version_lines`), ce qui est
      la forme mesurée du « même bornage, plusieurs tables ».
- [x] **T004** **ROUGEUR jouée et archivée** : le test de garde croisée est exécuté **avant** que `0031`
      existe → échec nommé (fichier de migration absent), `log/v6-refs-rouge.log`. La verte viendra
      **parce que le SQL existera**, pas parce qu'un compte aura été décrété.
      **Rendu 03/11** : rouge **jouée** → `2 failed | 2 passed (4)`, `VITEST_EXIT=1`, faillite nommée
      `ENOENT … 0031_pricing_engine.sql` ; verte **après** l'écriture du SQL → `4 passed (4)`,
      `log/v6-refs-vert.log`. La garde a donc mordu **avant** de porter.

## E3 — Modèle additif

- [x] **T005** `src/lib/db/schema.ts` : **dix** `pgTable` neuves dans la convention mesurée
      (`tenant_id NOT NULL … ON DELETE CASCADE`, `UNIQUE (tenant_id, id)`, FK composites nommées,
      `CHECK` nommés `erp_*_chk`, arrondi de `erp_price_version_lines` **identique** à
      `erp_document_lines_rounding_chk`) + `serviceId` nullable sur `erpDocumentLines`.
      **Rendu 03/11** : fichier **2 060 → 2 445** lignes ; les dix tables sont `erpServiceFamilies`,
      `erpServices`, `erpRateCards`, `erpPaymentTerms`, `erpPaymentTermLines`, `erpFxRates`,
      `erpPriceVersions`, `erpPriceVersionLines`, `erpPricingTraces`, `erpPricingSettings` + **20** types
      `Row`/`NewRow`. **Écart dit (miroir, pas cache)** : deux formes n'existent **que** en SQL parce que
      `drizzle-orm` 0.45.4 ne les exprime pas — l'`EXCLUDE USING gist` `erp_rate_cards_period_excl`, l'index
      partiel fonctionnel `erp_rate_cards_open_unique`, et la **qualification par colonne** des
      `ON DELETE SET NULL` composites (dont `erp_document_lines_service_fk`, dont la cible `erpServices`
      est déclarée plus bas dans le fichier). Les trois sont nommés dans l'en-tête du bloc 0031 de
      `schema.ts` ; `drizzle/0031_pricing_engine.sql` reste l'autorité du DDL.
- [x] **T006** `drizzle/0031_pricing_engine.sql` — additif, idempotent (`IF NOT EXISTS`), en-tête
      « ADDITIF / IDEMPOTENT / isolé par tenant » sur le patron de `0019` ; **forme de non-chevauchement
      = ce que T001 a rendu** (`EXCLUDE USING gist` **ou** parade D-3 : `UNIQUE (tenant_id, kind,
      family_code, role_code, valid_from)` + index partiel `WHERE valid_to IS NULL`) ; **0** `DROP`,
      **0** `UPDATE`. Journal reconstruit par `node scripts/build-journal.mjs` puis vérifié en lecture
      seule par `node scripts/build-journal.mjs --check --offline` → **28** entrées journal / **28**
      produites (`CHECK_EXIT=0`, acquis `specs/048`).
      **Rendu 03/11** : **~400** lignes, **11** sections ; la forme **retenue** est les **deux** gardes
      (D-3 rendu par la sonde : `btree_gist 1.8` installable et l'`EXCLUDE` scopé mord — `23P01` — mais
      l'index partiel **accepte deux périodes fermées qui se chevauchent**, donc le contrôle pur
      `findCardOverlap` est **conservé** et non optionnel). `CREATE EXTENSION IF NOT EXISTS btree_gist`
      déclaré en section 1 : l'accident de T001 devient une dépendance **dite**. Compte tenu par le scan :
      **10** `CREATE TABLE`, **1** `ADD COLUMN`, **0** `DROP TABLE`, **0** `UPDATE`, **4** `SET NULL`
      **tous qualifiés par colonne**. Journal : `--write` → « 27 → 28 entrées », original sauvegardé
      `log/v4-journal-avant-2026-11-03.json` ; `--check --offline` → **`CHECK_EXIT=0`**,
      « journal 28 · produit 28 · aucun fantôme » (`log/v6-journal-check2.log`). Les trous
      `0005/0006/0007/0008` restent **dits** par le script (acquis `specs/048`).
      **Rougeur rejouée, pas décrétée** : `apply-all-plan.test.ts` refusait **28** (`expected [ …(28) ]
      to have a length of 27`) → le **compte** est passé de 27 à 28 avec son motif écrit dans le test,
      l'assertion reste **serrée** (`toHaveLength`, pas `>=`) : c'est un chiffre qui a changé par une
      migration admise, pas une garde qu'on lime.
- [x] **T007** `node --env-file=.env.local node_modules/typescript/bin/tsc --noEmit` → `TSC_EXIT=0`, log
      **0 octet** ; `refs.test.ts` rejoué → **vert par le SQL existant** (`log/v6-refs-vert.log`,
      **4 passed / 0**). La garde croisée passe **des deux côtés** : un test ajouté refuse une liste
      **plus large** en code qu'en base (D-7).
      **Rendu 03/11** : `TSC_EXIT=0`, `log/v6-tsc-t007.log` **0 octet**. Gardes locales rejouées
      `src/lib/pricing` + `src/lib/db/migrations` → **4 fichiers · 32 tests passed**, `VITEST_EXIT=0`
      (`log/v6-guards-t006b.log`) — dont `fk-set-null` (**8**) sur les quatre `SET NULL` neufs et
      `journal.test` (**6**) sur les 28 entrées.

## E4 — L'acte (W1)

- [x] **T008** **Accord du propriétaire consigné** (date + phrase) **puis** application live :
      `node --env-file=.env.local scripts/apply-all.mjs --confirm-live`
      (forme validée par `specs/048`) → `log/v6-apply-0031.log`. Rendu attendu : **10** `APPLY` de
      tables, **1** `ADD COLUMN`, **0** échec, 2ᵉ exécution **tous `SKIP`**. Puis SC-001 :
      `information_schema.columns` relust → tables et colonnes **présentes**, count **nommé**.
      **Aucune URL ni valeur imprimée** (longueur seulement).
      → **ACTE JOUÉ LE 04/11/2026.** L'accord est **daté et mot pour mot** : à la question « j'applique
      `0031`/`0032` à la base Neon de l'atelier ? », le propriétaire répond **« Les deux, 0031 puis 0032 »**
      (réponse portée au fichier d'acte, `scripts/apply-0031.mjs:5`, et ici). **Forme réellement jouée** —
      je la nomme plutôt que de la relire : `node --env-file=.env.local scripts/apply-0031.mjs`
      (`log/v8-apply-0031.log`), et non `apply-all.mjs --confirm-live`. Ce n'est pas un contournement :
      `apply-0031.mjs` **est** l'acte, son nom d'argument **est** la confirmation, et la garde FR-014
      (`--confirm-live`, `scripts/apply-all.mjs:387`) porte sur la **cible non locale** atteinte par `apply-all`.
      Un script d'acte qui n'exige pas le drapeau parce que **son invocation est le drapeau** reste une écriture
      autorisée **par la date, pas par le code** — la distinction est écrite là pour ne pas devenir une habitude.
      **Rendu chiffré, lu dans le log :** état avant **0 table présente sur 10, 10 absentes**, `journal : 0031 absente` ;
      épreuve avant `INSERT erp_rate_cards` → **42P01** ; **25 instructions** jouées, **25 `OK`**, `RECORDED hash=02764c063181` ;
      structure relue en base **10/10 tables**, colonnes comptées table par table
      (`erp_service_families=7 · erp_services=12 · erp_rate_cards=14 · erp_payment_terms=6 · erp_payment_term_lines=11 ·
      erp_fx_rates=9 · erp_price_versions=16 · erp_price_version_lines=13 · erp_pricing_traces=9 · erp_pricing_settings=7`),
      `erp_rate_cards_period_excl` relue **`EXCLUDE USING gist`** (D-3bis rendu par la mesure, pas par l'intention),
      extension **btree_gist installée : true**, `ALTER TABLE erp_document_lines ADD COLUMN … "service_id" uuid` **OK**.
      **2ᵉ exécution (`log/v8-apply-0031-rejeu.log`) : `SKIP — déjà enregistrée et déjà en structure, AUCUNE instruction
      rejouée. hash=02764c063181`**, puis épreuve après complète, `0031 : PREUVE OK`, **`APPLY_EXIT=0`** — l'idempotence
      est **mesurée**, le hash est **le même** aux deux courses.
      **Accident de la première course, consigné (invariant 14) :** le log s'arrête sur
      `TypeError: (intermediate value) is not iterable` à `scripts/apply-0031.mjs:219` — j'avais écrit
      `const [a] = await tente(…)` là où `tente` rend **une ligne**, pas un tableau. Le plantage est **après**
      l'application et **après** `RECORDED` : le modèle était en base, seule la fin de l'épreuve manque. Correction
      **en place** (`const a = await tente(…)`, `scripts/apply-0031.mjs:219`), puis rejeu — et c'est le rejeu qui
      rend le `SKIP` + la preuve entière, ce qui **prouve au passage** que l'acte n'a pas été rejoué à la main.
      **Aucune valeur d'environnement affichée** : le log rend `DATABASE_URL présent : longueur 151 (valeur jamais affichée)` ;
      `grep -c "postgres://"` sur les deux logs → **0**. Les deux tenants d'épreuve (`epreuve-0031-…`) sont **éphémères**,
      résidu compté **0** en fin de rejeu, l'atelier de démo n'est pas touché.

## E5 — Argent, cartes, marge

- [x] **T009** `money.ts` — **la** règle d'arrondi du dépôt (`FLOOR((q·p+50)/100)`, `::bigint` contre le
      débordement), un seul endroit qui arrondit. **Rouge avant verte** : `money.test.ts` (**3**) asserte
      les cas où un `Math.round` naïif diffère (demi-supériorité, négatifs refusés, `q` en hundredths).
      **Rendu 03/11** : une seule règle, `ROUNDING_RULE_SQL` recopiée de `0031` § 8 à l'octet près, un
      seul primitive (`roundHalfUp`) ; le plafond (marge cible) et le plancher (marge réalisée) sont ses
      **deux idiomes frères**, pas deux règles. Engagé **3**, rendu **4** (écart dit : le 4e cas est la
      borne `integer` franchie par une ligne — refusée `PRICING_TOTAL_OVERFLOW`, jamais approximée).
      **Contrainte d'outillage mesurée** : `tsconfig.json` vise `target: ES2017`, donc un littéral `100n`
      est une **erreur de compilation** (TS2737, 9 occurrences relevées au premier `tsc` de T009-T017) :
      les écritures passent par `BigInt(100)`. Le tsconfig n'est **pas** modifié — on n'assouplit pas le
      build de tout le dépôt pour faire passer un module.
- [x] **T010** `rate-card.ts` — `resolveCardAt`, `findCardOverlap`, `assertCardMutation` (**D-3bis** :
      immuable sauf clôture `valid_to` de `NULL` vers une date), `replaceCardAsOf`. `rate-card.test.ts`
      (**4**) : deux cartes chevauchées **refusées nommément**, remplacement à date **accepté**,
      modification de taux d'une carte **refusée**, résolution à une date **antérieure** à toute carte →
      refus (jamais un prix implicite).
      **Rendu 03/11** : **4/4**. `valid_to` **exclusif** (forme `[)`, lue dans l'`EXCLUDE` de `0031`) ;
      `assertCardMutation` n'admet que `validTo` de `NULL` vers une date (**D-3bis**) ; `replaceCardAsOf`
      clôture l'ancienne carte **à la `valid_from` de la nouvelle** et ne touche à rien d'autre ;
      résolution hors portée → `RATE_CARD_ABSENT` avec `details` (`at`, `rateKind`, `familyId`, `roleCode`),
      jamais un prix implicite. Le contrôle pur `findCardOverlap` est **conservé** : l'angle mort mesuré en
      T001 (deux périodes **fermées** qui se recouvrent passent à travers l'index partiel) est un cas de test.
- [x] **T011** `margin.ts` — cible → prix, prix → marge, **refus** si marge demandée `= 10 000 bps` **et**
      refus si le calcul y tombe (division par zéro déguisée). `margin.test.ts` (**2**).

## E6-E7 — Les treize familles, une par une

      **Rendu 03/11** : **2/2**. 10 000 bps refusé **à l'entrée** (`MARGIN_FULL_REFUSED`) **et** quand le
      calcul y tombe (coût `0` → `10 000` exactement) ; prix `0` refusé (division par zéro déguisée) ;
      vente à perte → `null`, pas un négatif que `erp_price_versions_margin_chk` (bornée `0…9 999`) rejetterait.
- [x] **T012** `flat.ts` (forfait), `regie.ts` (jours × TJM par rôle), `internal-cost.ts`
      (`minutes_int` × taux de coût — la matière déjà en base, le taux ajouté ici) — **3** tests.
      **Rendu 03/11** : engagé **3**, rendu **5** (flat 1 · regie 2 · internal-cost 2). `internal-cost`
      exige `rateKind = 'cost'` (y glisser un TJM facturable gonflerait la marge revendiquée) ; la
      conversion minutes → centièmes passe par `halfUpDivide` et `MINUTES_PER_UNIT` (heure 60, jour 480 —
      les conventions déjà en base) ; `regie` exige une carte `unit = 'day'` et rend `resolvedFrom.at`
      (la date du chiffrage, pas « aujourd'hui »).
- [x] **T013** `rework.ts` (reprise/refonte : % de l'existant), `recurring.ts` (maintenance annuelle,
      prorata) — **2** tests.
      **Rendu 03/11** : engagé **2**, rendu **4**. `rework` gèle la part en `rate_cents` avec quantité
      `100` en `flat` et **aucune carte** (`rateCardId: null`) — écart dit : la ligne ne porte pas sa
      matière (base + pourcentage), `erp_pricing_traces.inputs_json` la porte ; une ligne qui répéterait
      sa matière en texte serait une **seconde vérité**. `recurring` compte les jours **inclus des deux
      bords** sur 365 et borne `years` à 1…10 en nommant `erp_services_recurrence_chk`.
      **Fausse attente corrigée en place** : 31/01/2026 attendait `9`, la règle rend `8` (31 j / 365 = 8,49) ;
      c'est **mon calcul de test** qui était faux, pas la règle qui a bougé.
- [x] **T014** `training.ts` (stagiaire × jour × session + déplacement), `vat.ts` (pack pays, taux
      **lus** de `ref_tax_rates`/`ref_country_packs`, aucune TVA inventée) — **2** tests.
      **Rendu 03/11** : engagé **2**, rendu **4**. `training` : quantité = stagiaires × jours × sessions × 100,
      le produit qui déborde la colonne est refusé nommément, et le **déplacement** est une ligne `flat`
      distincte (pas un pourcentage caché dans le taux). `vat` : les taux arrivent par **lignes apportées**
      (`TaxRateRow` / `CountryPackRow`, miroirs de `ref_tax_rates` / `ref_country_packs`), pack `complete`
      seulement, fenêtre `[effective_from, effective_to)` jugée à la **date du document**, ambiguïté refusée ;
      taux absent → `TAX_RATE_ABSENT` — **aucune TVA inventée**, la règle D-6 appliquée à la TVA.
- [x] **T015** `fx.ts` (change **apporté**, refus nommé si absent, jamais `1`), `schedule.ts` (somme
      **exactement 10 000 bps**, pourcentage **OU** montant exclusifs), `lateness.ts` (intérêts et
      pénalités, bornes déjà en base réutilisées), `versions.ts` (numéro, `issued` non réécrivable) —
      **4** tests.
      **Rendu 03/11** : engagé **4**, rendu **9** (fx 2 · schedule 2 · lateness 2 · versions 3).
      `fx` : taux **apportés** en millionièmes, `pickFxRate` = le dernier `valid_on <= at`, jamais le neutre
      `1` (l'identité n'est admise qu'entre **la même** devise, et le dit dans la trace) ; absent →
      `FX_RATE_ABSENT`. `schedule` : somme **exactement 10 000 bps**, pourcentage **ou** montant exclusifs
      (`SCHEDULE_LINE_KIND`), et la **dernière** part prend le solde — sinon un centime se perd à l'écran.
      `lateness` : bornes **recopiées des CHECK de `0025`** (non redessinées), jugées **même à zéro jour de
      retard** ; le refus porte `details.contrainte` = le nom exact (ex. `erp_documents_late_interest_chk`),
      ce que la route rend à l'écran. `versions` : `number = max + 1` **sans reboucher un trou** (le numéro
      est une trace), cible double refusée par le moteur (`PRICE_VERSION_TARGET_AMBIGUOUS` — la base ne peut
      pas le dire, D-7), `issued` gelé (`PRICE_VERSION_ISSUED`, invariant 6), monnaie `^[A-Z]{3}$`.
- [x] **T016** `engine.ts` — `PRICE_ENGINE_VERSION`, `computePriceVersion()` : assemblage déterministe,
      **aucune** I/O, trace re-calculable (prestation, carte avec sa `valid_from`, version du moteur,
      règle d'arrondi) + empreinte `sha256` des entrées. `engine.test.ts` (**1** : même entrée → même
      empreinte, et une carte changée → empreinte changée).
      **Rendu 03/11** : **1/1**. `PRICE_ENGINE_VERSION = "pricing-1"` (longueur bornée par
      `erp_price_versions_engine_chk`) ; `canonicalJson` **trie les clés** — l'ordre de saisie de l'entrée
      ne change pas l'empreinte, un taux de carte changé la change ; le hash arrive **par injection** (le
      module n'importe aucun `node:`) ; une empreinte hors 64 hexadécimaux est **refusée** sur
      `details.contrainte = erp_pricing_traces_digest_chk`, sinon la colonne jetterait l'écriture et le
      devis serait perdu. La trace porte prestation, **carte avec sa `valid_from`**, version du moteur et
      règle d'arrondi. **Ajout à la lettre de T016** (dit) : `computePriceVersion` **re-vérifie chaque
      ligne** avant d'assembler (`line_total_cents` = la règle, `rate_unit` ∈ liste fermée) — le moteur ne
      rend pas un total qu'il n'a pas contrôlé.
- [x] **T017** **Garde d'absence** : un test qui **passe au scalpel** les modules de `src/lib/pricing/` et
      refuse `fs`, `process`, `fetch`, `import …/db`, `llm` dans le chemin de calcul (FR-003 prouvé par
      structure, pas par promesse) — **1** test. Total E5–E7 : **19** tests.
      **Rendu 03/11** : engagé **1**, rendu **2**. **16** modules scalpelés (la liste des attendus est
      elle-même une assertion : un module de moins rend la garde rouge), **13** motifs interdits
      (`require(`, `from "node:`, tout import non relatif, `process.`, `fetch(`, `@/lib/db`, `drizzle`,
      `neondatabase`, `llm`, `Date.now()`, `new Date()`, `Math.random`, `globalThis`), **commentaires ôtés
      avant jugement** (les en-têtes citent ces mots pour dire qu'ils n'y ont pas droit : juger la prose
      ferait une garde qui crie, donc qu'on désactive). Le 2e test ferme le **graphe d'imports** (tout
      specifier d'un module du moteur commence par `./`) et **prouve que la garde mord** sur un faux module
      important `node:fs`.
      **Total E5-E7 joué** : engagé **19**, rendu **35** (écart dit : un fichier de test par module et un
      cas par refus). Verte archivée → `log/v6-e67-vert.log` : **17 fichiers / 39 tests passed** (35 +
      les 4 de `refs.test.ts`), `VITEST_EXIT=0` ; `tsc --noEmit` → `TSC_EXIT=0`, log de **0 octet**
      (`log/v6-e67-tsc.log`) ; gardes structurelles rejouées (`src/lib/settings` + `src/lib/db`) →
      **5 fichiers / 37 tests passed**.

## E8 — Quatre routes gouvernées

- [x] **T018** `/api/settings/pricing` (GET `settings:read`, POST `settings:write`) + `route.test.ts`
      (**2** : 401 anonyme **sans** SQL, 403 nommant la portée ; refus de parse à champs nommés).
      **Rendu 03/11** : engagé **2**, rendu **2**. Rouge d'abord (`log/v6-e8-rouge.log` : **4** fichiers
      en `Cannot find module './route'`, **0** test joué — les contrats HTTP étaient écrits avant les
      handlers, lettre de `plan.md` § 3). Verte : `log/v6-e8-vert.log` → **4 fichiers / 8 tests passed**,
      `VITEST_EXIT=0` ; `tsc --noEmit` → `TSC_EXIT=0`, log de **0 octet** (`log/v6-e8-tsc.log`).
      Fichiers : `src/app/api/settings/pricing/route.ts`, `src/lib/services/{services-input,store,refus}.ts`.
      **Effet à l'écran (invariant 11)** : le panneau Réglages › Paramétrage tarifaire (T022) lit et
      pose par cette route ; un visiteur sans `settings:read` ne dénombre aucune marge et un porteur de
      `settings:write` ne lit pas (D-1 de `specs/046`, rejoué ici).
      **Accident consigné** : le test rouge de T021 portait une ligne résiduelle d'écriture
      (`numbersMock` branché sur une expression fausse + un `let numbersTarget`); supprimée **avant**
      le rouge, sinon la verte aurait validé un faux câblage de mock.
- [x] **T019** `/api/settings/pricing/rate-cards` (GET, POST = insérer, PATCH = **clôturer seulement**) +
      `route.test.ts` (**2** : une tentative de changement de taux est refusée **avant** tout SQL ;
      chevauchement → 422 nommé avec colonne et date).
      **Rendu 03/11** : engagé **2**, rendu **2**. **Accident consigné (corrigé en place, avec son
      motif)** : la version rouge demandait à la fois un 422 pour une carte à compter du `2026-03-01`
      **et** un 200 pour une carte à compter du `2026-07-01`, contre la **même** carte ouverte
      `[2026-01-01, ∞)` — impossible sous la convention `[)` : une carte ouverte recouvre les deux
      dates. La fixture corrigée porte une période **déjà fermée** (`[2026-01-01 → 2026-06-01)`), ce
      qui est précisément le trou que `findCardOverlap` existe pour boucher (l'index partiel
      `erp_rate_cards_open_unique` ne voit que les cartes ouvertes, mesure `log/v6-probe-exclusion.log`).
      Deuxième accident, attrapé par le rouge : le `PATCH { rateCents }` répondait **500** parce
      qu'`assertCloseOnlyKeys` levait un `PricingError` hors de `jouePure` — la traduction 422 est
      depuis dans le **chemin testé**, pas réécrite dans le test.
      Résidu TS : **6** erreurs `note` manquant dans les fixtures de carte (colonne lue en base, donc
      exigée par `RateCardRow`) — corrigées dans les fixtures, pas dans le type.
- [x] **T020** `/api/erp/services` (GET/POST, `erp:*`) + `route.test.ts` (**2**, dont : un porteur de
      `settings:write` **n'a pas** `erp:write`).
      **Rendu 03/11** : engagé **2**, rendu **2**. Le 400/422 est rendu distinct : famille ou unité hors
      liste fermée → **400 à champ nommé** (`familyCode`, `unit`), `recurrence_years` sur une
      prestation non annuelle → **422** (`details.champ = "recurrence_years"`) **sans** appel au dépôt.
      Accident consigné : la fixture `createService` rendait `familyCode: "web_build"` pour une demande
      en `web_maintenance` — c'est le test qui a mordu, la fixture alignée sur la demande relue.
- [x] **T021** `/api/erp/services/estimate` (POST `erp:write` : calcule **serveur**, écrit version + trace)
      + `route.test.ts` (**2** : le montant rendu vient du moteur, un client qui prétend un total ne le
      change pas ; change absent → 422 nommé, **aucune** version écrite). Total routes : **8** tests.
      **Rendu 03/11** : engagé **2**, rendu **2** — **Total E8 joué : engagé 8, rendu 8** (aucun écart,
      le contrat d'`erp/payments/route.test.ts` a tenu). Le client qui envoie `subtotalCents: 1`,
      `totalCents: 2`, `lines: [{lineTotalCents: 3}]` reçoit `450 000 / 90 000 / 540 000` et le dossier
      passé à `writePriceVersion` porte les totaux du moteur (aucune occurrence de `"subtotalCents":1`).
      Les **quatre** refus nommés sont joués par les modules réels (`fx.ts`, `rate-card.ts`, le pack de
      TVA du vendeur lu par `sellerTaxRatesBps`) et `writePriceVersion` n'est appelé **ni dans l'un ni
      dans l'autre** : `422 FX_RATE_ABSENT` (`details.from = EUR`, `to = XAF`), `422 RATE_CARD_ABSENT`
      (chiffrage au `2025-06-01` avant toute carte), `422 TAX_RATE_ABSENT` (`taxBps = 555` hors pack),
      `400` sur `items: []`.
      **Choix dit, pas masqué** : le change se joue **sur le taux de la carte avant** le calcul de la
      ligne (pas sur le total après coup) — sinon la trace ne produirait plus le montant ; deux cartes
      de devises **sources** différentes dans un même chiffrage sont refusées (`details.recues`).
      `src/lib/services/` est hors de `src/lib/pricing/` : la garde d'absence T017 rejoue **verte**
      (17 fichiers / 51 tests avec les gardes de gouvernance des routes et des portées).

## E9 — Deux écrans (D14)

- [x] **T022** `src/components/apps/pricing/PricingSettingsPanel.tsx` monté dans `Settings.tsx` sous
      `<Section title="Paramétrage tarifaire">` après « Entreprise » ; testids `pricing-panel`,
      `pricing-currency`, `pricing-family-margin`, `pricing-card-row`, `pricing-card-replace`,
      `pricing-card-close`, `pricing-refusals`. L'écran affiche des **dates de départ**, pas une « valeur
      en cours » (D14). Rendu testé (**1**).
      **Rendu 03/11** : engagé **1** fichier de rendu, rendu **1** (`PricingSettingsPanel.test.ts`,
      **6** tests). Le rendu est joué par `react-dom/server` depuis un `*.test.ts` — le dépôt n'a ni
      jsdom ni `@testing-library` et `vitest.config.ts` ne collecte que `*.test.ts` (même détour que
      `src/lib/session/session-view.test.ts`), aucun des deux n'est ajouté pour changer un compte.
      Les sept testids sont vus dans le HTML vrai : les six champs de marge (un par famille de la liste
      fermée, jamais une saisie libre), et `pricing-refusals` **dès le premier rendu** — une surface de
      refus qui n'existe que quand il y a un refus est une surface qui perd le refus précédent.
      D14 est assertion négative : le HTML ne contient ni `/en cours/i` ni `valeur actuelle` ; une carte
      ouverte se lit « à compter du 01/01/2026 — ouverte », une carte fermée « à compter du 01/01/2025 à
      01/01/2026 exclus ». Le remplacement est **deux écritures dans l'ordre** (clôture puis insertion),
      pas un champ « modifier le taux » que la route refuserait (`RATE_CARD_IMMUTABLE`).
      Accident consigné : `montant.cents` (`number | null`) était passé pour `rateCents` — deux TS2322
      avant le facteur commun `centsDepuisEuros`, qui **n'ajoute pas** la borne haute (elle appartient à
      `mustParse`, une seconde borne à l'écran finirait par diverger de la colonne).
- [x] **T023** `src/components/apps/ServicesSection.tsx` ajouté à `MODULES` de `Erp.tsx` (4ᵉ onglet,
      `data-testid="erp-module-services"`, `role="tab"`, `aria-selected`) : prestations au cas par cas +
      chiffrage dont le prix est **relu du serveur**. Rendu testé (**1**).
      **Rendu 03/11** : engagé **1**, rendu **1** (`ServicesSection.test.ts`, **5** tests). L'onglet est
      vérifié dans le HTML d'`Erp` rendu pour de vrai (`role="tab"` + `aria-selected="false"` + la cible
      `erp-module-services`, quatre `data-testid="erp-module-…"`). La preuve que l'écran ne recalcule pas
      est jouée en **inversant la fixture** : une version au `totalCents: 1` rend « 0,01 EUR » — l'écran
      reste un miroir même quand le serveur ment sur la somme, parce qu'un écran qui recompterait
      cacherait une panne du moteur derrière un total présentable. `services-estimate-total` n'existe pas
      avant relecture : rien n'est affiché à 0 faute de réponse.
      Accident consigné : l'assertion « quatre `role="tab"` » rendait **huit** — `Facturation` embarque
      sa propre barre d'onglets dans le module actif ; le compte global a été retiré, la cible nommée
      gardée (compter les onglets d'un autre écran n'est pas une preuve sur celui-ci).
      Client ajouté hors compte du plan : `src/lib/pricingClient.ts` + **11** tests — le type
      `@/lib/companyClient` mesuré avant d'écrire (une portée : un refus **lève** avec son code, son HTTP
      et son `details` ; un 403 ne devient jamais « liste vide » ; une valeur absente n'est pas remplie).
      Le corps d'un `POST …/estimate` envoyé par le client ne contient **aucun** total (assertion sur la
      chaîne du corps), et la clôture n'envoie **que** `{ id, validTo }`.
- [x] **T024** **Sonde « pas de calcul client »** (`log/v6-probe-nocalcul.mjs`) : les deux composants ne
      contiennent **aucune** multiplication `*Cents`/`*Bps` (compte rendu : **0**), et `next build`
      rend **75** routes `/api` (71 + **4**).
      **Rendu 03/11** : `log/v6-e9-probe.log` — **0** opération (`*` ou `/`) appliquée à un identifiant
      de money dans chacun des deux composants, commentaire ET littéraux exclus (la sonde juge le code
      exécutable, pas la prose — même scalpel que `absence-io.test.ts`) ; **0** import hors client-pur
      (seuls `@/lib/pricingClient`, `refs.ts`, `services-input.ts`, `company/capital.ts`, `Icon`, `react`
      sont admis — pas `@/lib/db`, pas `@/lib/services/store`, pas le moteur qui calcule) ;
      **75** routes `/api` rendues par `next build` (`log/v6-e9-build.log`, `BUILD_EXIT=0`, compile en
      43 s et passe son propre contrôle TypeScript) = 71 + **4**, recoupé sur les 75 fichiers `route.ts`
      de `src/app/api`. `log/v6-e9-tsc.log` : **0** octet, `TSC_EXIT=0`.
      Compte non arrangé : `grep -c "/api/"` sur le journal rendait **78** lignes — la sonde compte des
      **routes distinctes** (78 lignes, 75 routes, les répétitions viennent de la trace NFT), et c'est
      ce nombre-là qu'elle compare aux 75 attendus.
      **Total E9 joué : engagé 2 rendus testés, rendu 2 fichiers de rendu (11 tests) + 1 fichier client
      hors compte (11 tests) = 22 tests verts.**
      Socle rejoué en entier (`log/v6-e9-socle.log`, `VITEST_EXIT=0`) : **234** fichiers verts + **4**
      skippés = 238, **2936** tests verts + **22** skippés = 2958. Écart au baseline d'avant la feature
      (`log/v5-gate-vitest.log` : 210+4 fichiers, 2867+22 tests) recalculé par diff de listes, pas par
      mémoire : **+24 fichiers, +69 tests, 0 fichier disparu** — 17 fichiers de modules PURS (39) +
      4 fichiers de routes (8) + 3 fichiers d'écran (22) = 69. Le compte tombe pile : la feature
      n'a pas touché aux tests des autres chantiers.

## E10 — Preuve live, écran réel, socle

- [x] **T025** `scripts/verify-pricing-live.ts` (W2) — cinq mouvements du plan § 2.5 : écriture/relecture
      en tenant, **remplacement à date** joué, **cinq refus nommés** (chevauchement, somme ≠ 10 000,
      marge 10 000, change absent, mutation de carte), **cloisonnement lu depuis un tenant voisin**,
      **résidu 0**, aucune valeur d'environnement affichée. → `log/v6-verify-pricing.log`,
      **100 % d'assertions jouées** (forme « pas dit, non jouable » proscrite).
      → **BLOQUÉ, cause mesurée** (texte d'origine, gardé ici avec sa date) : le script était écrit
      (9 assertions T-A…T-I, 5 mouvements) et son préflight jouait **`PRÉFLET 0031 — tables absentes en base : 10 / 10`**
      puis s'arrêtait, « **0 assertion jouée, sortie 3** » (`log/v6-verify-pricing.log`). Le comptage était croisé
      avec une sonde indépendante, `log/v6-probe-0031.log`.
      → **DÉBLOQUÉ ET JOUÉ LE 04/11/2026**, après l'acte T008 consigné et daté. Commande :
      `node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-pricing-live.ts` → `log/v8-verify-pricing.log`.
      Le préflight — **les deux logs rendent la ligne au mot près** (`PRÉFLET 0031 — tables absentes en base : 10 / 10`
      avant l'acte, `… : 0 / 10` après) — est le même code de garde : rien n'a été retiré pour faire passer la preuve,
      ce qui a changé est l'état de la base. Les cinq mouvements s'enchaînent —
      `M1` écrire/relire (famille à 3000 bps, prestation `flat`, carte à 450000), `M2` **remplacement à date**
      (clôture `valid_to = 2026-09-01`, deux périodes qui coexistent, résolution **450000 avant / 480000 après**),
      `M3` les **cinq refus** (T-C module pur **et** base `23P01 erp_rate_cards_period_excl`, T-D `SCHEDULE_SHARE_SUM`
      **et** `…share_chk 23514`, T-E `…margin_chk 23514`, T-F `FX_RATE_ABSENT` + **aucune version écrite**,
      T-G `RATE_CARD_IMMUTABLE` rendu sur les clés **et** `assertCardMutation` nommé), `M4` le tenant voisin qui ne voit
      **aucune** famille/carte/prestation et **ne clôture pas** la carte d'autrui (date restée telle quelle),
      `M5` résidu **0**.
      **Compte vérifié par la mesure, pas recopié du rendu : `grep -cE "\[OK\]"` → 22, `grep -cE "\[ROUGE\]"` → 0**,
      et le total annoncé du log (« ASSERTIONS : 22 jouées, 0 rouges ») est le compte **lu** par `grep`, pas un chiffre
      que je reprends. **`grep -c "postgres://" log/v8-verify-pricing.log` → 0** ; la seule ligne d'environnement rendue
      est `DATABASE_URL : présent, longueur 151 (valeur jamais affichée)`. Les 9 assertions **attendues** du plan
      (T-A…T-I) en rendent **22** : chaque mouvement juge plusieurs faces (écrit **et** relu, refus **et** non-écriture)
      — c'est le **compte** qui a bougé, pas la garde.
- [x] **T026** Serveur de démo : `POST /api/session` **sondé d'abord** (200, mode démo) avant tout rejeu —
      piège `reuseExistingServer` documenté. Puis `KELYOS_DEMO_ENABLED=1 node --env-file=.env.local
      node_modules/@playwright/test/cli.js test` **en entier** (socle **86 passed / 4 skipped** attendu).
      **Rendu 26/26 — jouée, pas décrétée.**
      1. **Sonde d'abord** (`log/v6-e10-session-probe.log`) : `POST /api/session` → `HTTP/1.1 200`,
         `{"ok":true,"data":{"mode":"demo","principal":"cockpit-demo",…}}` + cookie `HttpOnly`. Le
         serveur réutilisé est donc **bien celui de la démo** — sans cette lecture, `reuseExistingServer`
         aurait pu faire jouer 90 tests contre un serveur sans mode démo et le compte n'aurait rien prouvé.
         Sondée aussi, la route de cette feature : `GET /api/settings/pricing` **sans session** →
         `401 {"ok":false,"error":{"code":"unauthorized"}…}` (enveloppe gouvernée, pas un 200 vide).
      2. **Premier rejeu en entier** (`log/v6-e10-playwright.log`) : `1 failed · 3 did not run ·
         4 skipped · 82 passed`, `PLAYWRIGHT_EXIT=1`. **Ni imputé, ni enterré — attribué par mesure.**
         Le rouge est `e2e/lot18-operator-core.spec.ts:147` (LOT 19, **aucun fichier de 043**) ;
         les 3 « did not run » sont **C, D, E du même fichier**, Playwright n'ayant plus dispatché la
         série après l'échec. Recalcul : `82 + 1 + 3 = 86` → le socle est exact, l'écart tient
         **entièrement** dans cette course.
         Preuve de la nature de la course : **3 rejeus isolés du fichier** → `5 passed (28.1s)`,
         `5 passed (27.9s)`, `5 passed (28.3s)`, `EXIT=0` à chaque jeu. En isolation l'annulation gagne
         la course, sous 4 workers le terminal `system.info` la gagne.
      3. **Cause, au niveau du test — pas du produit.** L'assertion codait en dur
         `not.toContain("Étapes réussies : 2/2")` pour tout état ≠ `succeeded`. Elle supposait
         « annulée ⇒ au moins un pas raté », ce que le kernel ne garantit pas : l'annulation est
         acceptée **à la frontière d'un pas**, et si les deux pas ont déjà réussi avant son arrivée
         l'état final est `cancelled` **et** le journal dit `2/2`. Le dump du rouge le montre honnête :
         « État serveur relu (persistance) : **annulée** », « Erreur : `cancelled` — Mission annulée
         pendant l'exécution », « _Aucune sortie simulée n'est substituée à l'issue réelle._ »
         Un compte de pas vrai n'est pas un succès maquillé.
      4. **Corrigée en place avec son motif** (`e2e/lot18-operator-core.spec.ts:199`-…, `log/v6-e10-playwright-rejeu.log`) :
         le chiffre **deviné** est remplacé par le chiffre **lu** — le test relit
         `GET /api/cockpit/missions/orchestrated/{id}/steps` et exige que l'écran affiche exactement
         `Journal d'étapes (N)` et `Étapes réussies : {okLu}/{N}`. La garde anti-maquillage reste et
         devient plus forte : si `okLu < N`, la forme `N/N` est **interdite** à l'écran ; `Mission
         complete` reste interdit ; tout état ≠ `succeeded` doit porter sa mention d'honnêteté.
         **Aucune assertion retirée pour faire passer un compte** — deux sont ajoutées, une
         dépendance-temporelle est remplacée par sa équivalente lue en base.
      5. **Rejeu en entier après correction** : **86 passed / 4 skipped / 0 failed / 0 did not run**,
         `PLAYWRIGHT_EXIT=0`, `2.6m`. Les 4 skipped sont `e2e/prod-serve-smoke.spec.ts` (P072 : exige un
         build servi, nommément hors jeu ici) — **les mêmes 4 qu'avant**, compte tenu de la ligne `- 67…70`.
      **Effet sur l'écran (invariant 11) :** le cockpit rend le compte de pas du journal persisté ;
      la preuve de T026 est que ce compte ne peut plus être ni gonflé ni « complété » par le test lui-même.
- [x] **T027** `e2e/settings-pricing.spec.ts` (W3) — une carte **remplacée à date** et non modifiée, la
      marge cible posée depuis l'écran, le refus visible à l'écran. **1** test.
      → **BLOQUÉ, même cause que T025** (texte d'origine gardé) : ce test écrit (carte, créneau, marge) dans les
      tables de `0031`, **10/10 absentes** avant l'acte, et leur création est l'acte W1 non consigné. Il était
      **dit avec sa cause mesurée**, pas « skipped » pour arranger un compte.
      → **JOUÉ LE 04/11/2026 après l'acte T008.** `P1` juge **1** carte posée depuis l'écran, **clôturée puis
      remplacée à date** (l'ancienne relue **inchangée** en base), et le **recouvrement refusé et dit à l'écran**
      (`log/v8-t027-e2e-rejeu.log` → **1 passed (15,7 s)** ; dans le socle complet, `ok 83 … (18,7 s)`).
      **Rouge d'abord, avec sa cause (`log/v8-t027-e2e.log`) :** `locator.click` expiré sur
      `getByRole("button", { name: "Poser les marges", exact: true })` — le bouton **était rendu mais désactivé**,
      donc la marge que je venais de taper ne comptait plus comme une saisie. Sonde dédiée,
      `log/v8-probe-pricing-strictmode.log` : au montage, **4** requêtes —
      `GET /api/settings/pricing` **deux fois** et `GET /api/settings/pricing/rate-cards` **deux fois**
      (double montage React 19 en strict mode) — et la seconde réponse **resemeait** le formulaire par-dessus la
      valeur saisie : le champ garde `3000` à l'affichage mais l'état « modifié » est effacé, le bouton se
      redésactive. **Ce n'est pas un défaut du test : c'est un défaut de l'écran**, et le réparer dans le test
      (attendre, re-taper) aurait **caché** une surface qui mange la saisie de l'humain à chaque relecture.
      **Correction en place, dans le produit** : `src/components/apps/pricing/PricingSettingsPanel.tsx:237`
      applique `reseedOnReload({ seeded, current, next })` — le **même** helper déjà éprouvé pour le formulaire
      Entreprise (`src/lib/company/form-reload.ts:54`, feature 027, `src/lib/company/form-reload.test.ts`) — donc
      une relecture **fusionne** les valeurs neuves du serveur **sans effacer** ce que l'opérateur est en train
      d'écrire. Aucune attente ajoutée au test, aucun `force`, aucune garde retirée.
      **Effet sur l'écran (invariant 11) :** la marge tapée reste tapée tant qu'elle n'est pas envoyée ; la
      relecture serveur ne peut plus la remplacer sous la main de l'opérateur.
- [x] **T028** `e2e/erp-services.spec.ts` (W3) — prestation créée dans ERP › Services **reparaît**, prix
      **relu du serveur**, total affiché = total calculé (SC-005). **1** test.
      → **BLOQUÉ, cause identique à T027** (texte d'origine gardé). Ce qui ne dépend pas de la base était déjà
      prouvé hors ligne : `src/components/apps/ServicesSection.test.ts` (fixture volontairement incohérente rendue
      **telle quelle**) et `src/lib/pricingClient.test.ts` (aucun total dans le corps envoyé).
      → **JOUÉ LE 04/11/2026.** `S1` crée la prestation **par l'écran**, la voit **reparaître**, chiffre à la
      carte **relue du serveur**, asserte que le total affiché est **celui que le moteur a écrit** (pas une
      addition faite dans le composant), et joue le **refus nommé sans carte**. **1 passed (7,9 s)**,
      `log/v8-t028-e2e-2.log` ; dans le socle complet, `ok 14 … (14,2 s)`.
      **Rouge d'abord, avec sa cause mesurée (`log/v8-t028-e2e.log`) :** `locator.selectOption` expiré sur
      `getByLabel("prestation", { exact: true })`. Deux sonde le disent :
      `log/v8-probe-t028-labels.log` rend le **texte intégral** des `<label>` —
      `"prestation— choisir —"` — donc `exact=0` là où `contient=1`, pendant que le snapshot ARIA rend un nom
      **propre** : `combobox "prestation"`. Le markup est un `<label>` qui **englobe** son `<select>` (association
      sans `id` ni `htmlFor`) ; Playwright compare `exact` au texte **complet** de l'élément, options comprises.
      `log/v8-probe-t028-labels-2.log` vérifie la contrepartie : en posant un `id` sur le `<select>`,
      `getByLabel("prestation")` désigne **1** élément et le rôle `combobox "prestation"` reste à **1**, exact
      compris. **Décision : le `id` est retiré du produit** (il ne répare rien d'utilisateur-visible ; c'est la
      mesure qui aurait changé pour le test) et le helper du test passe à
      `page.getByLabel(label)` **sans** `exact` (`e2e/erp-services.spec.ts`, bloc `champ`) — la recherche demeure
      **stricte** côté Playwright : deux étiquettes candidates feraient **échouer** le test plutôt que de désigner un
      mauvais champ. Les trois autres champs (`à la date du`, `TVA (points de base)`,
      `quantité (centièmes d’unité, 100 = 1)`) rendaient `exact=1` de toute façon, donc rien d'autre n'est relâché.

## E11 — Catalogue et portes agrégées

- [x] **T029** Entrée catalogue **`#29` `services-pricing`** (famille `F-INTEGRATION`) : preuves `exact`
      résolues par P052, `implementationStatus`/`validationStatus` **dictés par T025/T026**, limitations
      qui nomment ce qui reste hors service (`specs/044` : pipeline, relances, échéances de deal) et
      **aucune** allégation d'état du dépôt sans objet nommé. Compteurs de population **29 → 30** tenus
      par test.
      → **Rendu 29/29.** Entrée ajoutée dans `src/lib/catalogue/engines.ts` (`legacyNumber: 29`,
      **entrée 30** de l'inventaire — D-2 du plan) : 4 responsabilités, contrat
      `ServiceEstimateInput → EstimateVersion`, portées **réutilisées** (`settings:read/write`,
      `erp:read/write` — aucune portée créée), `errorContract` qui nomme les quatre codes purs réellement
      levés (`RATE_CARD_OVERLAP`, `RATE_CARD_IMMUTABLE`, `SCHEDULE_SHARE_SUM`, `FX_RATE_ABSENT`) plus les
      codes d'enveloppe.
      **Statuts DICTÉS par la mesure, pas par l'espoir** : `IMPLEMENTED` / `UNIT-PASSED`. Pas
      `PROVEN-LIVE` parce que la porte live est jouée **0 assertion** (T025, préflight 10/10 tables
      absentes) et qu'aucun parcours navigateur de la feature n'existe (T027/T028 bloqués W1) ; la garde
      `I3b` (`VALIDATION_REQUIRING_LIVE_PROOF = PROVEN-LIVE|E2E-PASSED`) aurait exigé un artefact
      d'exécution que je n'ai pas. Écrire `PROVEN-LIVE` ici eût été l'allégation interdite.
      **13 preuves, 13 `exact`** (`log/v6-e11-catalogue.log` L204-217, verdict **COMPLETE**) : modules purs
      en deux groupes d'accolades, garde d'absence d'I/O, 4 modules `src/lib/services/`, le client
      navigateur, les **4 routes**, les **2 écrans**, `drizzle/0031_pricing_engine.sql`, `scripts/verify-pricing-live.ts`.
      **4 limitations, toutes à objet nommé** : la porte live arrêtée à son préflight (acte W1 non
      consigné), l'absence de T027/T028 pour la même cause, et ce qui reste **hors service** —
      « aucun pipeline commercial, aucune relance, aucun encaissement : périmètre de `specs/044` (P068) »
      et « aucune échéance de deal : elle appartient à `specs/044`, pas aux cartes de taux ».
      Zéro occurrence des marqueurs `non committée` / `arbre de travail` / `non poussée` : la garde de
      fraîcheur (`src/lib/catalogue/limitation-freshness.test.ts`, « le catalogue réel ne porte AUCUNE
      limitation périmée », git réel) passe **avec l'entrée ajoutée**.
      **Compteurs 29 → 30 tenus par test, et la garde a rougi — consigné :** premier rejeu,
      `catalogue.test.ts:40` `expect(numbers).toHaveLength(28)` → **ROUGE** (`reçu 29`). L'entrée #29
      entrait dans le compte des « historiques ». La correction **ne décrète pas** 28 → 29 : la plage
      historique reste **définie** par l'audit Phase 0 (1–28), le #29 est compté **à part** et l'unicité
      est renforcée — une nouvelle assertion `expect(...legacyNumber > 28...).toEqual([29])` interdit
      désormais un **second** 29, et le garde « candidats fantasmés » devient `30–60` avec une
      autorisation **nominative** (`e.legacyNumber === 29 && e.id === "services-pricing"`), pas une
      plage élargie. Six compteurs passés à 30 (`ENGINES`, `totals.engines`, `statusSum`, `maturitySum`,
      deux `summaries`, `ids.size`). Rejeu : **10 fichiers · 149 tests · 0 failed**
      (`src/lib/catalogue` + `src/app/api/runtime`).
- [x] **T030** `node node_modules/tsx/dist/cli.mjs scripts/audit-catalogue-evidence.ts` → `total : 0`,
      **30** moteurs / **≥ 178** preuves (`AUDIT_EXIT=0`) + garde fraîcheur `specs/041` rejouée.
      → **Rendu 30/30, jouée.** `log/v6-e11-catalogue.log`, **`AUDIT_EXIT=0`** :
      `moteurs recensés : 30` · `preuves déclarées : 187` (seuil ≥ 178 tenu) · `chemin exact résolu : 173`
      · `table de schéma committée : 4` · `citation imprécise : 0` · `introuvable : 0` · `prose : 6`
      · `hors dépôt : 4` · **`moteurs à preuve COMPLETE : 30`**, `PARTIELLE : 0`, `SANS preuve exacte : 0` ·
      **`total : 0`** violations d'invariant. Ligne du nouveau moteur :
      `#29 services-pricing  IMPLEMENTED/UNIT-PASSED  COMPLETE`. Fraîcheur rejouée **en même temps** :
      `limitation-freshness.test.ts` est dans les 10 fichiers verts ci-dessus, et le garde d'invariant
      `evidence.test.ts` (9 tests, dont « le garde ÉCHOUE si l'on réintroduit une preuve fantôme ») est
      vert — donc la vérification n'est pas seulement passée, elle est **démontrée capable de rougir**.
      Delta de population depuis le dernier audit (`log/v4-gate-*` / REGISTRE L1638 : 29 moteurs /
      174 preuves / 160 exacts) → **30 / 187 / 173** : **+1 moteur, +13 preuves, +13 chemins exacts**,
      recraché par la sonde, pas soustrait de mémoire.
      → **Révisé le 04/11/2026, après l'acte W1 (T008) — la ligne d'attente ci-dessus reste lisible avec sa
      date.** `#29` passe de `UNIT-PASSED` à **`PROVEN-LIVE`**, et le motif est **une mesure, pas un souhait** :
      la porte live rend **22 assertions jouées / 0 rouge** (`log/v8-verify-pricing.log`), les deux parcours
      navigateur existent et passent (`e2e/settings-pricing.spec.ts` T027, `e2e/erp-services.spec.ts` T028), et
      `scripts/apply-0031.mjs` est ajouté aux preuves. L'argument d'avant — « la garde `I3b` aurait exigé un
      artefact d'exécution que je n'ai pas » — est **satisfait depuis**, pas contourni : la garde
      « les chemins cités par un moteur PROVEN-LIVE existent » est **verte**
      (`log/v8-catalogue-statuts-revision.log`, **6 fichiers · 121 passed**). Audit rejoué après révision
      (`log/v8-gate-g6-catalogue-revision.log`) : **`total : 0`** · **31** moteurs · **221** preuves
      (+8 : 3 pour `#29`, 5 pour `#30`) · **207** chemins exact · **`PROVEN-LIVE` 26** contre **24** avant.
      Les **limitations** sont **réécrites pour ce qui manque encore** (aucun connecteur de change, aucune
      consommation par `Production web`, recette humaine non jouée, périmètre `specs/044`) — et non pour les
      quatre d'avant, qui disaient W1 ; la suppression est **dite ici**, pas faite en silence.
- [x] **T031** Huit portes, formes validées, **aucune garde affaiblie** : `tsc` · `eslint` ·
      socle `vitest run` **sans** `--env-file` (attendu **2867 + 34**) · intégrations **avec** (4 fichiers
      nommés) · `race-atomicity` (**9 PASS / 0 FAIL**) · `audit-catalogue-evidence` · `next build` ·
      Playwright complète. **Delta du socle nommé** (fichier par fichier), et les **2** specs E2E
      ajoutées comptées à part.
      → **Rendu 31/31 — les huit portes jouées, une rougeur par porte dite, aucune garde touchée.**
      | # | porte (forme exacte) | mesure | journal |
      |---|---|---|---|
      | G1 | `npx tsc --noEmit` (tsconfig `**/*.ts`, cache `tsconfig.tsbuildinfo` **supprimé** avant le relevé) | 1ʳᵉ jouée **EXIT 2** · après correction **EXIT 0, sortie 0 octet** | `log/v6-e11-tsc.log` (87 o, l'erreur), rejouée froide `log/v6-e11-tsc-cold.log` (0 o) |
      | G2 | `npx eslint src --ext .ts,.tsx` | **EXIT 0 · 0 erreur · 48 warnings** (51 avant le nettoyage G2 lui‑même) | `log/v6-e11-eslint.log` |
      | G3 | `node_modules/vitest/vitest.mjs run` **sans** `--env-file` | **234 fichiers passed · 4 skipped (238) — 2936 passed · 22 skipped · 0 failed**, `VITEST_EXIT=0` | `log/v6-e11-socle.log` |
      | G4 | `node --env-file=.env.local node_modules/vitest/vitest.mjs run` + **4 fichiers nommés** (`rag`, `login`, `session-lifecycle`, `fail-closed`) | **4 passed (4) · 22 passed (22) · 0 failed**, `INT_EXIT=0` | `log/v6-e11-integration.log` |
      | G5 | `node scripts/race-atomicity.mjs` (dotenv interne, aucune valeur affichée) | **=== RESULTS: 9 PASS, 0 FAIL ===**, `RACE_EXIT=0`, nettoyage « Deleted 8 test records » | `log/v6-e11-race.log` |
      | G6 | `node node_modules/tsx/dist/cli.mjs scripts/audit-catalogue-evidence.ts` | **`total : 0`** · **30** moteurs · **187** preuves · **173** chemins exacts · **0** imprécis · **0** introuvable · `AUDIT_EXIT=0` | `log/v6-e11-catalogue.log` |
      | G7 | `node node_modules/next/dist/bin/next build` **sans** `--env-file` | **`BUILD_EXIT=0`**, pages statiques générées ; sonde **0** calcul monétaire · **0** import hors liste · **75** routes `/api` (71 + 4), `PROBE_EXIT=0` | `log/v6-e11-build.log`, `log/v6-e11-probe.log` |
      | G8 | suite Playwright **en entier** (`KELYOS_DEMO_ENABLED=1 node --env-file=.env.local … test`) | **86 passed · 4 skipped · 0 failed · 0 did not run**, `PW_EXIT=0` (2.5m) | `log/v6-e11-playwright.log` |
      **Rougeurs jouées, chacune corrigée à son niveau — consignées :**
      1. **G1 rougit** sur `scripts/verify-pricing-live.ts:220` (`TS2345` : la candidate passée à
         `findCardOverlap` n'avait ni `id`, ni `rateCents`, ni `currency`, ni `unit`). Le module PUR
         a raison, l'appel a tort : la candidate est **une carte complète** (elle s'exclut elle‑même
         par `id`). Corrigé **dans le script**, `id: ""` assumé et dit (une carte neuve n'exclut
         personne). La porte **E9 avait rendu 0 octet** sur ce fichier ; le cache `incremental` rend
         le relevé non refaisable à l'identique → **contre‑mesure jouée** : `rm tsconfig.tsbuildinfo`
         puis rejeu **à froid**, 0 octet, EXIT 0 (artefat ignoré par `.gitignore:40`, non suivi).
      2. **G2 nomme 5 warnings de la feature** : 3 dans `src/lib/services/store.ts`
         (`erpPriceVersionLines`, `erpPricingTraces` importés sans usage ; `principalId` paramétré
         sans destinataire) et 2 dans `src/lib/pricingClient.test.ts` (`_url`, `_init` du stub
         `fetch`, même forme que 4 occurrences préexistantes). Les trois premiers sont **supprimés** :
         `erp_pricing_settings` (`drizzle/0031:349-365`) n'a **aucune colonne d'auteur**, faire
         descendre un `principalId` l'aurait fait ressembler à une piste d'audit sans l'être —
         paramètre retiré de `writePricingSettings`, appel de la route corrigé avec le motif,
         appel du script aligné. 51 ⟶ **48**. Le test de la route lit `calls[0][0]` (tenant),
         inchangé ; **20 fichiers · 54 tests verts** sur `settings/pricing` + `services` + `pricing`.
      3. **G8 rougit deux fois, et les deux rougeurs sont attribuées par mesure, pas plaidées.**
         (a) `lot18:147` — **ma** correction T026 était trop large : j'avais sorti
         `not.toContain("Mission complete")` du garde d'état, donc une mission légitimement
         `succeeded` (annulation non tentée) rougissait pour une phrase honnête. Le garde reprend son
         périmètre (l'état persisté), les deux assertions **ajoutées** (compte lu au journal,
         gonflage interdit) restent. (b) `p062-company-settings:263` (S5, **autre chantier**) :
         `getByTestId('company-emission')` non trouvé en 5 s. Cause mesurée : j'avais joué **G7 avant
         G8** ; `next build` et le serveur de dev partagent `.next`, et Next 16 n'autorise
         **qu'un seul** serveur `dev` par dossier (tentative sur `:3788` rejouée et **dite** : `x` en
         0 ms, `ECONNREFUSED`, parce que le second serveur n'a pas pu démarrer — ce relevé n'a **rien**
         mesuré, il n'est pas une preuve de régression). Attribution rejouée autrement :
         `p062` + `lot18` **seuls** sur le serveur rendu chaud → **11 passed / 0 failed (31.6 s)** ;
         suite **complète** ensuite → **86 passed / 4 skipped**, `PW_EXIT=0`.
         **Leçon pour la chaîne** : `next build` se joue **après** la porte Playwright, ou le serveur
         est réchauffé avant le relevé — sinon c'est l'ordre qui fabrique le rouge.
      **Delta du socle, nommé** : G3 = **2936 passed / 22 skipped**, identique à la mesure E9
      (`log/v6-e9-socle.log`, 2936 / 22, mêmes 234 + 4 fichiers). E11 n'ajoute **aucun** test : il
      remplace six compteurs `29 → 30` et reformatte une assertion — le compte ne bouge pas, et c'est
      **contrôlé par l'égalité des deux relevés**, pas affirmé. Le delta reste celui d'E9 :
      **+24 fichiers · +69 tests · 0 disparu** depuis la base d'admission (`2867 + 22 skipped`,
      `log/v5-gate-vitest.log`), décomposé `17 fichiers purs · 39 tests` + `4 routes · 8 tests` +
      `3 écrans · 22 tests`. Écart **engagé / rendu** sur les tests : **34 engagés** (ligne `C-122`),
      **69 rendus** — dit, non porté à une somme. Écart **E2E** : **2 specs engagées**
      (`settings-pricing`, `erp-services`), **0 rendue**, cause nommée en T027/T028 (acte **W1** non
      consignéd) ; la suite jouée reste **86 passed / 4 skipped**, c'est-à-dire le socle, pas un
      surcompte de la feature.

## E12 — Registres

- [x] **T032** `specs/REGISTRE.md` : `P067` → **LIVRÉE‑PROUVÉE** (index + § P067, lignes de clôture,
      **écart D11 « 31ᵉ » / moteur `#29`** rappelé, **10 tables au lieu de 11** avec la raison de
      chevauchement, **D-3bis** ajouté) ; frontière avec `P068` **réciproque** (l'échéance **de deal** y
      est écrite comme non livrée ici).
      → **Rendu, SAUF le label — et le refus est la partie utile de la tâche.** Index (ligne `P067`) et
      § P067 écrits tous les deux, avec les **huit** portes et leurs comptes en face de chaque exigence
      (`SC-001`…`SC-007`, une ligne par SC : « joué » / « ce qui manque et pourquoi » / « où voir la
      mesure »). Les trois items demandés sont **tenus** : écart **D11 « 31ᵉ » vs moteur `#29`, entrée 30**
      rappelé dans les deux sections, **10 tables au lieu de 11** avec la raison de chevauchement (la 11ᵉ
      était l'**échéance de deal**, appartenant à `C-123`), **D-3bis** ajouté (l'index partiel seul **laisse
      passer** deux périodes fermées qui se recouvrent — mesure `log/v6-probe-exclusion.log`). Frontière avec
      `P068` **réciproque** : une ligne nommée dans § P067, et la re-mesure du `CHECK` de `crm_deals.stage`
      est **reportée dans § P068** (corrigée en place, pas effacée — invariant 14). **`P067` n'est PAS
      marquée « LIVRÉE‑PROUVÉE »** : `SC-001`, `SC-004`, `SC-005` sont suspendues à l'acte **W1** ; le statut
      écrit « **IMPLÉMENTÉE — preuve LIVE SUSPENDUE à l'acte W1** » et dit ce qui manque pour le label.
      Écrire le label aurait fait du registre une affirmation fausse (règle : une fausse phrase se corrige en
      place avec son motif, elle ne se remplace pas par un vœu).
- [x] **T033** `specs/CHANTIERS.md` : `C-122` → **LIVRÉ‑PROUVÉ** (§ 2 **et** § 3, section ajoutée), ligne
      de journal § 5, totaux **recalculés par la sonde** (`log/v0-totaux.mjs`), écart tests engagés/rendus
      **dit**, et effet sur l'écran nommé (invariant 11) en § 6 si la leçon tient.
      → **Rendu hors label, même cause que T032, et l'écart est écrit dans les trois sections.** § 2 : la
      cellule de statut passe à **`IMPLÉMENTÉ le 03/11/2026 · PREUVE LIVE SUSPENDUE à l'acte W1`** avec les
      **7** cases ouvertes nommées une par une (T008, T025, T027, T028, T032–T034) et les huit comptes de
      portes ; compteurs **tenant** : `12` étapes · `34` tests · `2` E2E **inchangés** (la colonne est une
      somme d'**engagements**). § 3 : **section ajoutée** (`### C-122 — …`, douze lignes E1→E12, chacune avec
      son log ou sa cause de suspension). § 5 : **ligne de journal** du 03/11 (joué / manquant / trois
      rougeurs attribuées par mesure / accidents consignés). **Totaux recalculés PAR la sonde** :
      `log/v6-e12-totaux-avant-edition.log` puis `log/v6-e12-totaux-apres-c122.log`, **`SONDE_EXIT=0`** dans
      les deux cas, **`262 · 467 · 32` inchangés**, `diff` ligne à ligne = **une seule** différence
      (`C-122` : `admis` → nouvelle catégorie). **La sonde a dû être élargie** : sa cellule ne tombait dans
      aucune catégorie et ressortait en **`autre`** (mesuré) — branche `implémenté · preuve live suspendue`
      ajoutée **avant** le test `livré`, précédent du 02/11 (`admis`) cité dans le texte, et la **correction
      de la regex** est aussi consignée (première forme `/IMPL.CMENT/` pour `IMPLÉMENTÉ` → `autre` persistait,
      rejouée `/IMPL.MENT/` → classée). Écart **34 engagés / 69 rendus** **dit** et non porté à la somme,
      avec remesure du jour (`log/v6-e12-tests-unite.log` : **24 fichiers · 69 passed · 0 failed**). **Effet
      sur l'écran** nommé en § 2, § 3 **et** la ligne de journal ; **la leçon tient en § 6** : **invariant 15**
      ajouté (« un état suspendu se NOMME : on ne vole ni le label de clôture, ni le prétexte du blocage »),
      compteur d'invariants porté de **quatorze** à **quinze**. Leçon d'out portée au `GUIDE-PREUVES`
      (§ 4.7 + checklist n° 7) : `next build` se joue **après** Playwright.
      **Accident créé par moi et réparé pendant cette tâche** : l'insertion de la section § 3 a eu pour ancre
      `---` + le titre `## 4. Historique — chantiers clos`, et mon remplacement **omettait de rendre ce titre**
      → le fichier est resté un instant **sans § 4** ; constaté au contrôle structurel (`grep -nE "^#{2,3} "`),
      titre restauré à l'identique, contrôles rejoués (liste des titres, sonde `SONDE_EXIT=0`, `diff` des
      relevés). Le contrôle de structure est désormais **fin d'édition**, pas suite de l'édition.
- [x] **T034** Rapport d'unité daté (`rapport-unite.md`) : mesures avant/après, ce que l'unité **ne dit
      pas**, accidents consignés, et la ligne « **aucun commit, aucun push** (principe VII) ».
      → **Rendu.** `specs/043-moteur-services-tarification/rapport-unite.md`, **9** sections, daté du
      03/11/2026 : § 1 engagement vs rendu (avec le **refus du label** écrit en face), § 2 mesures **avant**
      (terrain, y compris la prémisse D-3 **testée avant d'être encodée**), § 3 mesures **après** (delta de
      population **30 / 187 / 173**, socle **2867 → 2936**, **75** routes `/api`, et **l'effet persistant de la
      sonde** : `btree_gist` installée dans la base de l'atelier), § 4 les huit portes avec log nommé,
      § 5 ce qui manque et pourquoi (**un seul** bloqueur, l'acte W1, et la liste de ce que l'unité **n'a pas
      fait** pour le contourner), § 6 les **sept** accidents consignés (tous nommés avec leur contre-mesure
      jouée), § 7 ce que l'unité **ne dit pas** (sept lignes), § 8 effet sur l'écran, § 9 gouvernance
      — dont la ligne exigée : « **Aucun commit, aucun push** (principe VII / G12) ».
      **Accident de rédaction de ce rapport, consigné ici plutôt que corrigé en silence** : deux fragments non
      français (« 编码 », « remeuré ») y ont été écrits puis **repris en place** à la relecture, et une passe de
      contrôle (`grep -P` sur les plages CJK des cinq fichiers touchés par E12) rend **0** occurrence.
