# 027 · Tâches — P062 / C-106

**Ordre canonique** : `spec.md` → `plan.md` → **ce fichier** → implémentation → `converge`.
**Règle** : une tâche = une preuve exécutée. Pas de preuve, pas de `[x]`.

**Dernier rejeu des preuves** : **31/10/2026 (phase 8 — preuves LIVE, décision « sans live » levée par
le demandeur)**. `scripts/verify-einvoicing-live.ts` **étendu** → **12 étapes vertes, `REAL_EXIT=0`,
résidu 0** sur Neon réel : facture multi-taux (20 % + 5,5 %) + remise documentaire + date de livraison +
référence commande + IBAN/BIC saisis par la **vraie** route `/api/company` → gel → CII relu → hybride
PDF → défaut Factur-X → refus 422 sans acheteur → cleanup. E2E-1/E2E-2/E2E-3 → **12 passed,
`PW_EXIT=0`**. Démonstration navigateur humaine réelle (`test@kelyos.io`) : Réglages›Entreprise,
CRM›identité acheteuse, Facturation›émission `FA-2026-0001` (captures `p1-*.png`…`p5-*.png`).
Auparavant (30/10, suite 3) : `verify-einvoicing-live.ts` 10 étapes vertes, sans aucun INSERT brut ;
gates `tsc` EXIT 0, `eslint` EXIT 0, `vitest` ciblé `src/lib/crm`+`en16931`+`pdf` **126 passed**
(dont `party-input.test.ts` 8). Auparavant (30/10) :
`scripts/apply-0022.mjs` → EXIT 0, sortie `VÉRIFICATION : 100 % OK` ; `scripts/apply-0023.mjs` → EXIT 0, 10/10 épreuves, identifiants
`73724064c9a9`. Journal : `DRIZZLE_MIGRATIONS: 17`. Suite unitaire après les modules fiscaux :
`npx.cmd vitest run` → **2310 passed | 22 skipped (2332)**, 157 fichiers, EXIT 0 (les 94 tests
ajoutés sont exactement `src/lib/fiscal` 75 + `crm/party.test.ts` 19). Les chiffres cités
ci-dessous sortent de ces logs et de `npx.cmd vitest run` / `npx.cmd playwright test`, pas d'une
attente.

## Phase P3 — Modèle (migrations `0022`, `0023` et `0024` appliquées sur Neon)

- [x] **T001** `drizzle/0022_party_and_seller.sql` bloc 1 : identité vendeur sur `kernel_tenants`
      (20 colonnes nullables, `country_code` `CHECK ^[A-Z]{2}$`)
      → *prouvé par* (30/10/2026, `apply-0022.mjs`) : `COLONNES kernel_tenants: 21/21 conformes`
      (20 nullables + `is_test_data` `NOT NULL`) ; `tsc` EXIT 0. **Précision mesurée** : le `CHECK
      ^[A-Z]{2}$` est éprouvé sur `crm_party_addresses` (`23514` sur `'fr'`), pas sur
      `kernel_tenants` — la regex vendeur est en place mais n'a jamais été vue refuser.
- [x] **T002** `crm_contacts` (+`party_type`, `first_name`, `last_name`, `civility`, `legal_form`)
      → *prouvé par* : `k) party_type inconnu → refus 23514: crm_contacts_party_type_chk` sur
      `'society'`, et le particulier inséré porte bien `individual` ; rejeu complet du script EXIT 0.
      L'idempotence réellement exécutée est celle du **rejeu des deux `UPDATE` de portées** (5
      portées après second passage, zéro doublon), pas un `ALTER` rejoué à la main.
- [x] **T003** `crm_party_tax_ids` + FK composite `(tenant_id, contact_id)` + `UNIQUE`
      → *prouvé par* : `h) doublon FR_SIREN → refus 23505: crm_party_tax_ids_scheme_unique` ;
      `i) identifiant du tenant B sur un contact du tenant A → refus 23503: crm_party_tax_ids_contact_fk` ;
      `j) schéma inconnu → refus 23514` ; `g)` deux schémas sur la même partie **acceptés**.
- [x] **T004** `crm_party_addresses` + index partiel unique `billing`
      → *prouvé par* : `b) DEUXIÈME adresse de facturation → refus 23505:
      crm_party_addresses_billing_unique` ; `c)` puis `d)` deux adresses de livraison **acceptées**.
- [x] **T005** `ref_currencies` (**41** devises, dont les **8** de l'UE) + `CHECK minor_unit`
      → *prouvé par* : `DEVISES semées: 41 (unité 0: 5, unité 3: 2)` ; `EUR → unité mineure 2` ;
      `JPY → unité mineure 0` — l'arithmétique en centimes est contredite par la **donnée**.
- [x] **T006** `ref_country_packs` + `source_url NOT NULL` + `status`
      → *prouvé par* : `d) pack sans URL → refus 23514: ref_country_packs_source_chk` ;
      `PACK FR status=complete … formats=[factur-x,ubl,cii]`, `PACK BE status=complete …
      formats=[ubl]`, tous deux `complete et sourcé`.
- [x] **T007** `ref_tax_rates` + `kind` + **bornes légales** + `UNIQUE (country, kind, from)`
      → *prouvé par* : `a) standard 1 % → refus 23514: ref_tax_rates_bounds_chk`, `b) parking 5 %
      → refus 23514`, `c) kind zero avec 20 % → refus 23514`. Le `CHECK` français (`0/550/1000/2000`)
      est mort : c'est une **borne européenne** qui refuse, en base.
- [x] **T008** semences `FR` (2000/1000/550/210/0) et `BE` (2100/1200/600/0), sourcées
      → *prouvé par* : `TAUX: BE/standard=2100 BE/reduced_1=1200 BE/reduced_2=600 BE/zero=0
      FR/standard=2000 FR/reduced_1=1000 FR/reduced_2=550 FR/super_reduced=210 FR/zero=0` ;
      `✓ 9 taux semés` ; `✓ verified_on = 2026-10-30 sur les 9 lignes`.
- [x] **T009** `drizzle/0024_documents_and_inbound.sql` : mentions `erp_documents`,
      `tax_rate_id` + backfill FR, **retrait** de `erp_document_lines_tax_chk`,
      `erp_document_parties`, `erp_inbound_documents`
      → *prouvé par* (30/10 suite, `scripts/apply-0024.mjs` sur Neon) : `0024 : VÉRIFICATION OK` —
      6/6 colonnes `erp_documents`, `tax_rate_id` + FK présents, `CHECK erp_document_lines_tax_chk`
      retiré, `erp_document_parties` 14 colonnes, `erp_inbound_documents` 12 colonnes, résidu
      `tax_rate_id` NULL = **0** (le `SET NOT NULL` n'est appliqué qu'après backfill prouvé).
- [x] **T030** **Vendeur de test** semé dans `0022`, **corrigé par `0023`** : `is_test_data`,
      postal `00000`, SIREN `000000000`, TVA `FR12000000000`, RCS « RCS 00000 TEST », **IBAN et BIC
      à NULL**, `vat_on_debits` déclaré
      → *prouvé par* (clause **exécutée**, régularisée le 02/11/2026) : `VENDEUR DE TEST: kelyos-jeremy | KELYOS (vendeur de test) |
      CP 00000 | SIREN 000000000 | TVA FR12000000000 | IBAN aucun | TVA sur débits=false` ;
      `apply-0023.mjs` 10/10 épreuves dont « aucun espace non test doté d'une identité ». La clé de
      TVA est **recalculée** par l'épreuve (`(12 + 3 × SIREN) mod 97`), pas recopiée d'une attente.
      La mention « DOCUMENT DE TEST » descend **dans les trois artefacts** (c'était la clause non
      exécutée du 30/10, faute de T017/T018 ; les sérialiseurs existent) :
      `src/lib/en16931/cii.ts` L266 `<ram:IncludedNote>`, `src/lib/en16931/ubl.ts` L172 `<cbc:Note>`,
      `src/lib/pdf/invoice.ts` L66 — mesuré le 02/11/2026 par
      `npx vitest run cii.test.ts ubl.test.ts pdf-invoice.test.ts src/lib/company/repository.test.ts`
      → **40 passed / 0 failed** (4 fichiers, `Duration 1.21s`).
      **Garde « la table `settings` n'est pas utilisée par le domaine entreprise »** (le point qui
      restait en suspens) : `src/lib/company/repository.test.ts` — `describe("isolation : la table
      settings est hors-jeu")`, assertion comportementale L81 (aucun appel enregistré sur une table
      nommée `settings`) **et** garde statique L84 (aucun import ni nom de table `settings` dans le
      domaine entreprise) — les **10** tests du fichier sont verts.
      **Défaut mesuré et réparé** : la semence initiale portait une clé de TVA fausse et un IBAN de
      27 caractères que la garde d'entrée du profil refuse ; une identité de test invalide bloqueait
      toute la chaîne censée la prouver.

## Phase P4 — Serveur (modules purs puis routes)

- [x] **T010** `src/lib/fiscal/refusal.ts` — union `FiscalRefusal`, **21** codes aujourd'hui
      → *prouvé par* (essai exécuté, pas supposé) : un fichier temporaire appelant
      `refusal("tax_rate_possibly_wrong")` fait échouer `npx.cmd tsc --noEmit` avec
      `EXIT=2` et `src/lib/fiscal/tmp-refusal-probe.ts(4,30): error TS2345: Argument of type
      '"tax_rate_possibly_wrong"' is not assignable to parameter of type '"seller_identity_incomplete"
      | …` ; le probe supprimé, `tsc` revient à `EXIT=0`. Le compte était de **20** à ce moment (et
      19 au plan) ; il est de **21** depuis que T013 a exigé `numbering_pattern_invalid`. La liste
      `FISCAL_REFUSALS` en vigueur fait foi, et `FISCAL_REFUSAL_LABELS: Record<FiscalRefusal, string>`
      impose un libellé français pour chacun — un code sans libellé ne compile pas.
- [x] **T011** `src/lib/fiscal/pack.ts` + `tax.ts` (`isLegalRate`, `pickRate`)
      → *prouvé par* : tests **4** (`pack-fr.test.ts`), **5** (`pack-be.test.ts`), **6**
      (`tax-bounds.test.ts`) exécutés le 30/10/2026 — `npx.cmd vitest run src/lib/fiscal` →
      `VITEST_EXIT=0`, **75 tests / 6 fichiers** ; suite complète `2310 passed | 22 skipped (2332)`,
      157 fichiers verts, `tsc --noEmit` EXIT 0, `eslint` EXIT 0 sur `src/lib/fiscal`.
      **Ce que la preuve a changé au module** : en écrivant le test « une réforme crée une nouvelle
      ligne », j'ai découvert que `pickRate` appliquait une fenêtre `[from, to)` **sans le
      documenter** — fermer l'ancienne ligne sur son dernier jour d'application laissait un trou
      d'un jour. La convention est maintenant écrite dans `tax.ts` ET prouvée dans les deux sens :
      réforme bien chaînée = une seule ligne par jour ; mal chaînée = `tax_rate_not_in_pack`, jamais
      un choix implicite. Le test 5 porte le refus qui compte : `super_reduced` en Belgique →
      `kind:super_reduced:aucune_ligne_du_pack` (le 2,1 % français ne déborde pas). Le test 6 fige
      que passer DEUX pays dans la même liste donne `tax_rate_ambiguous`, pas un taux « probable ».
- [x] **T012** `src/lib/fiscal/category.ts` — `resolveTaxCategory` à 4 entrées, sans taux
      → *prouvé par* : test **7** (`category.test.ts`) — FR→FR `S`, BE→DE marchandises `K`, BE→DE
      services `AE`, FR→CH `G`, exonéré `E`, B2C transfrontalier `O` ; refus nommés
      `buyer_tax_id_missing` (acheteur non qualifié en transfrontalier), `tax_category_unsupported`
      (nature mixte : la catégorie est PAR LIGNE), `operation_nature_missing`, `country_pack_missing`
      avec le champ fautif. Balayage exhaustif des 768 combinaisons (8 pays × 4 statuts × 3 natures) :
      l'ensemble des catégories produites est exactement `AE E G K O S` — `L` et `M` sont dans la
      norme mais ne sortent jamais, faute de donnée par territoire.
      **Preuve statique de SC-009 exécutée** : après retrait des deux listes de DONNÉES (27 membres,
      catégories EN 16931), `category.ts` ne contient aucun code pays entre guillemets et aucune
      comparaison `sellerCountry === "XX"` ; et aucun fichier **non test** de `src/lib/fiscal/` ne
      porte `2000` hors commentaires. L'invariant « 27 entrées, 27 codes **distincts** » est testé —
      il a servi : ma première liste contenait `HR` deux fois et `DE` zéro fois (26 distincts) ; seul
      le comptage distinct l'attrape. `GB` est absent (adhésion 2013 pour `HR`, sortie 2020 pour `GB`).
- [x] **T013** `src/lib/fiscal/currency.ts` + `numbering.ts` par **motif de pack**
      → *prouvé par* : tests **8** (`currency.test.ts`) et **9** (`numbering.test.ts`), verts dans le
      même run. La vérification `grep` demandée par la tâche est exécutée COMME assertion de test,
      pas comme commande occasionnelle. Monnaie refusée nommément :
      `JPY:unité_mineure_0_attendue_2`, `KWD:unité_mineure_3_attendue_2`.
      **Le test croise la migration** : `currency.test.ts` relit `drizzle/0022_party_and_seller.sql`
      et retrouve exactement les chiffres mesurés en base (`41` devises, `5` en unité 0, `2` en unité
      3, sept hors-centimes `CLP ISK JPY KRW KWD TND VND`) — modifier la semence sans toucher le
      module fait tomber le test.
      **Honnêteté sur la numérotation** : les deux packs semés portent `numbering_pattern = NULL`
      (mesuré `motif=aucun (non imposé)`), donc `formatNumberByPack` rend `FA-2026-0001` avec
      `source: "convention"` ; le chemin « motif non nul » est exercé par un pack **synthétique**, et
      le test l'écrit noir sur blanc. Trois états, trois comportements : NULL → convention, motif →
      pack, motif illisible (`{s}`, accolade non fermée, sans `{seq}`, rendu > 40 caractères,
      compteur hors `MAX_SEQUENCE_VALUE`) → `numbering_pattern_invalid`.
- [x] **T014** `src/lib/crm/party.ts` — complétude par type **et** par pays
      → *prouvé par* : test **1** (`src/lib/crm/party.test.ts`, **19 tests**, `VITEST_EXIT=0`) —
      l'attente du plan est vérifiée mot pour mot : un particulier français sans SIREN est `complet`,
      un professionnel français sans SIREN est `buyer_party_incomplete` avec `missing: ["FR_SIREN"]`.
      Pas de repli : `requiredFieldsFor("company","DE")` → `country_pack_missing` + `pays:DE` ;
      une partie allemande parfaitement tenue se refuse donc, et c'est le comportement voulu tant
      qu'aucune règle allemande n'est sourcée. `party_type = null` → `buyer_party_type_missing`
      (jamais « entreprise par défaut ») ; un type inconnu et un SIREN présent mais faux tombent dans
      `invalid`, pas dans `missing`. Les algorithmes de forme (Luhn, clé de TVA) sont **importés** de
      `company/profile.ts` : un seul mètre pour le vendeur et l'acheteur.
      **Sources relevées le 30/10/2026** : la règle française (SIREN du client si le client est une
      entreprise, adresse de livraison si différente, nature des opérations, option TVA sur les
      débits) vient de `entreprendre.service-public.gouv.fr/vosdroits/F31808`, page **« vérifié le 11
      août 2026 », qui confirme aussi le calendrier GE/ETI au 1/9/2026 puis PME/micro au 1/9/2027
      (le mandat T034). La page officielle belge des mentions obligatoires était **inaccessible**
      (connexion fermée par l'hôte distant) : la règle `BE → EU_VAT` est marquée **« À CONSOLIDER »**
      dans le module et présentée comme règle **produit** alignée sur le régime `peppol_b2b_mandatory`
      du pack, pas comme une citation du code de la TVA belge.
- [x] **T031** `src/lib/company/profile.ts` + routes **gouvernées** `GET/PATCH /api/company`
      (portées `company:read`/`company:write`, `SCOPE` **18 → 20**)
      → *prouvé par* : `npx.cmd vitest run src/lib/company src/app/api/company
      src/lib/companyClient.test.ts` → `VITEST_EXIT=0`, **122 tests / 8 fichiers verts** (`profile 19`,
      `repository 10`, `company-input/capital 29`, `form-reload 7`, `route 15`, `lookup 16 + 11`,
      `companyClient 15`) ; `settings` hors-jeu **affirmé** par `repository.test.ts` (« la table
      `settings` n'est ni lue ni écrite » : aucun nom de table dans les appels enregistrés, et garde
      statique sur les imports `settings` / `schema.settings` / SQL brut) ; portées accordées et
      idempotentes mesurées en base (`company:read=true, company:write=true`, `5 portées` après
      rejeu) ; refus sans portée prouvé en E2E (T033, jambe S5).
- [x] **T015** garde d'émission dans `canTransition` (`{ ok, reason, missing }`)
      → *prouvé par* : **exécuté** (régularisé le 02/11/2026 — la mention « NON EXÉCUTÉ » datait du
      30/10 et le fichier de preuve n'existait pas encore à cette date). La garde est **appelée dans
      le dépôt** : `src/lib/erp/repository.ts` L726 `checkEmissionReadiness(...)` sur le seul passage
      `draft → sent`, et **retourne avant** toute écriture ni consommation de numéro (L735–739, la
      numérotation `numbering.ts` est en aval). Les **5** refus nommés existent dans
      `src/lib/en16931/guard.ts` : `seller_country_missing`, `buyer_tax_id_missing`,
      `buyer_address_missing`, `operation_nature_missing` (×2 : nature puis lignes absentes).
      Test 12 joué : `npx vitest run src/lib/en16931/guard.test.ts` → **7 passed / 0 failed**
      (02/11/2026, `Duration 506ms`), en-tête du fichier : « 5 refus distincts, 0 numéro consommé ».
      La chaîne amont **existe** : T016 cochée (gel `erp_document_parties` dans la même instruction)
      et preuve live `scripts/verify-einvoicing-live.ts` **12 étapes vertes** dont le **refus 422 sans
      acheteur** Joué en live le 31/10.
- [x] **T016** gel `erp_document_parties` à l'émission (une instruction)
      → *prouvé par* : le gel (vendeur + acheteur) est écrit **dans la MÊME instruction** que la
      transition `draft → sent` (règle neon‑http, **aucune** transaction) dans `updateDocument` de
      `src/lib/erp/repository.ts`. Preuve live `scripts/verify-einvoicing-live.ts` **étape « Gèle via
      la transition réelle PATCH {status:sent} »** : après un **vrai** `PATCH` HTTP, les deux parties
      existent **sans aucun INSERT brut** — `buyer.line1 = "8 rue des Acheteurs"`,
      `buyer.country_code = "FR"`, `buyer.tax_scheme/tax_value = VAT/FR96552100554`,
      `seller.name` conforme. Un `PATCH` postérieur sur une partie ne rétro‑agit pas sur le document
      déjà `sent` (transitions `sent → sent` illégales par `canTransition`).
- [x] **T017** `src/lib/en16931/model.ts` (canonique) + `cii.ts` + `ubl.ts`
      → *prouvé par* : `model.test.ts` 12 + `cii.test.ts` 11 + `ubl.test.ts` 10 verts ; la voie live
      relit document + lignes + parties gelées, valide via `toCanonical` et rend le CII (namespace
      `CrossIndustryInvoice:100`, profil EN 16931) — **4 446 octets** mesurés sur Neon réel.
- [x] **T018** `assets/fonts/` (Geist + licence OFL) + `src/lib/pdf/invoice.ts`
      → *prouvé par* : **test 15 vert** (30/10 suite) — `invoiceTextRows` porte `€`/40.00/8.00/48.00
      + « DOCUMENT DE TEST », `renderInvoicePdf` produit un `%PDF` de 11 799 octets avec `/FontFile2`
      embarqué (subset via `@pdf-lib/fontkit`), et refuse `pdfa3_font_missing` si la police est vide.
      `Geist-Regular.ttf` recopié dans `assets/fonts/` **avec** sa licence `OFL-1.1.txt` (125 956 octets).
- [x] **T019** `src/lib/pdf/pdfa3.ts` + `inspect.ts` + `scripts/inspect-pdfa3.mjs`
      → *prouvé par* : **test 16 vert** + **sortie du script citée** (30/10 suite). Conteneur hybride
      réel produit (19 903 octets) ; `inspect-pdfa3.mjs` rend : `XMP /Metadata PRÉSENT`,
      `pdfaid:part : 3`, `/AF PRÉSENT`, `pièces jointes : factur-x.xml`, `OutputIntent PRÉSENT
      (/GTS_PDFA1)`, `police FontFile2 EMBARQUÉE` — et un verdict qui **refuse** d'écrire « conforme »
      (« PDF/A-3 NON CERTIFIÉ — aucun validateur veraPDF exécuté, ICC non vérifié »). `tsc` et `eslint`
      EXIT 0.
- [x] **T020** routes CRM `contacts` (étendue) et `contacts/identity` (nouvelle) — écriture de
      l'**identité acheteuse** (partie, adresses, identifiants fiscaux)
      → *prouvé par* : `GET`/`PATCH /api/crm/contacts/identity` (`crm:read`/`crm:write`, origine de
      confiance, **fail‑closed**) — contrat d'entrée **pur** `src/lib/crm/party-input.ts` (zod, réutilise
      le contrôle de **forme** de `party.ts`), dépôt `getPartyIdentity`/`setPartyIdentity` dans
      `src/lib/crm/repository.ts` (upserts idempotents sur index **partiel** `role='billing'` via
      `onConflictDoUpdate.targetWhere`). Preuve live `verify-einvoicing-live.ts` étape « Renseigne
      l'identité via PATCH /crm/contacts/identity » : saisie **réussie par la VRAIE route** (aucun INSERT
      brut) + **refus `400`** d'un SIREN présent mais hors Luhn **avant toute écriture**. Tests unitaires
      `party-input.test.ts` **8 verts**. `SCOPE` reste inchangé (`crm:*` préexistants).
- [x] **T021** route ERP `documents/[id]/factur-x` — **Factur‑X PAR DÉFAUT**
      → *prouvé par* : `GET /api/erp/documents/{id}/factur-x` **sans paramètre** rend le **conteneur
      hybride Factur‑X** (PDF lisible + XML CII embarqué, `Content-Type: application/pdf`, en‑tête
      `%PDF`, **20 266 octets**, 5 marqueurs vérifiés) — exigence du propriétaire : Factur‑X est le
      **format par défaut** ; `?format=xml` = opt‑out CII seul, `?format=pdf` = explicite. Émission
      relit les **parties gelées**, valide via `toCanonical`, et renvoie un **422 nommé**
      (`buyer_identity_incomplete`) sans acheteur. Preuve live `verify-einvoicing-live.ts` étapes
      6/6b/6c/7 vertes sur Neon réel.
- [x] **T022** `POST /api/erp/inbound` + `PdpTransport` (refus nommé sans compte) — **LIVRÉE–PROUVÉE
      le 01/11/2026 (tranche 0)**. `erp/inbound.ts` réécrit **serveur‑first** (FR‑011) : le serveur
      analyse les **octets** (CII/UBL/Factur‑X), persiste les champs **tels quels**, refuse en
      **nommant** (`inbound_file_unreadable`, **zéro écriture**) ; doublon (index unique
      `tenant+file_sha256`) → conflit **dit**. Route sous `runGuarded` (la mouture entamée qui
      acceptait des champs « déjà analysés côté client » et répondait hors enveloppe est
      **remplacée**, écart consigné en‑tête de fichier) ; écran `Reception.tsx` (3ᵉ onglet ERP) qui
      n'envoie **que** les octets. `PdpTransport` = contrat **inerte** `pdp_not_configured` (la
      fausse voie dupliquée `src/lib/erp/pdp-transport.ts` est **supprimée**).
      → *prouvé par* : tests 17 et 18 — `inbound.test.ts` **18 verts** (sha256 épinglé, aller‑retour
      CII/UBL réels, refus nommés avec écriture **jamais tentée** prouvée par journal du faux dépôt,
      doublon 23505 via `.cause`, PDP inerte) + `route.test.ts` **12 verts** (401/403 origine/403
      portée/400 hors forme/nominal tenant **session**/400 nommé/409 doublon/GET borné troncature
      DITE) ; preuve live `verify-einvoicing-live.ts` étapes **7b–7e vertes, EXIT 0** (aller‑retour
      émission→réception sur le CII **réellement émis**, 400 nommé `total (BT-112)` base inchangée,
      409 doublon une seule ligne, journal borné) ; **E2E‑4** `e2e/p062-reception.spec.ts` **3/3**
      (R1 import réel + persistance relue en base, R2 refus TEL QUEL zéro écriture SQL, R3 doublon
      dit). **Défaut RÉEL trouvé par la preuve live et corrigé** : `operation_nature` (exigé par la
      garde T015) n'avait **aucune voie d'écriture** — contrat, dépôt, client complétés ; E2E‑2 V1
      régularisé (la garde juge dès la transition `draft → sent`, 409 nommé).
- [x] **T032** `src/lib/company/lookup.ts` — contrat `CompanyLookup` + adaptateur
      `recherche-entreprises.api.gouv.fr` (source mesurée le 30/10/2026, HTTP 200) + route
      `POST /api/company/lookup` (une **seule** sortie réseau, **aucune** écriture)
      → *prouvé par* : test 21 exécuté — `lookup.test.ts` **16** et `app/api/company/lookup/route.test.ts`
      **11**, tous deux verts dans le run de 122 ; « un annuaire coupé donne `lookup_unavailable` et
      AUCUNE donnée » + `expect(writeMock).not.toHaveBeenCalled()` (proposer n'est pas écrire) +
      `la portée company:write N'EST PAS exigée : proposer n'est pas écrire`. Pré-remplissage exercé
      de bout en bout dans E2E-3 S3 (non destructif).

## Phase P5 — Écran

- [x] **T023** champs CRM (bascule particulier/pro, identifiants, deux adresses) et
      bannière de refus nommé sur l'écran ERP — **additif**, états vides et d'erreur dits
      → *prouvé* (30/10 suite 3 + 31/10 P9 + 01/11) : panneau **« Identité »** dépliable dans `Crm.tsx`
      (type particulier/entreprise, forme juridique, prénom/nom, adresse de facturation **et** de
      livraison, TVA + SIREN, électronique, contact) écrivant via la **vraie** route
      `/crm/contacts/identity` — voie d'écriture **livrée et prouvée live** (voir T020) ; capture
      navigateur `e2e/p062-crm-party.spec.ts` (E2E‑1 I1/I2/I3) **verte** (rejouée le 01/11, cible
      P062 15/15) ; refus de garde affiché **tel quel** sur `Facturation.tsx` (P9) et sur
      `Reception.tsx` (T022, refus serveur nommé jamais reformulé). **Suivi additif dit, hors du
      périmètre de cette tâche** : l'écran Facturation n'expose pas encore le champ
      `operationNature` — l'émission depuis l'UI reste bloquée par le refus nommé T015 jusqu'à
      l'ajout du champ (consigné au REGISTRE § P062, limites du 01/11).
- [x] **T033** section **Entreprise** dans `src/components/apps/Settings.tsx` (identité,
      coordonnées, banque, option TVA) + bouton « Pré-remplir par annuaire » qui **propose**
      sans écrire, + bandeau « données de test »
      → *prouvé par* : **E2E-3 exécutée le 30/10/2026 — `6 passed`, `PLAYWRIGHT_EXIT=0`**
      (`e2e/p062-company-settings.spec.ts`) : S1 refus nommé, aucune valeur inventée · S2 saisie
      enregistrée puis relue **en SQL** (dénomination, forme, SIREN, adresse, pays normalisé par le
      serveur) · S3 « pré-remplir » **propose** et **n'écrit rien**, vérifié en base · S4 valeur mal
      formée **refusée à l'écriture**, nommée, rien d'enregistré, puis écriture d'une TVA distincte et
      valide · S5 configuration **refusée sans `company:write`**, lecture toujours possible ·
      S6 bandeau « données de test » **venu du serveur** et non saisissable. Suite unitaire associée :
      122 tests / 8 fichiers, `tsc` EXIT 0, `eslint` EXIT 0 sur les fichiers touchés.
      **Défaut trouvé en cours de preuve, corrigé et verrouillé** : sous React StrictMode (dev),
      l'effet de montage s'exécute deux fois, donc **deux `GET /api/company`** partent au montage ; la
      seconde réponse **re-remplissait le formulaire par-dessus la saisie** de l'opérateur. Mesuré par
      une sonde jetable : `PATCH` de 4 mentions seulement, `[FORM] dénomination après le reste =`
      (vide). La règle est désormais un module pur testé, `form-reload.ts` (`reseedOnReload` : une
      relecture remplace ce que l'opérateur n'a **pas** touché), et S2 porte deux assertions « verrou »
      sur Dénomination légale et Forme juridique avant le clic, qui échoueraient si la perte
      réapparaissait.
- [ ] **T034** **Écart mandat / spécification** — le mandat du 30/10/2026 demande aussi de distinguer
      le vendeur en **GE/ETI vs PME/micro**. Cette distinction n'est portée par **aucune FR**, aucune
      colonne, aucun champ d'écran (mesuré : `spec.md` ne la cite qu'au tableau des textes, sur le
      calendrier de réforme).
      → *à faire avant codage* : `/speckit.clarify` puis une FR (source du seuil = catégorie UE
      2003/361/CE : effectif et CA, donc **deux** champs, pas une liste déroulée inventée). Tâche
      ouverte, **rien n'est construit en attendant** : coder un seuil sans source serait l'exact
      inverse de la règle du chantier.

## Phase P7 — Preuves

- [x] **T024** `e2e/p062-crm-party.spec.ts` (E2E-1) et `e2e/p062-erp-invoice.spec.ts` (E2E-2)
      → *prouvé par* : **exécutées en live le 31/10/2026** contre le serveur de dev réel
      (127.0.0.1:3777) + `DATABASE_URL` réel, sans interception réseau. `playwright test` des trois
      specs p062 → **12 passed, `PW_EXIT=0`** : E2E-1 I1/I2/I3 (identité acheteuse additive, juge SQL ;
      I3 corrigé au passage — lire un contact de SON PROPRE tenant pour isoler la portée), E2E-2
      V1/V2/V3 (SC-007 refusée→acceptée + taux hors pack refusé AU DÉPÔT), E2E-3 S1..S6. Les trois
      fichiers existent et sont verts (mesuré `Get-ChildItem e2e -Filter p062*` = 3 specs).
- [x] **T025** `scripts/verify-einvoicing-live.ts` sur Neon réel
      → *prouvé par* (30/10 suite 3) : **10 étapes vertes, `TOUS LES TESTS PASSENT`**, désormais
      **sans AUCUN INSERT brut** : provisionnement → login session réelle → contact → facture →
      identité via `PATCH /crm/contacts/identity` (+ refus fail‑closed d'un SIREN invalide) → gel via
      le **vrai** `PATCH {status:"sent"}` → CII (`?format=xml`) → hybride (`?format=pdf`) → **défaut
      sans paramètre = Factur‑X** → refus `422` sans acheteur → cleanup résidu **0**. Le chemin testé
      est celui de l'UI : un humain peut le refaire depuis le dock.

## Phase P8 — Clôture

- [ ] **T026** `specs/CHANTIERS.md` : C-106 `TERMINÉ`, totaux **recalculés par script**
      → **sursis** : la ligne C-106 du tableau maître et le journal portent l'état **réel**
      (P3 modèle et P4 entreprise livrés, étapes 9 à 20 non entamées), pas `TERMINÉ`. Les totaux du
      § 2 (124 étapes / 80 tests / 18 E2E) ne bougent **pas** : l'engagement n'a pas changé.
- [ ] **T027** `specs/REGISTRE.md` : P062 `CONTRACT-PROVEN`, D-FK-03 `CORRIGÉ` avec la preuve
      → **moitié fausse, régularisée le 02/11/2026** : la clause « D-FK-03 **reste ouvert** — aucun
      document ne s'émet ni ne se sérialise encore » est **démentie par le disque**. L'émission
      existe et est jouée : `src/lib/en16931/{guard,cii,ubl,model}.ts` + `src/lib/pdf/invoice.ts` +
      le gel `erp_document_parties`, **preuve live `scripts/verify-einvoicing-live.ts` 12 étapes
      vertes `REAL_EXIT=0` résidu 0** (31/10) et **réception entrante T022 livrée‑prouvée** (01/11).
      Le `REGISTRE.md` porte donc aujourd'hui **D-FK-03 : FERMÉ** — la mention est ajoutée au titre
      du défaut (ligne de section) avec la preuve en face, comme pour D-FK-12.
      **Ce que la case attend encore** : le statut `CONTRACT-PROVEN` de **P062** n'est pas atteignable
      — l'unité reste « partiellement livrée » tant que les étapes **9→20** du chantier et les cases
      T026/T028/T029/T034 ne sont pas closes. La case reste donc **ouverte**, pour la seule clause
      encore vraie.
- [ ] **T028** `docs/PRODUIT-APPS-ET-FONCTIONS.md` : §5.1 (packs FR/BE), §5.6 (kind, unité
      mineure, PDF), D-P6/D-P9 mis à jour
- [ ] **T029** verrou anti-retour : un test échoue si `2000` ou `'FR'` réapparaît comme défaut
      fiscal dans `src/lib/erp` ou `src/lib/fiscal`
      → **PARTIEL, mesuré** : le versant `src/lib/fiscal/` est exécuté DEPUIS un test (et non une
      commande occasionnelle) — `category.test.ts` relit les fichiers **non tests** du dossier et
      échoue si `\b2000\b` réapparaît hors commentaires, et échoue si un code pays littéral
      réapparaît dans la logique de catégorie. **Manque** : le versant `src/lib/erp` (le
      `TAX_RATES_BPS = [0,550,1000,2000]` et `DEFAULT_TAX_BPS = 2000` y vivent encore, mesuré) et le
      littéral `'FR'` comme défaut. Ce verrou-là ne peut être écrit qu'au moment où l'émission
      abandonne ces constantes (T015/T021) — le poser aujourd'hui ferait échouer la suite sur du
      code non encore migré.

## Phase P9 — Socle sémantique EN 16931 complet (additif 31/10/2026, chantier C-106 suite)

Extension additive de la présente unité (voir spec §3.bis, FR-027..FR-037). Chaque tâche se termine
verte (gates) avant la suivante. Transmission PDP/e-reporting **hors périmètre** (décision utilisateur).

- [x] **T035** Phase 1 — `drizzle/0025_en16931_full.sql` **additif** + déclarations `schema.ts` +
      `scripts/apply-0025.mjs` (preuve résidu **0**). Tables nouvelles : `erp_document_references`,
      `erp_document_allowances`, `erp_line_allowances`, `erp_document_tax_breakdown`,
      `erp_line_attributes`, `erp_document_attachments`, `ref_unit_codes` (semée). Colonnes :
      `erp_documents` (livraison/paiement/conditions/pénalités), `erp_document_lines`
      (uom/article/origine/poids/notes), `crm_contacts` (adresse électronique/contact),
      `erp_document_parties` (courriel/tél/contact/électronique/legal_org_id + rôles
      `ship_to`/`payee`/`tax_representative`). (FR-027..FR-035)
- [x] **T036** Phase 2 — monnaie et découpage TVA : `erp/money.ts` agrège par `(vatCategory, taxBps)`
      → `TaxBreakdownLine[]` et intègre les remises/surtaxes (doc + ligne) dans les totaux ;
      nouveau `erp/tax-breakdown.ts` (source du breakdown persisté, recalcul serveur). (FR-028, FR-029)
- [x] **T037** Phase 3 — modèle canonique et garde : `en16931/model.ts` étend `CanonicalParty`/`CanonicalLine`/
      `CanonicalDocumentMeta` + `allowances[]`/`taxBreakdown[]`/`attachments[]`/`shipTo`/`payee`/
      `taxRepresentative` ; `assertMentions` élargie au cœur EN 16931 + mentions FR, **premier manque
      nommé**, jugé à l'émission. (FR-036)
- [x] **T038** Phase 4 — sérialiseurs : `cii.ts` + `ubl.ts` émettent les nouveaux BG/BT ; le
      breakdown persisté source les `ApplicableTradeTax` d'en-tête ; aller-retour relu sans perte. (FR-037)
- [x] **T039** Phase 5 — dépôt et routes : `updateDocument` (`draft → sent`) élargit le gel
      (`ship_to`/`payee`/`tax_representative`) et persiste `erp_document_tax_breakdown` en **une seule
      instruction** ; `erp-input.ts` ouvre `taxBps` au pack (remplace `TAX_RATES_BPS`) + nouveaux
      contrats (lignes uom/item/remise, références, livraison, paiement, pièces jointes — totaux/`number`
      toujours absents) ; `party-input.ts` (identité) ajoute livraison, adresse électronique, contact. (FR-027..FR-034)
- [x] **T040** Phase 6 — écrans : `Crm.tsx` (panneau Identité += livraison, adresse électronique,
      contact) ; `Facturation.tsx` (éditeur doc += références, date/période livraison, conditions/
      escompte/pénalités, mode de paiement ; éditeur ligne += UOM, désignation, ids, remise ; refus de
      garde affiché tel quel) ; `Settings.tsx` (IBAN/BIC vendeur émis au gel `payee`).
- [x] **T041** Phase 7 — PDF : `pdf/invoice.ts` rend les nouvelles mentions (références, livraison,
      conditions, breakdown par taux) ; XML révisé embarqué dans le conteneur hybride (défaut Factur-X).
- [x] **T042** Phase 8 — preuves et clôture : unitaires par phase (`money`/`tax-breakdown`, `model`
      refus nommés SC-002 élargi, `cii`/`ubl` aller-retour SC-001/US4, `erp-input`, `party-input`) ;
      `verify-einvoicing-live.ts` étendu (multi-taux + remise + livraison + commande + IBAN → Factur-X
      relu, résidu 0) ; E2E-1/E2E-2 (SC-007) ; gates `tsc`/`eslint`/`vitest`/`evidence.test` 0 violation ;
      docs (`REGISTRE.md` P062, `CHANTIERS.md` C-106 totaux recalculés).

> **Preuve du lot P9 (T035..T042), rendue par les gates — décision « coder + gates verts, sans live ».**
> - **Exécuté (mocks, hors production)** : `tsc --noEmit` **0** · `eslint` **0** sur les modules et écrans
>   touchés · `vitest run` **2431 passés / 0 échec / 22 ignorés** (les 4 fichiers `*.integration.test.ts`
>   qui exigent Neon vivant sont ignorés). Unitaires additifs : `tax-breakdown.test.ts` (multi-taux),
>   `model.test.ts` (remises/livraison/breakdown + refus nommés `delivery_address_missing`,
>   `tax_rate_not_in_pack`), `cii.test.ts` + `ubl.test.ts` (nouveaux BG/BT émis, aller-retour relu sans
>   perte, breakdown pilote la TVA d'en-tête), `repository.test.ts` (gel `draft → sent` en **une seule
>   instruction**, invariance maintenue — 25/25), `documents/route.test.ts` (appartenance du taux au pack
>   **fail-closed au dépôt** : `taxBps:860` renvoie 400 AVANT `createDocument`), `erp-pure.test.ts`
>   (`taxBps` bornée 0..10000), `party-input.test.ts` (+5 : livraison/électronique/contact),
>   `pdf-invoice.test.ts` (+1 : mentions additives rendues lisibles). La migration `0025` est déclarée
>   dans `schema.ts` (relue par `schema.test.ts`) et appliquée en Phase 1.
> - **Écrans** : `Crm.tsx` (panneau Identité : livraison, adresse électronique, contact), `Facturation.tsx`
>   (références, livraison, conditions/escompte/pénalités, édit. ligne UOM/article, refus de garde affiché
>   **tel quel** avec la liste des manques), `Settings.tsx` (IBAN/BIC → gel `payee`).
> - **EXÉCUTÉ EN LIVE le 31/10/2026 — la décision « sans live » a été EXPRESSÉMENT LEVÉE par le
>   demandeur, qui veut voir l'interface finale jouée** : `scripts/verify-einvoicing-live.ts` **étendu**
>   passe **12 étapes vertes, `REAL_EXIT=0`, résidu 0** sur Neon réel — facture **multi-taux (20 % +
>   5,5 %) + remise documentaire (10,00 € HT taxée 20 %) + date de livraison + référence commande +
>   IBAN/BIC vendeur saisis par la VRAIE route `/api/company`** → gel → CII relu (9125 octets, multi-taux/
>   référence/destinataire/IBAN/remise présents) → hybride PDF (28198 octets, 5 marqueurs) → **défaut
>   Factur-X** → refus 422 sans acheteur → cleanup résidu **0**. Le découpage TVA persisté à l'émission
>   est **réconcilié** avec l'en-tête brut par la remise (base nette 12300 = brut 13300 − 1000 ; TVA
>   nette 1982 = brut 2182 − 200) — l'en-tête `erp_documents` reste le SOMME BRUTE de lignes (BT-106),
>   le découpage la BASE NETTE (BT-112) : deux concepts distincts, réconciliés sans perte. E2E-1/E2E-2/
>   E2E-3 : **12 passed, `PW_EXIT=0`**. **Démonstration navigateur humaine** (compte réel `test@kelyos.io`,
>   mot de passe saisi, session Argon2id réelle) : connexion → Réglages›Entreprise (verdict « Identité
>   complète », pré-remplir annuaire PEUGEOT SA, non destructif) → CRM›identité acheteuse (livraison/
>   électronique/contact, « Identité acheteuse enregistrée. ») → Facturation (facture multi-taux
>   `FA-2026-0001`, HT 133,00 / TVA 21,82 / TTC 154,82, transition « Envoyé », puis « Conteneur
>   Factur-X (PDF+XML) … téléchargé. »). Captures à la racine (`p1-*.png`…`p5-*.png`). **Limite honnête**
>   : la **remise documentaire** est un fait d'API/modèle (non exposée par l'éditeur de création) —
>   prouvée live et unitairement, pas par l'écran ; le compte de test n'a pas `project:read`, donc
>   l'écran Facturation affiche un refus nommé « aucun espace rattachable » (comportement attendu).


## Phase P10 — Écrans CRM/ERP + préparation PDP (additif du 31/10/2026)

> Retour humain : « les champs obligatoires (x-factur) ne sont pas présents à la création d'un
> client », « l'ERP est visuellement inexistant, seule la Facturation est visible ». Correction
> additive, sans nouvelle portée ni route non gouvernée.

- [x] **T043** ERP comme **application conteneur** : `apps.ts` renomme le libellé `erp` en « ERP »
      (icône `Building2`, `AppId` **inchangé**) ; `Erp.tsx` porte les onglets *Facturation* + *PDP* ;
      `Facturation.tsx` accepte `embedded` (pas de titre de page dupliqué). (FR-038)
- [x] **T044** CRM — feuille **« Nouveau client »** : bouton `crm-new-client` → formulaire
      `crm-new-client-sheet` exposant **directement** les champs e-facture (type, adresse de
      facturation, TVA/SIREN, livraison, électronique, contact) via `renderIdentityFields()` partagé
      avec l'édition de ligne. (FR-039)
- [x] **T045** CRM — checklist **LIVE** `renderEfactureChecklist()` calculée par `partyCompleteness`
      (le regard d'émission) ; création **chaînée** `createCrmContact` → `updatePartyIdentity`
      (refus d'identité rendu **tel quel**, contact conservé). (FR-039, FR-040)
- [x] **T046** PDP — préparation : `pdp/readiness.ts` (pur, 4 cases), `pdp/transport.ts`
      (`PdpTransport` inerte → `pdp_not_configured`), route `GET /api/company/pdp/readiness`
      (`company:read`), panneau `Pdp.tsx` (aucune action d'envoi tant que `ready` faux). (FR-041)
- [x] **T047** Preuves de l'additif : unitaires `pdp/readiness.test.ts` (5) + `pdp/transport.test.ts`
      (2) ; gates `tsc` 0 · `eslint` 0 · `vitest` **2438 passés / 0 échec / 22 ignorés** · `evidence`
      0 violation ; **démonstration navigateur humaine** (compte réel `test@kelyos.io`) : dock
      « ERP » visible → CRM « Nouveau client » → checklist verte `crm-efacture-ok` → « Client … créé.
      Identité acheteuse enregistrée. » → ERP (titre « ERP », onglets Facturation/PDP) → PDP
      « en préparation » (émission Réunie, banque/PDP manquantes, « Transmission non activée »).
      Captures `.verify-00…08-*.png`.

- [x] **T048** **Recette humaine** de l'additif — deux défauts trouvés par le test, corrigés :
      (1) `Pdp.tsx` perdait les espaces après un `<strong>`/`<code>` (« émettrele », « préparecette »,
      « configuredplutôt ») → espaces rendus **explicites** (`{" "}`) ; (2) la checklist acceptait une
      adresse réduite à sa **ligne 1** alors que `assertMentions` exige ligne 1 **+ code postal +
      ville** (idem pour une livraison gelée en `ship_to`) → `partyCompleteness` **alignée**, 5
      libellés FR ajoutés, **6** tests additifs. Gates : `tsc` 0 · `eslint` 0 · `vitest` **2444 / 0
      échec / 22 ignorés** ; recette navigateur **14/14** étapes vertes, **0** erreur console et
      **0** requête HTTP ≥ 400 (captures `.acc-00…13-*.png`). (FR-042)


## Dépendances externes (elles ne bloquent pas la construction)

| besoin | état | conséquence si absent |
|---|---|---|
| identité légale du propriétaire (SIREN, adresse, TVA, RCS, capital, IBAN) | **toujours pas fournie** par l'exploitant | **levé deux fois** : un vendeur de **test** semé (`is_test_data`) permet la preuve live ; et la **saisie** existe — E2E-3 S2 a enregistré une identité réelle de bout en bout par l'écran Réglages, sans redéploiement |
| clé INSEE Sirene | **absente** de `.env.local` | annuaire = data.gouv (sans clé, mesuré) ; INSEE `blocked: insee_key_missing` |
| clés France Travail | **présentes** (client_id 75, clé 64) mais **hors sujet** | non utilisées : ce n'est pas une source d'identité légale ; scopes non vérifiés, non revendiqués |
| statut GE/ETI vs PME/micro | **non répondu, et non spécifié** | ouvert en tâche **T034** : aucune FR, aucune colonne. Ne pas le coder « pour faire plaisir » : un seuil sans source est un défaut fiscal inventé |
| option TVA sur les débits | **levé côté saisie** : le champ existe dans Réglages, et le vendeur de test la déclare **explicitement** `false` (mesuré `TVA sur débits=false`) | `NULL` ailleurs → refus nommé `vat_on_debits_undeclared` à l'émission (jamais un défaut inventé). L'épreuve d'émission reste à faire (T021) |
| compte PDP | **absent** | T022 finit `blocked: pdp_not_configured`, contrat prouvé, envoi non |
