# Implementation Plan — 043 · Moteur de services, coûts et tarification (C-122 / P067 / moteur `#29`)

**Spec** : [spec.md](./spec.md) · **Registres** : `specs/REGISTRE.md` § P067, `specs/CHANTIERS.md` C-122
· **Planifié le** : 03/11/2026 · **Ordre d'exécution** : TDD strict — la garde est écrite, **jouée rouge**,
puis la correction est écrite.

## 1. Ce que le plan tient pour acquis (mesuré, pas supposé)

| Fait | Valeur mesurée | Source |
|---|---|---|
| HEAD de l'unité | `2476471` | `log/v6-probe-tarification.log` L1 |
| `drizzle/` | **27** `.sql` (26 suivis), préfixes jusqu'à `0030` → la nouvelle migration est **`0031`** | idem |
| DDL | **47** `CREATE TABLE`, **71** `ALTER TABLE`, **102** `CREATE INDEX`, **86** `CHECK` nommés | idem + `log/v6-probe-tarification-2.log` |
| Argent en base | **10** colonnes `*_cents` **toutes `integer`** ; **57** occurrences `*_bps` ; TVA `tax_bps IN (0, 550, 1000, 2000)` | `log/v6-probe-tarification-2.log` |
| Règle d'arrondi | **déjà contrainte** : `line_total_cents = FLOOR((quantity_hundredths::bigint * unit_price_cents + 50) / 100)::integer` (`erp_document_lines_rounding_chk`, recopiée dans `schema.ts` L1279–1282) | `src/lib/db/schema.ts:1280` |
| Versionnement temporel | `valid_from` **0**, `valid_to` **0**, `EXCLUDE USING gist` **0**, `btree_gist` **0** fichier, `GENERATED ALWAYS` **0** | `log/v6-probe-tarification.log` |
| `btree_gist` sur le Neon de l'atelier | extension **proposée** (`pg_available_extensions`), **non installée** (`pg_extension` = `plpgsql`, `vector`), rôle `neondb_owner` **non superuser** — mesuré le 31/10 au § P067 | `specs/REGISTRE.md` § P067 |
| Absence du domaine | `rate_card` **0**, `carte de taux` **0**, `TJM`/`tjm` **0**, `service_catalog` **0**, `marge` **1** mot de commentaire, `tarif` **2** ; `src/lib/pricing` **n'existe pas**, `src/lib/services` **n'existe pas** | idem |
| Portées disponibles | **25** entrées `SCOPE` ; `settings:read/write` **existent**, `erp:read/write` **existent** → **aucune portée nouvelle** (D-4) | idem |
| Conteneur ERP | `Erp.tsx` **84** lignes, `MODULES` = **3** onglets (`facturation`, `reception`, `pdp`), `role="tablist"`, `data-testid="erp-module-…"` | idem |
| Conteneur Réglages | `Settings.tsx` **993** lignes, panneaux = fonctions (`CompanyIdentityPanel`, `LocalBrainPanel`) montées dans `<Section title="…">` ; « Entreprise » et « Connecteurs » y vivent | `src/components/apps/Settings.tsx:960-975` |
| Patron de route gouvernée | `runGuarded` + `baseContext` + `resolveAuth(sessionBearer(req), defaultStore())` + `requireScope`, succès au premier niveau, refus dans l'enveloppe | `src/app/api/settings/route.ts` |
| Patron de garde croisée base↔code | liste fermée en **code** (`DELIVERABLE_STATES`) **et** en **base** (`prd_deliverables_state_chk`), comparée par test, relue en preuve live | `src/lib/production/states.ts:26` |
| Patron de module pur à résolveur injecté | `assessWriteKey(key, isEncrypted)` — aucune I/O dans la règle | `src/lib/settings/write-keys.ts` |
| Chaîne d'application migrations | `scripts/apply-all.mjs` + journal dérivé (`scripts/build-journal.mjs`), acquis `specs/048` ; `drizzle-kit generate` **resté inutilisable** (4 snapshots pour 27 fichiers) | `specs/048` D-2 |
| Socle de tests | **210** fichiers / **2867** tests passing ; intégrations **4** fichiers / **22** tests ; `verify-*` **27** ; E2E **19** specs / **90** tests collectés, **86 passed / 4 skipped** | `log/v5-gate-*.log` |
| Catalogue | **29** entrées, `legacyNumber` max **28** → le moteur demandé est **`#29`, entrée 30** | `specs/041` § 4 |

## 2. Architecture de l'unité

Quatre couches qui se tiennent : un **modèle additif**, un **moteur pur**, des **routes gouvernées**,
deux **écrans qui lisent** — et une **preuve live** qui traverse les quatre.

### 2.1 Modèle additif — `drizzle/0031_pricing_engine.sql` (FR-001, FR-010)

**Dix** tables (et non onze : voir § 5 « écarts dits »), **une** colonne additive nullable, patron copié
de `0019_production_governed.sql` (additif, idempotent `IF NOT EXISTS`, isolé par tenant) :

| # | table | rôle | bornes écrites en base |
|---|---|---|---|
| 1 | `erp_pricing_settings` | **une** ligne par tenant : devise par défaut, modalité par défaut, version du moteur | `UNIQUE (tenant_id)`, FK `ref_currencies`/`erp_payment_terms` composites |
| 2 | `erp_service_families` | familles de prestations, marge cible | `family_code` `CHECK IN (…)` **liste fermée** ; `target_margin_bps BETWEEN 0 AND 9999` (refus de 10 000, cf. FR-004) |
| 3 | `erp_services` | prestations au cas par cas (D14) | `code` unique par tenant, FK famille, `unit_code` FK `ref_unit_codes`, `active boolean`, `recurrence_years integer NULL` (maintenance) |
| 4 | `erp_rate_cards` | **cartes de taux versionnées par date de départ** — TJM (`kind='bill'`) **et** coût interne (`kind='cost'`) dans la même table | `amount_cents >= 0`, `role_code` `CHECK IN (…)` ; **`valid_from date NOT NULL`**, `valid_to date NULL` (= en cours) ; `UNIQUE (tenant_id, kind, family_code, role_code, valid_from)` |
| 5 | `erp_payment_terms` | modalités de paiement (D14, Réglages) | `term_code` borné |
| 6 | `erp_payment_term_lines` | **gabarit** d'échéances d'une modalité | `share_bps > 0`, `position >= 1`, `trigger_code IN ('on_acceptance','on_delivery','date')`, `CHECK (share_bps IS NULL) <> (amount_cents IS NULL)` (pourcentage **OU** montant, exclusifs) |
| 7 | `erp_price_versions` | versions de prix d'un chiffrage, reliées au deal **ou** au document | `number >= 1`, `total_cents >= 0`, `status IN ('draft','issued')`, FK composites `(tenant_id, …)` |
| 8 | `erp_price_version_lines` | lignes chiffrées avec **copie gelée** du taux | **même** `CHECK` d'arrondi que `erp_document_lines` (D-1) ; `rate_cents` + `rate_card_id` + `card_valid_from` portés **dans la ligne** |
| 9 | `erp_pricing_traces` | trace re-calculable : entrées sérialisées, cartes utilisées, version du moteur, empreinte | `inputs_json jsonb NOT NULL`, `engine_version varchar NOT NULL`, empreinte `sha256` (64 minuscules) |
| 10 | `erp_fx_rates` | **changes apportés** (D-6) | `rate_millionths > 0`, `source NOT NULL`, `valid_from` ; aucune route de récupération |
| + | `erp_document_lines.service_id` | **trace** prestation ↔ ligne émise (FR-007) | `uuid NULL`, FK composite `(tenant_id, id)` ; **jamais** lue pour retrouver un prix (D-5) |

Isolation : `tenant_id uuid NOT NULL REFERENCES kernel_tenants(id) ON DELETE CASCADE`, `UNIQUE
(tenant_id, id)`, FK composites, CHECK nommés — et **pas** de RLS inventé (**0** politique dans `drizzle/`,
mesuré). La sonde live FR-008 **lit** le cloisonnement depuis un tenant voisin ; c'est la preuve, pas la
déclaration.

**Non-chevauchement des cartes (FR-002), forme **rendue** par la mesure — D-3, close le 03/11 avant
l'écriture du DDL.** La sonde `log/v6-probe-exclusion.mjs` → `log/v6-probe-exclusion.log`
(`PROBE_EXIT=0`) a joué les deux formes sur la base de l'atelier, en session `Pool`, tables `TEMP` :

| jouée | rendu |
|---|---|
| `CREATE EXTENSION btree_gist` par `neondb_owner` (`superuser = false`) | **OK** — extension **de confiance** : la prémisse d'admission (« non superuser donc probablement impossible ») était **fausse**, corrigée en place au § P067 |
| `EXCLUDE USING gist (tenant_id WITH =, period WITH &&)` | contrainte **créée** ; second `daterange` chevauchant sur la **même clef** refusé en **`23P01`** |
| parade D-3 : `UNIQUE (tenant, kind, family, role, valid_from)` + index partiel `WHERE valid_to IS NULL` | doublon « carte en cours » refusé en **`23505`**, **autre tenant accepté**, et le **geste D14** (clôturer au 31/08 **puis** insérer au 01/09) **accepté** |
| deux périodes **toutes deux fermées** qui se recouvrent | **ACCEPTÉES** par la parade → **`findCardOverlap` (module pur) reste obligatoire**, y compris avec la contrainte |

**Forme retenue, lue dans ce log** : `0031` déclare `CREATE EXTENSION IF NOT EXISTS btree_gist` (la
dépendance est **dite dans le DDL**, pas héritée de la sonde qui l'a installée) + la **contrainte
d'exclusion scopée par tenant**, **et** le contrôle pur en **défense avancée** — parce que la contrainte
rend `23P01` et un message de chaîne, là où l'écran doit nommer colonne, clef et date (principe IV).

**Effet persistant consigné** : la sonde annoncée lecture seule a **installé `btree_gist 1.8`** dans la base
de l'atelier. Résidu de table vérifié **0** sur session neuve (`log/v6-probe-exclusion-controle.log`).

Précédent tenu : `isLegalRate()` (`specs/027`) — « un `CHECK` ne voit pas les autres lignes ».

**D-3bis, précision de « une carte ne se modifie pas »** (écrite avant le code, pas après coup) : une carte
est **immuable sur son taux, sa monnaie, son unité et sa date de départ**. La **seule** écriture admise est
la **clôture** de sa période (`valid_to` de `NULL` à une date). `updateCardMutation` (module pur) refuse
tout autre changement et la route n'expose que **insérer** et **clôturer**. C'est ainsi que « elle se
remplace à compter d'une date » devient une opération exécutable et non une intention.

### 2.2 Moteur pur — `src/lib/pricing/` (FR-003, FR-004)

**Aucun** `fs`, **aucun** `process`, **aucun** `fetch`, **aucun** LLM dans ces fichiers ; les données leur
arrivent en arguments (patron `write-keys.ts`). Fichiers et leurs treize familles :

| module | familles de FR-004 jouées dedans |
|---|---|
| `refs.ts` | **listes fermées** (familles, rôles, unités, kinds de carte, déclencheurs, statuts de version) — la moitié **code** de la garde croisée D-7 |
| `money.ts` | **arrondis** : `lineTotalCents(qHundredths, unitCents)` = **la** règle `FLOOR((q·p+50)/100)`, la seule du dépôt (D-1) |
| `rate-card.ts` | résolution à une date, `findCardOverlap`, `assertCardMutation`, **remplacement à date** (D-3bis) |
| `margin.ts` | **marge** : cible → prix, prix → marge, **refus** si la marge demandée est `10 000 bps` et refus si elle le devient par le calcul |
| `flat.ts` | **forfait** (prestation à prix fixé par carte) |
| `regie.ts` | **régie** : jours × TJM par rôle |
| `internal-cost.ts` | **coût interne réalisé** : `prd_time_entries.minutes_int` × taux de coût (l'argent naît d'un taux, pas d'une saisie) |
| `rework.ts` | **reprise / refonte** : pourcentage de l'existant |
| `recurring.ts` | **maintenance annuelle récurrente** (périodicité, prorata) |
| `training.ts` | **formation** : stagiaire × jour × session + déplacement |
| `vat.ts` | **TVA par pack pays** — lit `ref_tax_rates`/`ref_country_packs` **déjà en base** (specs/027), n'en redessine aucune |
| `fx.ts` | **multi-devises** : taux **apporté**, **refus nommé** si absent, jamais `1` (D-6) |
| `schedule.ts` | **échéancier** : somme des `share_bps` = **exactement 10 000**, exclusivité pourcentage/montant |
| `lateness.ts` | **intérêts et pénalités de retard** — bornes déjà en base, réutilisées |
| `versions.ts` | **versions de prix** : numéro, gel, `issued` non réécrivable |
| `engine.ts` | assemblage : `PRICE_ENGINE_VERSION`, `computePriceVersion(inputs) → { lines, totals, trace }` — **déterministe**, même entrée même sortie |

Garde croisée D-7 : un test **relit le SQL de `0031`** et compare chaque liste fermée de `refs.ts` au
`CHECK` correspondant ; divergence = test rouge dans les deux sens (code plus large que base = porte
dérobée ; base plus large que code = migration menteuse).

### 2.3 Routes gouvernées (FR-006) — quatre voies, **aucune portée nouvelle**

| voie | méthodes | portée | écrans qui l'appellent |
|---|---|---|---|
| `/api/settings/pricing` | GET, POST | `settings:read` / `settings:write` | Réglages › Paramétrage tarifaire (réglages tenant + familles/marges) |
| `/api/settings/pricing/rate-cards` | GET, POST (insérer), PATCH (**clôturer uniquement**) | idem | idem |
| `/api/erp/services` | GET, POST | `erp:read` / `erp:write` | ERP › Services |
| `/api/erp/services/estimate` | POST (calcule et écrit une **version** + sa trace) | `erp:write` | ERP › Services (chiffrage d'une prestation) |

Chacune : `baseContext` → `runGuarded` → `assertTrustedOrigin` sur l'écriture → `resolveAuth(sessionBearer(req))`
→ `requireScope` → **parse en `mustParse`** (refus 400 à champs nommés) → **garde pure avant tout SQL**
→ effet → réponse au premier niveau. `isDatabaseConfigured()` est vérifié **après** la garde (acquis
`specs/046` : la garde est antérieure). Chaque route a son `route.test.ts` dans le patron mesuré de
`src/app/api/settings/route.test.ts` (mock de `resolveAuth` seulement ; `requireScope` et les gardes **restent réels**).

### 2.4 Deux écrans (FR-005) — D14, et pas un calcul client de plus

- **`src/components/apps/pricing/PricingSettingsPanel.tsx`** (nouveau) monté dans `Settings.tsx` sous
  `<Section title="Paramétrage tarifaire">`, **après** « Entreprise » (patron `CompanyIdentityPanel`,
  T033) : lecture/pose de la devise et des modalités par défaut, marge cible par famille, liste des cartes
  **avec leur `valid_from`**, bouton « remplacer à compter du … » et bouton « clôturer ». `data-testid` :
  `pricing-panel`, `pricing-currency`, `pricing-family-margin`, `pricing-card-row`, `pricing-card-replace`,
  `pricing-card-close`, `pricing-refusals`.
- **`src/components/apps/ServicesSection.tsx`** (nouveau) ajouté à `MODULES` de `Erp.tsx` (4ᵉ onglet,
  `data-testid="erp-module-services"`) : liste des prestations, création au cas par cas, et **chiffrage**
  d'une prestation dont le prix est **relu du serveur** ; testid `services-list`, `services-new`,
  `services-estimate-total`, `services-refusals`.

Le client **affiche** des centimes et des bps reçus ; il **ne recompose** ni un total, ni une TVA, ni une
marge, ni un échéancier (FR-005). La déviation de cette règle par un écran existant est vérifiée par une
sonde de **grep** consignée (aucune `*Cents` multipliée dans les deux composants).

### 2.5 Preuve live et E2E

- **`scripts/verify-pricing-live.ts`** (FR-008, SC-004) — dans le tenant de la preuve, en **cinq**
  mouvements : (1) création famille/prestation/carte ; (2) **remplacement à date** puis relecture : les
  deux cartes existent, chacune résout à sa date ; (3) **refus nommés** joués : deux cartes chevauchées,
  somme d'échéances ≠ 10 000, marge 10 000, change absent, tentative de modification d'une carte émise ;
  (4) **cloisonnement lu depuis un tenant voisin** : le voisin ne voit **rien** et ne peut toucher **rien** ;
  (5) **résidu compté à 0** et **aucune valeur d'environnement affichée**. Sortie : 100 % d'assertions
  **jouées** (la forme « pas dit, non jouable » est proscrite).
- **`e2e/settings-pricing.spec.ts`** et **`e2e/erp-services.spec.ts`** (FR-011) — une spec par écran, contre
  serveur et base réels ; SC-005 y est joué : une prestation créée reparaît, un prix est relu du serveur,
  une carte est **remplacée** et non modifiée. Le socle Playwright (**86 passed / 4 skipped**) est **rejoué**
  en entier.

### 2.6 Catalogue (FR-009)

Entrée **`#29` `services-pricing`**, famille `F-INTEGRATION`, `evidence` en `exact` (chemins résolus par la
garde P052 : modules, migration, `verify-pricing-live.ts`, specs E2E), `implementationStatus` et
`validationStatus` **dictés par la mesure de la porte live** — pas par l'espoir. Limitations : elles
nomment **ce qui reste hors service** (aucun pipeline, aucune relance, aucun encaissement — `specs/044`) et
**aucune** ne parle de l'état du dépôt sans objet nommé, sous peine du garde `limitation-freshness.ts` de
`specs/041`. Les compteurs de population (**29 → 30**) passent **par la mesure** : ils sont tenus par test
(`catalogue.test.ts`, `runtime/catalogue/route.test.ts`).

## 3. Ordre TDD de l'unité

1. **`refs.ts` + son test** → rouge (le test compare à un `CHECK` qui n'existe pas encore) ;
2. **`0031`** écrit → le test de garde croisée passe **parce que le SQL existe**, pas parce qu'on l'a décrété ;
3. **`money.ts` / `rate-card.ts`** : tests d'arrondi, de chevauchement et d'immunité écrits **avant**,
   rouge jouée et archivée, puis implémentation verte ;
4. les **treize familles**, même cycle ;
5. routes : `route.test.ts` d'abord (401/403/422 avant SQL), puis handler ;
6. écrans : test de rendu d'abord sur le contrat (le panneau refuse ce qu'il ne sait pas calculer), puis composant ;
7. `verify-pricing-live.ts` : ses **refus** sont assertés avant d'espérer le chemin heureux ;
8. E2E contre serveur servi ; 9. porte live ; 10. catalogue ; 11. portes agrégées ; 12. registres.

## 4. Étapes engagées, et chiffres tenus

| Étape | Ce qu'elle livre | Preuve | Tests engagés |
|---|---|---|---|
| E1 | mesures + **sonde d'exclusion** sur le Neon réel (D-3 tranché **par la mesure**), résidu 0 | `log/v6-probe-exclusion.mjs` → `.log` | 0 (sonde) |
| E2 | `refs.ts` + garde croisée **rouge jouée** | `log/v6-refs-rouge.log`, `log/v6-refs-vert.log` | **4** |
| E3 | `drizzle/0031_pricing_engine.sql` + `schema.ts` additif + journal reconstruit | `build-journal.mjs --check` | 0 |
| E4 | **l'acte** : application de `0031` à la base de l'atelier + relecture `information_schema` (SC-001) | `log/v6-apply-0031.log` | 0 |
| E5 | `money.ts`, `rate-card.ts`, `margin.ts` (arrondi unique, chevauchement, immunité, marge) — rouge **avant** verte | `log/v6-money-*.log` | **8** |
| E6 | familles **forfait · régie · coût interne · reprise/refonte · maintenance** | idem | **5** |
| E7 | familles **formation · TVA · change · échéancier · pénalités · versions** | idem | **6** |
| E8 | `engine.ts` (assemblage + trace re-calculable + version du moteur) | idem | **1** |
| E9 | quatre routes gouvernées + leurs `route.test.ts` | `log/v6-gate-vitest.log` | **8** (401/403/422/refus, par voie) |
| E10 | deux écrans (Réglages › Paramétrage tarifaire, ERP › Services) | rendu testé + greps « pas de calcul client » | **2** |
| E11 | `verify-pricing-live.ts` **100 % joué** + **2 E2E** + socle rejoué | `log/v6-verify-pricing.log`, `log/v6-gate-e2e.log` | **2** specs |
| E12 | entrée catalogue `#29`, huit portes agrégées, registres `P067`/`C-122` **par la sonde** | `log/v6-gate-*.log`, `log/v6-totaux.log` | — |

**Engagement chiffré : 12 étapes · 34 tests unitaires nouveaux minimum · 2 specs E2E · 1 preuve live.**
(Le cadrage ratifié de `specs/CHANTIERS.md` § 2 portait « 12 étapes · 24 unit » : le dépassement vient de
la liste des treize familles, chacune tenue par **au moins un** test — SC-002. **Écart dit, pas porté en
silence** ; les compteurs `n/c` du tableau maître sont remplacés par les chiffres **tenus** à la clôture.)

## 5. Écarts dits (avant l'écriture, pas après)

- **10 tables, pas 11.** Le cadrage nommait « échéances » parmi les tables additives. L'**échéancier d'un
  deal** (`crm_*`/rattachement à une acceptation, rapprochement avec `erp_payments`) est la livraison de
  `specs/044` (P068) : l'écrire ici serait un **chevauchement de registres**. Ce que **043** tient : les
  **gabarits** (`erp_payment_terms`, `erp_payment_term_lines`, exigés par D14 pour « modalités de paiement
  par défaut ») et le **module pur** `schedule.ts` (somme = 10 000 bps). Ce que **044** tiendra : les
  **lignes d'échéance attachées à un deal** et le rapprochement. La frontière est écrite ici, reprise au
  § P068 à la clôture.
- **`#29` en numéro, entrée 30 en inventaire** (D-2) : l'écart avec la « 31ᵉ » de D11 est consigné au § P067
  depuis le 31/10, tenu ici.
- **Aucune E2E « de plus » que deux** (FR-011) : deux écrans, deux specs. Le socle est **rejoué**, pas
  enflé.

## 6. Portes (FR-012), formes de commandes validées

`tsc` · `eslint` · socle `vitest` **sans** `--env-file` · intégrations **avec** · `race-atomicity` ·
`audit-catalogue-evidence` (`total : 0`) · `next build` (**71** routes `/api` → attendu **75**) ·
Playwright complète. **Aucune garde affaiblie pour changer un compte** ; une rougeur se **rejoue**, ne se
décrète pas. Le serveur de démo est **sondé** (`POST /api/session` → 200) **avant** tout rejeu E2E (piège
`reuseExistingServer` documenté au `docs/GUIDE-PREUVES-KELYOS.md`).

## 7. Ce que ce plan ne fait PAS (scope guard)

Aucune **migration destructive**, aucune colonne retirée, aucun `drizzle-kit generate`, aucun snapshot
fabriqué. **Aucune portée `pricing:*`** (D-4). **Aucun LLM, aucun réseau, aucun disque** dans le chemin de
calcul (FR-003). **Aucun connecteur de change** (D-6). **Aucun pipeline, aucune relance, aucun encaissement,
aucune échéance de deal** (`specs/044`). **Aucun hub « Production web »** (`specs/042`). Aucune certification
comptable ou fiscale. **Aucun commit, aucun push** (principe VII / G12). **Aucune valeur de `.env.local`
lue ni affichée** — uniquement des longueurs, des noms et des compteurs.

## 8. Point d'engagement (écrit **avant** l'acte)

**L'acte (E4)** : appliquer `drizzle/0031_pricing_engine.sql` à la **base Neon de l'atelier** — **10**
`CREATE TABLE`, **1** `ALTER TABLE … ADD COLUMN` nullable, **0** `DROP`, **0** `UPDATE` de ligne existante.
Tout le reste s'écrit et se joue sans toucher la live, sauf :

- **les écritures de preuve** : les lignes que `verify-pricing-live.ts` crée dans le tenant de preuve,
  **comptées et supprimées** à la fin (résidu 0, FR-008) ;
- **les écritures d'écran** : une prestation, une carte et une version de prix nées d'un passage E2E,
  **nommées** dans le log de la passe, jamais laissées sans compte.

**Gardes jouées rouges avant** : la garde croisée (E2), `findCardOverlap` et `assertCardMutation` (E5), les
refus de routes avant handler (E9). Chacune a son **log de rougeur** archivé — sinon ce n'est pas une
preuve, c'est une intention.

**Confirmation** : la passe E4 sur la live est jouée **après** un accord explicite du propriétaire consigné
ici avec sa date (précédent : `apply-0030.mjs`, 03/11/2026). Tant que cet accord n'est pas consigné,
l'unité avance sur `--dry-run`, les gardes, les modules purs et les écrans — elle **n'écrit pas** en base.

**Sortie de secours** : la migration étant purement additive et idempotente (`IF NOT EXISTS`), une reprise
est un `SKIP` compté. Un doute sur un effet non prévu se **dit** au registre et dans le rapport ; il ne
s'enfouit pas sous un `DROP` de circonstance.
