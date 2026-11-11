# Feature 043 — Moteur de services, coûts et tarification (C-122 / P067 / moteur `#29`)

**Admission** : 31/10/2026 (`specs/REGISTRE.md` § P067, `specs/CHANTIERS.md` C-122, décisions **D11** et
**D14** du propriétaire). **Ouverture de l'unité** : 03/11/2026, **première de la Vague 2** dans l'ordre
prescrit par `docs/CHAINE-PRODUCTION-CLIENT.md` § 7 : `039 → 043 → 044 → 030 → 032 → 042` — « l'argent
d'abord, le hub ensuite ».
**Terrain mesuré** : `log/v6-probe-tarification.mjs` → `log/v6-probe-tarification.log` (`PROBE_EXIT=0`) et
`log/v6-probe-tarification-2.mjs` → `log/v6-probe-tarification-2.log` (`PROBE2_EXIT=0`). Lecture seule.

## 1. Problème, en mesures

| # | Ce que le dépôt dit / ce que demande D11 | Ce que la mesure rend | Verdict |
|---|---|---|---|
| 1 | D11 : « l'ERP en l'état **n'est pas opérationnel** : aucune gestion des services […] pas de prix des services, pas de TJM, pas de coût de production pour calculer le prix d'un projet par homme et par jour » | `drizzle/` : **27** fichiers `.sql`, **26** suivis par git, **47** `CREATE TABLE` relevés — **aucune** table de prestation, tarif, TJM, coût ou marge. Dans `src/` (545 fichiers) : `rate_card` **0**, `carte de taux` **0**, `TJM` **0**, `tjm` **0**, `marge` **1** (un mot de commentaire), `tarif` **2**. `src/lib/pricing` **n'existe pas**, `src/lib/services` **n'existe pas** | **D11 est vraie, et chiffrée.** La matière du calcul (minutes, quantités, centimes) existe ; **le taux qui la convertit en argent n'existe pas** |
| 2 | « un prix par homme et par jour » | `prd_time_entries.minutes_int` : `> 0`, borné à une journée (`0019`, 173 lignes) · `erp_document_lines.quantity_hundredths > 0` et `unit_price_cents integer NOT NULL` | La **quantité** est déjà en **unité mineure entière** ; il manque la **carte de taux** et la **règle d'arrondi**, pas le contenant |
| 3 | L'argent et les pourcentages ont-ils une convention ? | **Oui, mesurée** : **10** colonnes `*_cents` de type **`integer`** (jamais `bigint`, sauf deux CHECK de bornage), **57** occurrences de colonnes `*_bps`, TVA écrite `tax_bps IN (0, 550, 1000, 2000)`, arrondi écrit **dans la base** : `line_total_cents = FLOOR((quantity_hundredths * unit_price_cents + 50) / 100)` | Cette unité **reprend** la convention, elle n'en **invent** pas une deuxième (D-1) |
| 4 | Le catalogue est-il prêt à recevoir le moteur demandé ? | **29** entrées, `legacyNumber` maximum **28**. Le moteur demandé est donc l'**entrée 30, `#29`** — pas la « 31ᵉ » que D11 nommait. Écart **consigné à l'admission**, déjà écrit au § P067 | Le moteur est **nominatif** ici, pas comptable : l'entrée s'appuie sur des modules **nouveaux** et sur `#15`/`#16` déjà prouvés |
| 5 | « une carte de taux ne se modifie pas, elle se remplace à compter d'une date » (D14) | `valid_from` **0** occurrence, `valid_to` **0** occurrence dans `drizzle/` · `EXCLUDE USING gist` **0** · `btree_gist` **0** fichier (et, mesuré le 31/10 : extension **proposée** par `pg_available_extensions`, **non installée**, rôle `neondb_owner` **non superuser**) | Le **versionnement temporel** n'existe pas dans ce dépôt. Et l'exclusion par `gist` **ne peut pas** être supposée jouable : **parade écrite d'avance** (D-3) |
| 5 bis | **Re-mesure du 03/11** (la ligne 5 portait une prémisse fausse) | `log/v6-probe-exclusion.log` (`PROBE_EXIT=0`) : serveur **18.6**, rôle `neondb_owner`, `superuser = **false**` — et `CREATE EXTENSION btree_gist` → **OK** (extension de confiance) ; `EXCLUDE USING gist (tenant_id WITH =, period WITH &&)` → **refus du chevauchement en `23P01`** ; la parade D-3 (index partiel `WHERE valid_to IS NULL`) refuse aussi le doublon ouvert (`23505`) mais **accepte** deux périodes fermées qui se recouvrent | L'exclusion scopée **est exécutable ici** : elle est **retenue**, et le contrôle pur reste **en plus**, pas à la place. Ce qui reste vrai de la ligne 5 : **aucun** versionnement temporel n'existe **dans le dépôt** à ce jour |
| 6 | Un document émis porte sa propre copie (invariant **6** de `CHANTIERS.md` § 6) | `erp_document_lines` **gèle déjà** description, quantité, prix unitaire, TVA et total **au centime**. Rien ne relie une ligne à la **prestation** dont elle vient | Le lien `service_id` est **une trace, pas un calcul** (D14) : colonne additive **nullable**, jamais une clef de résolution de prix |

## 2. Exigences fonctionnelles

- **FR-001** — Le dépôt reçoit un **modèle de données additif** pour la tarification : familles de
  prestations **bornées par `CHECK`**, prestations, **cartes de taux versionnées par date de départ**
  (TJM par rôle, taux de coût interne, marge cible par famille), modalités de paiement, lignes
  d'échéancier, taux de change **apportés**, versions de prix, et traces de calcul. **Aucun objet
  existant modifié ni supprimé** ; `*_cents` en `integer`, `*_bps` en entier, comme mesuré en § 1.3.
- **FR-002** — **Une carte de taux ne se modifie pas.** Elle se **remplace à compter d'une date** : deux
  cartes actives pour un même (tenant, rôle, famille) à une même date sont **refusées**. Le refus est
  **tenu** (contrainte et/ou contrôle dans un module **pur**, selon ce que la base rend réellement — D-3).
- **FR-003** — Un moteur **déterministe** calcule, et **rien d'autre que le moteur** ne calcule un montant :
  **aucun appel réseau, aucun disque, aucun LLM** dans le chemin de calcul. Sortie = prix en **centimes**
  **+ une trace** (prestation, carte utilisée avec sa `valid_from`, version du moteur, règle d'arrondi).
- **FR-004** — Les **treize** familles de calcul de P067 sont **nommées et jouées** : forfait · régie
  (jours × TJM par rôle) · coût interne réalisé (minutes × taux de coût) · marge (**cible → prix** et
  **prix → marge**, refus si la marge demandée est `10 000 bps`) · versions de prix · reprise/refonte
  (pourcentage de l'existant) · maintenance annuelle récurrente · formation (stagiaire × jour × session,
  déplacement) · TVA par **pack pays** · multi-devises (taux **apporté**, jamais inventé) · échéancier
  (somme des pourcentages = **exactement `10 000 bps`**) · intérêts et pénalités de retard (**déjà en base**,
  réutilisés, pas redessinés) · arrondis (**entier de centimes**, **une** règle écrite, la même que celle
  déjà contrainte en base).
- **FR-005** — **Deux écrans**, exigés par D14, et aucun calcul recomposé côté client :
  (1) **Réglages › « Paramétrage tarifaire »** : cartes de taux **versionnées par date de départ**, marge
  cible par famille, modalités de paiement par défaut, devise ; (2) **ERP › onglet « Services »** :
  création des prestations **au cas par cas**, **reprenezables dans un devis** comme prestation de base.
  L'écran **lit** le calcul du serveur (`Erp.tsx` = **84** lignes, conteneur à `role="tablist"` et
  `data-testid="erp-module-…"` : patron **mesuré**, réutilisé).
- **FR-006** — Une **route gouvernée** par écran, sur les portées **déjà existantes** : `settings:read` /
  `settings:write` pour le paramétrage, `erp:read` / `erp:write` pour les services (D-4 — **aucune** portée
  nouvelle sans besoin nommé). Enveloppe `runGuarded` + `resolveAuth(sessionBearer(req))` +
  `requireScope`, refus **dans l'enveloppe**, succès **au premier niveau** (acquis `specs/046`).
- **FR-007** — Le lien prestation ↔ ligne de devis est une **trace** : colonne additive **nullable**
  `service_id`, **jamais** utilisée pour retrouver un prix. Un document **émis** garde sa copie gelée
  (invariant **6**) : ni `service_id` ni une carte postérieure ne réécrivent un montant émis.
- **FR-008** — **Une preuve live rejouable** (`scripts/verify-pricing-live.ts`) : écriture et relecture **dans
  le tenant**, cloisonnement **lu depuis un tenant voisin**, refus nommés (chevauchement de cartes, somme
  d'échéances ≠ `10 000 bps`, marge `10 000 bps`, change absent), **résidu compté à 0**, **aucune valeur
  d'environnement affichée**.
- **FR-009** — Le catalogue reçoit l'entrée **`#29` `services-pricing`** avec des preuves **résolues par la
  garde P052** (`exact`), `implementationStatus` et `validationStatus` **dicités par la mesure**, et **une
  limitation écrite qui nomme ce qui reste hors service**. Le garde de fraîcheur de `specs/041`
  (`limitation-freshness.ts`) s'applique d'office : pas de phrase sur l'état du dépôt sans objet nommé.
- **FR-010** — Isolation **par tenant** de chaque table nouvelle (`tenant_id NOT NULL`, `UNIQUE
  (tenant_id, id)`, FK composites `(tenant_id, …)`), dans la **convention mesurée** de `0019` — et **pas**
  de `ROW LEVEL SECURITY` inventé : la mesure rend **0** politique RLS dans `drizzle/`, l'isolation est
  portée par la **première clef de toute lecture** (invariant **5**) et **prouvée en vif** (FR-008).
- **FR-011** — **Aucune E2E nouvelle n'est décrétée** : le socle Playwright (**90** tests collectés,
  **86 passed / 4 skipped**) est **rejoué**, et **deux** specs s'ajoutent parce que **deux écrans** sont
  livrés (FR-005) : `e2e/settings-pricing.spec.ts`, `e2e/erp-services.spec.ts`.
- **FR-012** — Portes agrégées **sans garde affaiblie** : `tsc` · `eslint` · socle `vitest` **sans**
  `--env-file` · intégrations **avec** · `race-atomicity` · `audit-catalogue-evidence` · `next build` ·
  Playwright complète.

## 3. Décisions

- **D-1** La convention monétaire est **celle qui est déjà contrainte en base** : centimes entiers,
  pourcentages en `bps`, arrondi `FLOOR((q × prix + 50) / 100)`. Une deuxième règle d'arrondi serait un
  second moteur invisible.
- **D-2** Le moteur est **`#29` en numéro, entrée 30 en inventaire** — l'écart avec la « 31ᵉ » de D11 est
  **consigné**, pas corrigé en silence (déjà écrit au § P067, tenu ici).
- **D-3** Le non-chevauchement des cartes est d'abord **une exigence**, ensuite **une forme**. La parade
  est écrite d'avance puisque `btree_gist` est **non installé** et le rôle **non superuser** : si
  `EXCLUDE USING gist` est refusé à l'application, la garde devient `UNIQUE (tenant_id, rôle, valid_from)`
  + **contrôle dans un module pur** + insertion sérialisée, et le **changement de forme est dit** dans le
  log et le rapport — pas un silence. Précédent tenu : `isLegalRate()` (`specs/027`), « un `CHECK` ne voit
  pas les autres lignes ».
- **D-4** **Aucune portée nouvelle.** Le paramétrage vit sous `settings:*`, les services sous `erp:*`. Une
  portée `pricing:*` serait un inventaire de plus sans écran ni route qui en aient besoin.
- **D-5** `service_id` est **une trace, pas un calcul** (D14). Le prix d'une ligne émise se relit **depuis
  la ligne**, jamais depuis la carte du jour.
- **D-6** Le change est **apporté** : aucune route de taux de devise, aucun connecteur. Un taux absent est
  un **refus nommé**, jamais `1`.
- **D-7** Les familles de prestations sont **bornées par `CHECK`** (liste fermée en base **et** en code,
  **deux** gardes qui se croisent — patron mesuré de `prd_deliverables_state_chk` + `states.ts`, comparé
  par `production-pure.test.ts`).

## 4. Hors périmètre (dit, pas tu)

Aucune **certification comptable ni fiscale** (le moteur calcule, il ne garantit ni la TVA ni les mentions
d'un devis — limite déjà écrite de `specs/027`). **Aucun encaissement** : pas de PSP, pas de prélèvement.
**Aucun connecteur de change**. **Aucun pipeline, aucune relance, aucun échéancier déclenché** : c'est
`specs/044` (C-123), qui **Suit** cette unité parce que ses montants viennent d'ici. **Aucun hub
« Production web »** : `specs/042` (C-121) vient après. Aucune **migration destructive**, aucune colonne
retirée, aucun `drizzle-kit generate` (D-2 de `specs/048` : 4 snapshots pour 27 fichiers).
**Aucun commit, aucun push** (principe VII / G12). **Aucune valeur de `.env.local` lue ni affichée.**

## 5. Critères de succès

- **SC-001** : `SELECT` de `information_schema.columns` sur la base réelle rend les tables et colonnes de
  FR-001 **présentes**, et la sonde d'avant-unité (aucune table de tarif) est **démentie par ajout prouvé**,
  pas par affirmation.
- **SC-002** : les **treize** familles de FR-004 ont **au moins un test chacune**, et chaque test **casse**
  si on change une règle d'arrondi, un `bps` ou une borne de liste.
- **SC-003** : **deux** cartes de taux **chevauchées** sont **refusées** — soit par contrainte, soit par la
  parade D-3 — et le refus est **nommé** (code, colonne, date).
- **SC-004** : `verify-pricing-live.ts` rend **100 % d'assertions jouées** (aucun « pas dit non jouable »),
  **0 résidu**, et le **cloisonnement est lu depuis un tenant voisin**.
- **SC-005** : les **deux écrans** sont **joués en navigateur** contre serveur et base réels : une
  prestation créée dans ERP › Services **reparaît** dans la ligne d'un devis, un prix **relu depuis le
  serveur**, une carte **remplacée à date** et non modifiée.
- **SC-006** : socle `vitest`, `race`, `evidence` (`total : 0`), `tsc`, `eslint`, `next build`, Playwright
  complète **tous verts** — et l'entrée catalogue `#29` passe la garde de fraîcheur de `specs/041`.
- **SC-007** : registres clos **par la sonde** (`log/v0-totaux.mjs`), `P067` **LIVRÉE‑PROUVÉE**, `C-122`
  **LIVRÉ‑PROUVÉ**, et les compteurs `n/c` du tableau maître **remplacés par les chiffres tenus**.
