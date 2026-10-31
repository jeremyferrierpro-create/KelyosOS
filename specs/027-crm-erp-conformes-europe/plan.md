# 027 · Plan d'exécution — P062 / C-106

**Spec** : `spec.md` (23 étapes, 21 tests unitaires, 3 E2E)
**Entrée de vérité** : `specs/CHANTIERS.md` (C-106) et `specs/REGISTRE.md` (P062, D-FK-03)
**Écrit le** : 30/10/2026 · **Mesures de référence** : toutes datées du 30/10/2026

---

## 1. Environnement d'exécution (mesuré, pas supposé)

| fait | conséquence sur le plan |
|---|---|
| `node v24.21.0` ; `npm.ps1` **bloqué** par la politique d'exécution PowerShell (`PSSecurityException`) ; `npm.cmd 11.19.0` fonctionne | toute commande d'installation passe par **`npm.cmd`**, jamais `npm` |
| `@pdfme/pdf-lib@6.2.8` (publiée 21/10/2026) + `@pdf-lib/fontkit@1.1.1` installées, `attach()` et `embedFont()` exercés | le PDF est un **livrable**, pas une limite |
| police `Geist-Regular.ttf` (OFL 1.1) dans `node_modules/next/dist/compiled/@vercel/og/` ; `€`, `é`, `à`, `ç` **mesurés** par `widthOfTextAtSize` | la police est **recopiée** dans `assets/fonts/` avec sa licence : plus aucune dépendance à un chemin interne de `next` |
| aucun validateur PDF/A (veraPDF absent) | le contrôle PDF/A-3 est **structural**, exécuté par un script du dépôt, et le dit dans sa sortie |
| `drizzle/meta/_journal.json` s'arrête à `0004` ; dernière migration `0021` | application par `scripts/apply-00NN.mjs` ; **le journal ne bouge pas** |
| `/api/settings` **sans garde** et table `settings` **globale** (pas de `tenant_id`) | l'identité d'entreprise va sur `kernel_tenants` + route gouvernée dédiée ; **aucune** écriture d'identité dans `settings` (D19) |
| `.env.local` : `FRANCETRAVAIL_CLIENT_ID` (75) et `FRANCETRAVAIL_API_KEY` (64), **aucune** clé INSEE | annuaire = `recherche-entreprises.api.gouv.fr`, **sans clé**, mesuré HTTP 200 le 30/10/2026 ; INSEE `blocked` nommé ; France Travail **non appelé** |
| `src/components/apps/Settings.tsx` (**14,4 Ko**) existe déjà | la section « Entreprise » est **additive** dans cet écran, pas un écran de plus |
| `tsc` + `vitest` déjà en place ; socle **2094** tests verts au dernier cycle | chaque étape finit par `tsc` + suite unitaire, chiffres cités |

## 2. Des migrations courtes, pas une seule

Une seule migration de 300 lignes n'est pas vérifiable. Un fichier = un objet = une preuve,
chacun **additif et rejouable** (`IF NOT EXISTS`, `ON CONFLICT DO NOTHING`, `DO $$ ... EXCEPTION`).

**Numérotation réellement appliquée (mesurée le 30/10/2026, journal Drizzle = 17 lignes)** :
`0022_party_and_seller.sql` puis `0023_seller_test_identity_correction.sql`. Le fichier suivant —
mentions documentaires et reçu — porte donc le numéro **`0024`**, et non `0023` comme écrit au
moment du plan. `0023` avait été réservé par la correction du vendeur de test, rendue nécessaire
par une identité de test que SA PROPRE garde d'entrée refusait (clé de TVA fausse, IBAN de 27
caractères où le produit exige mod 97 = 1) : une identité de test invalide bloque toute la chaîne
qu'elle est censée prouver.

### `0022_party_and_seller.sql` — qui vend, qui achète, selon quelles règles

| bloc | contenu | garantie |
|---|---|---|
| 1. identité du vendeur | `kernel_tenants` + `legal_name`, `legal_form`, `address_line1/2`, `postal_code`, `city`, `country_code char(2)`, `siren char(9)`, `siret char(14)`, `vat_number`, `rcs`, `capital_cents`, `capital_currency`, `iban`, `bic`, `vat_on_debits boolean`, `locale`, `email`, `phone`, `website` | **toutes nullables**. Aucune ligne existante invalidée ; `country_code` `CHECK (~ '^[A-Z]{2}$')` |
| 2. partie | `crm_contacts` + `party_type`, `first_name`, `last_name`, `civility`, `legal_form` | `CHECK` sur `party_type` ∈ (`individual`,`company`) ; le reste est cohérent en **module** (des `CHECK` conditionnels casseraient les lignes existantes) |
| 3. identifiants | `crm_party_tax_ids (id, tenant_id, contact_id, scheme, value)` | `UNIQUE (tenant_id, contact_id, scheme)` ; FK **composite** `(tenant_id, contact_id)` → `crm_contacts` |
| 4. adresses | `crm_party_addresses (id, tenant_id, contact_id, role, line1, line2, postal_code, city, country_code)` | index **partiel** unique `(tenant_id, contact_id) WHERE role = 'billing'` |
| 5. devises | `ref_currencies (code, numeric_code, minor_unit, symbol, name_en)` | `CHECK (minor_unit BETWEEN 0 AND 3)` ; **41** devises courantes dont les **8** de l'UE |
| 6. packs pays | `ref_country_packs (country_code, currency, locale, e_invoicing_regime, formats text[], numbering_pattern, default_document_type_code, status, source_url, verified_on)` | `status` ∈ (`complete`,`partial`,`absent`) ; `source_url` **NOT NULL** — un pack sans source ne peut pas exister |
| 7. taux | `ref_tax_rates (id, country_code, kind, rate_bps, label, effective_from, effective_to, source_url, verified_on)` | `kind` ∈ (`standard`,`reduced_1`,`reduced_2`,`super_reduced`,`zero`,`parking`) ; **bornes légales** : `standard >= 1500`, `super_reduced < 500`, `zero = 0`, `parking >= 1200 ET < standard` ; `UNIQUE (country_code, kind, effective_from)` |
| 8. semences | `FR` (20 / 10 / 5,5 / 2,1 / 0) et `BE` (21 / 12 / 6 / 0) | `ON CONFLICT DO NOTHING` |
| 9. vendeur de test | `kernel_tenants` : `is_test_data boolean`, identité de test (postal `00000`, SIREN `000000000`, TVA `FR12000000000` calculée par la règle française, RCS « RCS 00000 TEST », **IBAN et BIC à NULL**), `vat_on_debits` **explicitement déclaré** (`false`) | valeurs **structurellement impossibles** à confondre avec une entreprise réelle ; le drapeau `is_test_data` voyage jusqu'au XML et au PDF. **Corrigé par `0023`** : la semence initiale portait une clé de TVA fausse et un IBAN que la garde d'entrée du profil refuse |

### `0023_seller_test_identity_correction.sql` — corriger la semence, pas l'abandonner

| bloc | contenu | garantie |
|---|---|---|
| 1. TVA | `vat_number = 'FR12000000000'` sur les tenants `is_test_data` | clé **recalculée en SQL** par `(12 + 3 × SIREN) mod 97`, pas copiée d'une attente ; le `COMMENT` de colonne porte la règle |
| 2. banque | `iban = NULL`, `bic = NULL` | aucune valeur bancaire invérifiable en base ; un IBAN invalide ferait refuser **tout** enregistrement du profil par `company-input.ts` |
| 3. épreuves | 10 vérifications + rejeu d'idempotence | `scripts/apply-0023.mjs` : zéro ligne avec une TVA ou un IBAN invalides, aucun espace non-test doté d'une identité (aucun défaut fiscal inventé) |

### `0024_documents_and_inbound.sql` — ce qui est émis et ce qui est reçu **(non écrit)**

| bloc | contenu | garantie |
|---|---|---|
| 1. mentions | `erp_documents` + `operation_nature`, `document_type_code char(3) DEFAULT '380'`, `payment_means_code char(3)`, `buyer_reference`, `seller_country_code`, `language` | `CHECK` sur `operation_nature` ∈ (`goods`,`services`,`mixed`) |
| 2. taux par ligne | `erp_document_lines` + `tax_rate_id` → `ref_tax_rates` | backfill **par correspondance de `tax_bps`** sur le pack `FR` ; `SET NOT NULL` **seulement** si le résidu est `0` (sinon l'étape s'arrête et le dit) |
| 3. retrait | `DROP CONSTRAINT erp_document_lines_tax_chk` | remplacé par une FK : **plus strict**, pas plus laxiste |
| 4. gel | `erp_document_parties (tenant_id, document_id, role, name, legal_form, tax_scheme, tax_value, line1, line2, postal_code, city, country_code, frozen_at)` | `UNIQUE (tenant_id, document_id, role)` ; écrit **une fois** |
| 5. reçu | `erp_inbound_documents (id, tenant_id, issuer_name, issuer_tax_id, number, issued_on, currency, total_cents, file_sha256, format, status, received_at)` | table **séparée** : le cycle émis est fermé |

**Décision P-D1 — les dates de taux ne sont pas inventées.** Chaque ligne de `ref_tax_rates` porte
`effective_from = verified_on = 2026-10-30` et `effective_to NULL`. Elle affirme « **au 30/10/2026,
ce taux est en vigueur** », pas « il l'est depuis telle date ». Une réforme (la Belgique en
discute) se traduit par une **nouvelle** ligne et un `effective_to` sur l'ancienne : l'historique
des documents déjà émis reste juste. Aucune date légale n'est fabriquée.

## 3. Modules purs (testables sans base, sans réseau)

| fichier | exporte | refuse par |
|---|---|---|
| `src/lib/fiscal/refusal.ts` | union `FiscalRefusal` de **20** codes nommés + `fiscalRefusalLabel()` (le libellé français vit ICI, pas dans l'écran) | — (vocabulaire partagé) |
| `src/lib/fiscal/pack.ts` | `resolvePack(pack, countryCode)`, `validatePack(pack)` | `country_pack_missing:XX`, `country_pack_incomplete:XX` |
| `src/lib/fiscal/tax.ts` | `TAX_KINDS`, `isLegalRate(kind, rateBps)`, `pickRate(rates, kind, onDate)` | `tax_rate_not_in_pack`, `tax_rate_ambiguous` |
| `src/lib/fiscal/category.ts` | `resolveTaxCategory({ sellerCountry, buyerCountry, buyerVatStatus, nature })` → `S`/`Z`/`E`/`AE`/`K`/`G`/`O` | `buyer_tax_id_missing` pour `K` sans n° TVA |
| `src/lib/fiscal/currency.ts` | `assertMinorUnit(currency, minorUnit)` | `currency_minor_unit_unsupported` |
| `src/lib/fiscal/numbering.ts` | réexporte `numbering.ts` avec motif **du pack** | `country_pack_missing:XX` |
| `src/lib/crm/party.ts` | `requiredFieldsFor(partyType, countryCode)`, `partyCompleteness(party)` | `buyer_party_incomplete` + liste des manques |
| `src/lib/en16931/model.ts` | `toCanonical(document, seller, buyer, lines)` | `seller_identity_incomplete` |
| `src/lib/en16931/cii.ts` | `toCii(canonical)` → XML | — |
| `src/lib/en16931/ubl.ts` | `toUbl(canonical)` → XML | — |
| `src/lib/pdf/invoice.ts` | `renderInvoicePdf(canonical, font)` | `pdfa3_font_missing` |
| `src/lib/pdf/pdfa3.ts` | `embedFacturX(pdf, xml, meta)` : XMP + `/AF` + flux | — |
| `src/lib/pdf/inspect.ts` | `inspectPdf(bytes)` → `{ hasXmp, pdfaidPart, hasAF, embeddedFiles, fontEmbedded }` | — |
| `src/lib/company/profile.ts` | `validateCompanyProfile(p)`, `profileFormIssues(p)`, `testSellerProfile()` | `seller_identity_incomplete`, `seller_country_missing`, `seller_tax_id_missing`, `vat_on_debits_undeclared` |
| `src/lib/company/company-input.ts` | `CompanyPatchSchema` (`.strict()`), `normalizePatch`, `patchKeys` — la distinction **absent / `null` / valeur** | une clé inconnue (dont `isTestData`) est refusée à l'entrée, jamais ignorée |
| `src/lib/company/capital.ts` | `parseEuroAmount` (euros → centimes, **sans arithmétique flottante**), `centsToEuroInput` | un montant mal formé est **refusé en nommant le motif**, jamais arrondi |
| `src/lib/company/form-reload.ts` | `reseedOnReload({seeded, current, next})` — une relecture serveur remplace ce que l'opérateur n'a **pas** touché | — (règle d'écran ; le défaut réparé est mesuré en E2E-3 S2) |
| `src/lib/company/lookup.ts` | `CompanyLookup` (contrat), `createDataGouvLookup()`, `etatAdministratifLabel()` | `lookup_unavailable`, `lookup_no_result`, `insee_key_missing` |

`src/lib/company/repository.ts` n'est **pas** un module pur : serveur uniquement, tenant en premier
argument, une seule table (`kernel_tenants`), et `isTestData` exclu des clés écrivables.

**Décision P-D2 — `resolveTaxCategory` ne prend pas de taux.** Quatre entrées, aucune n'est un
montant. C'est ce qui rend `K` (intracommunautaire, autoliquidation) calculable pour un vendeur
belge, sans branche française.

**Décision P-D3 — un refus est un objet, pas un `false`.** Toute garde renvoie
`{ ok: false; reason: FiscalRefusal; missing?: string[] }`. Un code de refus qui n'est pas dans
l'union ne compile pas.

## 4. Surface serveur (deux portées nouvelles, déclarées en FR-025)

| route | état | garde |
|---|---|---|
| `GET/POST /api/crm/contacts` | étendue | `runGuarded` + `crm:write` ; écriture partie + identifiants + adresses dans **une** transaction |
| `GET/PATCH /api/crm/contacts/[id]` | **nouvelle** | `crm:read` / `crm:write` ; le `PATCH` ne touche jamais un document émis |
| `POST /api/erp/documents` | étendue | `erp:write` ; vendeur et acheteur **lus en base** (D11) |
| `PATCH /api/erp/documents/[id]` | étendue | transition `draft → sent` : **garde → gel → sérialisation**, dans cet ordre, une transaction |
| `POST /api/erp/documents/[id]/serialize` | **nouvelle** | `erp:read` ; renvoie CII, UBL, PDF lisible, PDF/A-3 structurel |
| `POST /api/erp/inbound` | **nouvelle** | `erp:write` ; fichier illisible → `inbound_file_unreadable`, **zéro** écriture |
| `POST /api/erp/documents/[id]/transmit` | **nouvelle** | `erp:write` ; sans compte → `blocked: pdp_not_configured` |
| `GET/PATCH /api/company` | **nouvelle** | `company:read` / `company:write` ; lit et écrit **`kernel_tenants`** ; refuse `settings` par construction |
| `POST /api/company/lookup` | **nouvelle** | `company:write` ; une **seule** sortie réseau (`CompanyLookup`) ; renvoie une **proposition**, n'écrit rien |

`SCOPE` passe de **18 à 20** (`company:read`, `company:write`) — seul élargissement, déclaré
(FR-025). Aucune route non gouvernée ajoutée.

## 5. Semences sourcées (les seules valeurs chiffrées du plan)

| pays | kind | bp | libellé | source |
|---|---|---|---|---|
| FR | `standard` | 2000 | TVA 20 % | service-public / DGFiP (A15683), relevé 30/10/2026 |
| FR | `reduced_1` | 1000 | TVA 10 % | idem |
| FR | `reduced_2` | 550 | TVA 5,5 % | idem |
| FR | `super_reduced` | 210 | TVA 2,1 % | idem |
| FR | `zero` | 0 | Exonération | idem (aucun taux zéro : la ligne est une **exonération**) |
| BE | `standard` | 2100 | TVA 21 % (R03) | `finances.belgium.be/.../taux-tva`, relevé 30/10/2026 |
| BE | `reduced_1` | 1200 | TVA 12 % (R02) | idem |
| BE | `reduced_2` | 600 | TVA 6 % (R01) | idem |
| BE | `zero` | 0 | Taux zéro (R00) | idem |

Contrôle automatique : les bornes de `0022` **valident** ces neuf lignes ; un taux hors bornes
ferait échouer la migration elle-même. C'est le test de la règle européenne, exécuté par Postgres.

## 6. Tests (21 unitaires, 3 E2E, 2 scripts)

| # | test | prouve |
|---|---|---|
| 1 | `party.test.ts` | un particulier sans SIREN est **complet**, un professionnel sans SIREN ne l'est pas |
| 2 | `party-tax-ids.test.ts` | deux identifiants de schemes différents coexistent, un doublon est refusé |
| 3 | `party-addresses.test.ts` | deux `billing` impossibles, `delivery` ≠ `billing` possible |
| 4 | `pack-fr.test.ts` | pack FR `complete`, motif `DE/FA` lu **depuis la donnée** |
| 5 | `pack-be.test.ts` | pack BE : taux 2100, motif belge, Peppol |
| 6 | `tax-bounds.test.ts` | `standard 100` illégal, `parking 2100` illégal si ≥ standard |
| 7 | `category.test.ts` | FR→FR assujetti `S` ; BE→DE assujetti `K` ; FR→CH `G` ; exonéré `E` |
| 8 | `currency.test.ts` | EUR/BGN/HUF acceptés (unité 2), JPY refusé nommément |
| 9 | `numbering.test.ts` | la numérotation suit le motif du pack, pas `DE/FA` en dur |
| 10 | `en16931-model.test.ts` | le modèle canonique ne perd aucun champ du document |
| 11 | `freeze.test.ts` | après gel, un `PATCH` sur la partie ne change **aucune** valeur du document |
| 12 | `guard.test.ts` | **cinq** refus distincts, aucun numéro consommé |
| 13 | `cii.test.ts` | CII relu : vendeur, acheteur, lignes, totaux identiques |
| 14 | `ubl.test.ts` | UBL relu : mêmes montants, `K` conservé |
| 15 | `pdf-invoice.test.ts` | PDF produit, texte extractible, `€` présent |
| 16 | `pdfa3.test.ts` | `inspectPdf` : XMP `part=3`, `/AF`, `factur-x.xml`, `FontFile2` |
| 17 | `inbound.test.ts` | fichier lisible → 1 ligne ; illisible → 0 ligne |
| 18 | `transport.test.ts` | sans compte → `blocked` nommé, aucune requête réseau émise |
| 19 | `test-seller.test.ts` | le vendeur de test est **complet**, `is_test_data = true`, et la mention « DOCUMENT DE TEST » apparaît dans le CII **et** le PDF |
| 20 | `company-profile.test.ts` | profil incomplet → refus nommé ; profil complet accepté ; **aucune** lecture/écriture de `settings` |
| 21 | `company-lookup.test.ts` | réponse data.gouv réelle → mapping exact ; réponse vide → `lookup_no_result` ; annuaire indisponible → `lookup_unavailable`, **zéro** écriture |
| E2E-1 | `e2e/p062-crm-party.spec.ts` | client pro incomplet → refus nommé ; complété → émission acceptée |
| E2E-2 | `e2e/p062-erp-invoice.spec.ts` | émission refusée puis acceptée, mentions affichées |
| E2E-3 | `e2e/p062-company-settings.spec.ts` | Réglages : saisir l'entreprise, pré-remplir par annuaire, voir la mention de test sur un document. **Exécutée le 30/10/2026, 6 jambes vertes** (refus nommé, saisie relue en SQL, pré-remplissage non destructif, refus de forme, refus sans `company:write`, bandeau de test) — la **troisième clause reste NON EXÉCUTÉE** : elle dépend de l'émission ERP (T021) |
| S-1 | `scripts/verify-einvoicing-live.ts` | Neon réel : partie → émission → CII/UBL/PDF → relecture → résidu **0** |
| S-2 | `scripts/inspect-pdfa3.mjs` | structure PDF/A-3 sur un fichier donné, verdict **honnête** |

## 7. Ordre d'exécution (chaque ligne = 1 étape, 1 preuve)

1. `0022` bloc identité vendeur → `apply-0022.mjs` → `tsc`
2. `0022` partie + identifiants + adresses → `tsc` + tests 1–3
3. `0022` `ref_currencies` + `ref_country_packs` → tests 4–5
4. `0022` `ref_tax_rates` + bornes + semences FR/BE → tests 6, 8
5. `fiscal/category.ts` → test 7
6. `fiscal/numbering` par pack → test 9
7. `crm/party.ts` + complétude → test 1 (renforcé)
8. `0024` mentions + `tax_rate_id` + backfill + retrait du `CHECK` → preuve : résidu `0`
9. garde dans `canTransition` → test 12
10. gel `erp_document_parties` → test 11
11. `en16931/model.ts` → test 10
12. `en16931/cii.ts` → test 13
13. `en16931/ubl.ts` → test 14
14. `assets/fonts/` (police + licence OFL) + `pdf/invoice.ts` → test 15
15. `pdf/pdfa3.ts` + `pdf/inspect.ts` → test 16 + `inspect-pdfa3.mjs`
16. routes CRM (`contacts`, `contacts/[id]`) → tests 2–3 côté HTTP
17. routes ERP (`documents`, `documents/[id]`, `serialize`) → test 12 côté HTTP
18. `erp/inbound` + parseur → test 17
19. `PdpTransport` + refus nommé → test 18
20. E2E-1 + E2E-2 + `verify-einvoicing-live.ts` → **clôture**, chiffres cités
21. **Vendeur de test** semé en migration + drapeau `is_test_data` → test 19 *(à exécuter juste
    après l'étape 1 : tout le reste en dépend)*
22. `company/profile.ts` + routes `/api/company` (2 portées) → test 20
23. `company/lookup.ts` + route `/api/company/lookup` + section **Entreprise** dans
    `Settings.tsx` → test 21 puis E2E-3

## 8. Risques et parades

| risque | parade |
|---|---|
| une police mal recopiée casse le PDF en production | la police vit dans `assets/fonts/` **avec** sa licence ; `pdf-invoice.test.ts` échoue si elle manque (`pdfa3_font_missing`) |
| le backfill de `tax_rate_id` laisse un résidu | `SET NOT NULL` seulement si résidu `0` ; sinon l'étape s'arrête et le registre note `BLOCKED` |
| le retrait d'un `CHECK` ressemble à un relâchement | la FK `tax_rate_id` **remplace** la liste fermée par une liste **sourcée et bornée** ; écrit dans la spec (§5) et dans le commentaire de migration |
| un pack sans source entre en base | `source_url NOT NULL` : Postgres refuse |
| un test E2E « passe » sans navigateur | les E2E existants tournent déjà ; la clôture cite le nombre de specs exécutées |
| l'annuaire public change de forme ou tombe | contrat `CompanyLookup` isolé : le reste du produit ne connaît que `{ siren, name, legalForm, address, etat, naf }` ; indisponible → `lookup_unavailable`, jamais une identité inventée |
| une facture de test part chez une plateforme agréée | `is_test_data = true` → mention « DOCUMENT DE TEST — NE PAS TRANSMETTRE » dans le PDF, dans le CII et dans l'UBL ; test 19 le prouve |
| on écrit l'identité dans `settings` « parce que l'écran existe » | route `/api/company` écrit **`kernel_tenants`** uniquement ; test 20 vérifie qu'aucune ligne `settings` n'est touchée |

## 9. Ce que ce plan ne fait pas

Aucune déclaration de TVA, aucune immatriculation PDP, aucune refonte d'écran (C-107),
aucun `commit`, aucun `push`.
