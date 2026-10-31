-- 0022 — LE VENDEUR, LA PARTIE, ET LES RÈGLES PAR PAYS (feature 027 / P062 / C-106).
--
-- Contexte MESURÉ le 30/10/2026, consigné dans `specs/027-crm-erp-conformes-europe/spec.md` § 1 :
--   * `kernel_tenants` = `id, slug, name, is_demo, created_at` — **aucune identité légale**. Le
--     vendeur n'existe nulle part : aucune facture émise n'est opposable, même sur papier ;
--   * `crm_contacts` = `name, company, email, phone, status, notes` — `company` est une **chaîne de
--     caractères** ; ni adresse, ni SIREN, ni TVA, ni distinction particulier / professionnel ;
--   * la recherche `siret|siren|vat_|tva|address|postal|country|legal` sur TOUTES les migrations
--     précédentes rend **1** occurrence : un commentaire (0018, L136) ;
--   * `erp_document_lines.tax_bps` porte `CHECK (tax_bps IN (0, 550, 1000, 2000))` : une vérité
--     HEXAGONALE gravée dans un schéma qu'on veut européen.
--
-- CE QUE CETTE MIGRATION FAIT : elle crée le vendeur (identité sur l'espace), la partie acheteuse
-- (type, identifiants fiscaux en lignes, adresses en lignes), et les trois référentiels qui
-- remplacent les constantes du code : devises (unité mineure), packs pays (source OBLIGATOIRE),
-- taux (forme légale bornée). Elle sème le **vendeur de test** demandé par le mandat, et les
-- taux **FR** et **BE** sourcés.
--
-- CE QU'ELLE NE FAIT PAS, délibérément :
--   * elle ne retire **aucun** objet existant ; le retrait du `CHECK` de `tax_bps` appartient à
--     0023, APRÈS backfill prouvé (un retrait sans remplacement serait un relâchement) ;
--   * elle n'écrit **aucune** identité dans `settings` : cette table est **globale (sans
--     `tenant_id`)** et sa route n'est **pas gouvernée** — y mettre l'identité du vendeur la
--     partagerait entre tous les tenants et l'ouvrirait à un anonyme (D19) ;
--   * elle **n'invente aucun taux** : les neuf lignes semées sont sourcées (`source_url`) et
--     datées (`verified_on`). Les 26 autres pays de l'UE sont **absents** et seront **refusés
--     nommément** (`country_pack_missing:XX`) — jamais remplis au hasard ;
--   * elle ne prétend **aucun format de numérotation imposé** : `numbering_pattern` reste `NULL`
--     pour FR et BE, parce que ni la France ni la Belgique n'imposent de format. Le motif
--     `DE`/`FA` est une convention **Kelyos**, pas une règle légale ; la colonne existe pour les
--     pays qui en imposent un.
--
-- RÈGLES RESPECTÉES : additif (`ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`),
-- rejouable (contraintes dans des blocs `DO $$ ... EXCEPTION WHEN duplicate_object`), isolation
-- tenant en premier paramètre, `drizzle/meta/_journal.json` **non touché**.
--> statement-breakpoint

-- ============================================================================
-- BLOC 1 — LE VENDEUR : identité légale portée par l'ESPACE (kernel_tenants)
-- ============================================================================
-- Toutes les colonnes sont NULLABLES : aucune ligne existante n'est invalidée, et surtout
-- **aucune valeur par défaut** n'est inventée. Absence d'identité = refus nommé à l'émission
-- (`seller_identity_incomplete`), jamais un repli sur « FR ». La mesure a montré qu'aucun tenant
-- ne porte ces informations : le remplissage se fait par l'écran Réglages (route gouvernée).
ALTER TABLE "kernel_tenants"
  ADD COLUMN IF NOT EXISTS "legal_name"        varchar(200),
  ADD COLUMN IF NOT EXISTS "legal_form"        varchar(80),
  ADD COLUMN IF NOT EXISTS "address_line1"     varchar(200),
  ADD COLUMN IF NOT EXISTS "address_line2"     varchar(200),
  ADD COLUMN IF NOT EXISTS "postal_code"       varchar(20),
  ADD COLUMN IF NOT EXISTS "city"              varchar(120),
  ADD COLUMN IF NOT EXISTS "country_code"      varchar(2),
  ADD COLUMN IF NOT EXISTS "siren"             varchar(9),
  ADD COLUMN IF NOT EXISTS "siret"             varchar(14),
  ADD COLUMN IF NOT EXISTS "vat_number"        varchar(20),
  ADD COLUMN IF NOT EXISTS "rcs"               varchar(120),
  ADD COLUMN IF NOT EXISTS "capital_cents"     bigint,
  ADD COLUMN IF NOT EXISTS "capital_currency"  varchar(3),
  ADD COLUMN IF NOT EXISTS "iban"              varchar(34),
  ADD COLUMN IF NOT EXISTS "bic"               varchar(11),
  -- Option TVA sur les débits : NULLABLE À DESSEIN. NULL = « pas encore déclaré », et l'émission
  -- refuse alors `vat_on_debits_undeclared` plutôt que de supposer. `false` est une déclaration,
  -- pas un défaut ; les confondre produirait une facture fiscalement fausse.
  ADD COLUMN IF NOT EXISTS "vat_on_debits"     boolean,
  ADD COLUMN IF NOT EXISTS "locale"            varchar(10),
  ADD COLUMN IF NOT EXISTS "email"             varchar(200),
  ADD COLUMN IF NOT EXISTS "phone"             varchar(40),
  ADD COLUMN IF NOT EXISTS "website"           varchar(200),
  -- Drapeau qui voyage jusqu'au XML et au PDF : une facture de test ne doit JAMAIS pouvoir
  -- passer pour une vraie chez une plateforme agréée (D18).
  ADD COLUMN IF NOT EXISTS "is_test_data"      boolean DEFAULT false NOT NULL;
--> statement-breakpoint

-- Les formes sont contraintes là où la base peut juger SANS mentir : longueur et alphabet.
-- Ce qui dépend du pays (validité d'un numéro de TVA, Luhn étendu) reste en module pur.
DO $$ BEGIN
  ALTER TABLE "kernel_tenants" ADD CONSTRAINT "kernel_tenants_country_code_chk"
    CHECK ("country_code" IS NULL OR "country_code" ~ '^[A-Z]{2}$');
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "kernel_tenants" ADD CONSTRAINT "kernel_tenants_siren_chk"
    CHECK ("siren" IS NULL OR "siren" ~ '^[0-9]{9}$');
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "kernel_tenants" ADD CONSTRAINT "kernel_tenants_siret_chk"
    CHECK ("siret" IS NULL OR "siret" ~ '^[0-9]{14}$');
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "kernel_tenants" ADD CONSTRAINT "kernel_tenants_capital_chk"
    CHECK ("capital_cents" IS NULL OR "capital_cents" >= 0);
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
-- Un e-mail ou un IBAN ne contient ni CR ni LF : la même règle anti-injection que 0021, étendue.
DO $$ BEGIN
  ALTER TABLE "kernel_tenants" ADD CONSTRAINT "kernel_tenants_contact_chk"
    CHECK (
      ("email" IS NULL OR (char_length("email") BETWEEN 3 AND 200
        AND "email" NOT LIKE '%' || chr(10) || '%' AND "email" NOT LIKE '%' || chr(13) || '%'))
      AND ("iban" IS NULL OR (char_length("iban") BETWEEN 15 AND 34
        AND "iban" ~ '^[A-Z]{2}[0-9A-Z]+$'))
      AND ("vat_number" IS NULL OR "vat_number" ~ '^[A-Z]{2}[0-9A-Z]{2,17}$')
    );
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint

-- ============================================================================
-- BLOC 2 — LA PARTIE : particulier ou professionnel (crm_contacts étendue)
-- ============================================================================
-- `party_type` est NULLABLE, et c'est un choix, pas un oubli : les 4 contacts mesurés en base
-- n'ont pas de type déclaré. Les marquer `company` par défaut inventerait un fait (un contact
-- peut être un particulier). NULL signifie **« non qualifié »** et l'émission refuse
-- `buyer_party_type_missing`. Le remplissage se fait à la saisie, pas par migration.
ALTER TABLE "crm_contacts"
  ADD COLUMN IF NOT EXISTS "party_type"  varchar(20),
  ADD COLUMN IF NOT EXISTS "first_name"  varchar(80),
  ADD COLUMN IF NOT EXISTS "last_name"   varchar(80),
  ADD COLUMN IF NOT EXISTS "civility"    varchar(20),
  ADD COLUMN IF NOT EXISTS "legal_form"  varchar(80);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "crm_contacts" ADD CONSTRAINT "crm_contacts_party_type_chk"
    CHECK ("party_type" IS NULL OR "party_type" IN ('individual', 'company'));
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "crm_contacts" ADD CONSTRAINT "crm_contacts_civility_chk"
    CHECK ("civility" IS NULL OR "civility" IN ('mr', 'mrs', 'other'));
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint

-- ============================================================================
-- BLOC 3 — IDENTIFIANTS FISCAUX EN LIGNES (un client peut en porter plusieurs,
--          et un client belge n'a pas de SIREN : trois colonnes fixes seraient fausses)
-- ============================================================================
CREATE TABLE IF NOT EXISTS "crm_party_tax_ids" (
  "id"         uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id"  uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "contact_id" uuid NOT NULL,
  -- `FR_SIREN` / `FR_SIRET` / `EU_VAT` / `OTHER` : le schéma dit à quoi le numéro obéit, donc
  -- comment le valider. `OTHER` existe pour la Suisse, la Norvège, le Royaume-Uni…
  "scheme"     varchar(20) NOT NULL,
  "value"      varchar(40) NOT NULL,
  "country_code" varchar(2),
  "is_primary" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "crm_party_tax_ids_scheme_chk"
    CHECK ("scheme" IN ('FR_SIREN', 'FR_SIRET', 'EU_VAT', 'OTHER')),
  CONSTRAINT "crm_party_tax_ids_value_chk"
    CHECK (char_length(btrim("value")) BETWEEN 1 AND 40),
  CONSTRAINT "crm_party_tax_ids_country_chk"
    CHECK ("country_code" IS NULL OR "country_code" ~ '^[A-Z]{2}$'),
  CONSTRAINT "crm_party_tax_ids_scheme_unique" UNIQUE ("tenant_id", "contact_id", "scheme"),
  CONSTRAINT "crm_party_tax_ids_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  -- La propriété de ligne est tenue EN BASE : un identifiant accroché au contact d'un voisin
  -- devient inreprésentable, exactement comme dans 0021.
  CONSTRAINT "crm_party_tax_ids_contact_fk" FOREIGN KEY ("tenant_id", "contact_id")
    REFERENCES "crm_contacts"("tenant_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_crm_party_tax_ids_tenant_contact"
  ON "crm_party_tax_ids" ("tenant_id", "contact_id");
--> statement-breakpoint

-- ============================================================================
-- BLOC 4 — ADRESSES EN LIGNES (facturation ET livraison diffèrent, et un client en a plusieurs)
-- ============================================================================
CREATE TABLE IF NOT EXISTS "crm_party_addresses" (
  "id"         uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id"  uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "contact_id" uuid NOT NULL,
  "role"       varchar(10) NOT NULL,
  "line1"      varchar(200) NOT NULL,
  "line2"      varchar(200),
  "postal_code" varchar(20),
  "city"       varchar(120),
  -- NOT NULL : une adresse sans pays n'est pas facturable (une facture belge ne se déduit pas
  -- d'un code postal français).
  "country_code" varchar(2) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "crm_party_addresses_role_chk"
    CHECK ("role" IN ('billing', 'delivery', 'other')),
  CONSTRAINT "crm_party_addresses_line1_chk"
    CHECK (char_length(btrim("line1")) BETWEEN 1 AND 200),
  CONSTRAINT "crm_party_addresses_country_chk"
    CHECK ("country_code" ~ '^[A-Z]{2}$'),
  CONSTRAINT "crm_party_addresses_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "crm_party_addresses_contact_fk" FOREIGN KEY ("tenant_id", "contact_id")
    REFERENCES "crm_contacts"("tenant_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint
-- UNE SEULE adresse de facturation par partie : deux adresses de facturation, c'est deux
-- factures possibles pour le même document. Index PARTIEL : `delivery` et `other` restent
-- multiples (mesure 0020 : `CONSTRAINT … UNIQUE … WHERE` répond 42601, seul l'index accepte un
-- prédicat).
CREATE UNIQUE INDEX IF NOT EXISTS "crm_party_addresses_billing_unique"
  ON "crm_party_addresses" ("tenant_id", "contact_id")
  WHERE "role" = 'billing';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_crm_party_addresses_tenant_contact"
  ON "crm_party_addresses" ("tenant_id", "contact_id", "role");
--> statement-breakpoint

-- ============================================================================
-- BLOC 5 — DEVISES : l'unité mineure est une DONNÉE, pas un « × 100 » universel
-- ============================================================================
-- `money.ts` écrit déjà « toute monnaie est un entier de centimes » : l'unité mineure est donc
-- supposée valoir 2. C'est vrai pour l'euro, faux pour le yen (0), le dinar koweïtien (3). La
-- table le DIT ; une devise d'unité ≠ 2 est refusée (`currency_minor_unit_unsupported`) plutôt
-- que multipliée en silence.
CREATE TABLE IF NOT EXISTS "ref_currencies" (
  "code"         varchar(3) PRIMARY KEY NOT NULL,
  -- Code numérique ISO 4217, conservé en TEXTE : `036` et `036` — un entier perdrait le zéro.
  "numeric_code" varchar(3) NOT NULL,
  "minor_unit"   smallint NOT NULL,
  "symbol"       varchar(8),
  "name_en"      varchar(60) NOT NULL,
  CONSTRAINT "ref_currencies_code_chk" CHECK ("code" ~ '^[A-Z]{3}$'),
  CONSTRAINT "ref_currencies_numeric_chk" CHECK ("numeric_code" ~ '^[0-9]{3}$'),
  CONSTRAINT "ref_currencies_minor_chk" CHECK ("minor_unit" BETWEEN 0 AND 3),
  CONSTRAINT "ref_currencies_numeric_unique" UNIQUE ("numeric_code")
);
--> statement-breakpoint
INSERT INTO "ref_currencies" ("code", "numeric_code", "minor_unit", "symbol", "name_en") VALUES
  ('EUR', '978', 2, '€',   'Euro'),
  ('USD', '840', 2, '$',   'US dollar'),
  ('GBP', '826', 2, '£',   'Pound sterling'),
  ('CHF', '756', 2, 'CHF', 'Swiss franc'),
  ('BGN', '975', 2, 'лв',  'Bulgarian lev'),
  ('CZK', '203', 2, 'Kč',  'Czech koruna'),
  ('DKK', '208', 2, 'kr',  'Danish krone'),
  ('HUF', '348', 2, 'Ft',  'Hungarian forint'),
  ('PLN', '985', 2, 'zł',  'Polish zloty'),
  ('RON', '946', 2, 'lei', 'Romanian leu'),
  ('SEK', '752', 2, 'kr',  'Swedish krona'),
  ('NOK', '578', 2, 'kr',  'Norwegian krone'),
  ('ISK', '352', 0, 'kr',  'Icelandic krona'),
  ('JPY', '392', 0, '¥',   'Japanese yen'),
  ('CNY', '156', 2, '¥',   'Chinese yuan'),
  ('HKD', '344', 2, '$',   'Hong Kong dollar'),
  ('SGD', '702', 2, '$',   'Singapore dollar'),
  ('AUD', '036', 2, '$',   'Australian dollar'),
  ('NZD', '554', 2, '$',   'New Zealand dollar'),
  ('CAD', '124', 2, '$',   'Canadian dollar'),
  ('MXN', '484', 2, '$',   'Mexican peso'),
  ('BRL', '986', 2, 'R$',  'Brazilian real'),
  ('CLP', '152', 0, '$',   'Chilean peso'),
  ('COP', '170', 2, '$',   'Colombian peso'),
  ('PEN', '604', 2, 'S/',  'Peruvian sol'),
  ('ZAR', '710', 2, 'R',   'South African rand'),
  ('MAD', '504', 2, 'DH',  'Moroccan dirham'),
  ('TND', '788', 3, 'DT',  'Tunisian dinar'),
  ('AED', '784', 2, 'د.إ', 'UAE dirham'),
  ('SAR', '682', 2, '﷼',   'Saudi riyal'),
  ('QAR', '634', 2, '﷼',   'Qatari riyal'),
  ('ILS', '376', 2, '₪',   'Israeli new shekel'),
  ('TRY', '949', 2, '₺',   'Turkish lira'),
  ('INR', '356', 2, '₹',   'Indian rupee'),
  ('KRW', '410', 0, '₩',   'South Korean won'),
  ('THB', '764', 2, '฿',   'Thai baht'),
  ('VND', '704', 0, '₫',   'Vietnamese dong'),
  ('IDR', '360', 2, 'Rp',  'Indonesian rupiah'),
  ('UAH', '980', 2, '₴',   'Ukrainian hryvnia'),
  ('RSD', '941', 2, 'дин', 'Serbian dinar'),
  ('KWD', '414', 3, 'د.ك', 'Kuwaiti dinar')
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint

-- ============================================================================
-- BLOC 6 — PACKS PAYS : la règle d'un pays est une DONNÉE SOURCÉE, pas un `if` dans le code
-- ============================================================================
CREATE TABLE IF NOT EXISTS "ref_country_packs" (
  "country_code" varchar(2) PRIMARY KEY NOT NULL,
  "currency"     varchar(3) NOT NULL REFERENCES "ref_currencies"("code"),
  "locale"       varchar(10) NOT NULL,
  -- Régime de facturation électronique tel que la loi du pays l'impose aujourd'hui.
  "e_invoicing_regime" varchar(40) NOT NULL,
  -- Sérialisations admises par le pays (EN 16931, déclinée en CII/Factur-X et UBL/Peppol).
  "formats"      text[] NOT NULL,
  -- Le format IMPOSÉ PAR LA LOI, quand il en existe un. NULL = aucun format imposé : le motif
  -- Kelyos (`DE`/`FA`) s'applique alors comme convention PRODUIT, pas comme règle légale.
  "numbering_pattern" text,
  "numbering_note"    text,
  "default_document_type_code" varchar(3) DEFAULT '380' NOT NULL,
  -- `complete` : taux, devise et régime connus et sourcés. `partial` : pack amorcé, émission
  -- interdite. `absent` : pays connu mais rien de vérifié.
  "status"       varchar(10) DEFAULT 'absent' NOT NULL,
  -- NOT NULL, et ce n'est pas décoratif : un pack sans source est une affirmation sans preuve.
  "source_url"   text NOT NULL,
  "verified_on"  date NOT NULL,
  "effective_from" date,
  "effective_to"   date,
  CONSTRAINT "ref_country_packs_country_chk" CHECK ("country_code" ~ '^[A-Z]{2}$'),
  CONSTRAINT "ref_country_packs_status_chk" CHECK ("status" IN ('complete', 'partial', 'absent')),
  CONSTRAINT "ref_country_packs_formats_chk" CHECK (array_length("formats", 1) >= 1),
  CONSTRAINT "ref_country_packs_source_chk"
    CHECK ("source_url" LIKE 'https://%' AND char_length("source_url") >= 20),
  CONSTRAINT "ref_country_packs_window_chk"
    CHECK ("effective_to" IS NULL OR "effective_from" IS NULL OR "effective_to" > "effective_from")
);
--> statement-breakpoint
-- FRANCE — régime PDP obligatoire, réception depuis le 1/9/2026 pour toutes les entreprises,
-- émission GE/ETI 1/9/2026 et PME/micro 1/9/2027 (service-public A15683, relevé 30/10/2026).
-- `numbering_pattern` NULL : la France impose un numéro unique et chronologique, pas un format.
INSERT INTO "ref_country_packs" (
  "country_code", "currency", "locale", "e_invoicing_regime", "formats",
  "numbering_pattern", "numbering_note", "default_document_type_code", "status",
  "source_url", "verified_on", "effective_from"
) VALUES (
  'FR', 'EUR', 'fr-FR', 'pdp_mandatory', ARRAY['factur-x', 'ubl', 'cii'],
  NULL, 'Aucun format imposé : numéro unique, chronologique, séquence continue par année.',
  '380', 'complete',
  'https://www.service-public.fr/professionnels-entreprises/vosdroits/A15683', DATE '2026-10-30',
  DATE '2026-10-30'
) ON CONFLICT ("country_code") DO NOTHING;
--> statement-breakpoint
-- BELGIQUE — Peppol B2B obligatoire depuis le 1/1/2026 (UBL = sérialisation EN 16931).
-- `numbering_pattern` NULL pour la même raison, et on ne RECOPIE PAS le motif français en le
-- faisant passer pour une règle belge : c'est précisément ce que D12 interdit.
INSERT INTO "ref_country_packs" (
  "country_code", "currency", "locale", "e_invoicing_regime", "formats",
  "numbering_pattern", "numbering_note", "default_document_type_code", "status",
  "source_url", "verified_on", "effective_from"
) VALUES (
  'BE', 'EUR', 'fr-BE', 'peppol_b2b_mandatory', ARRAY['ubl'],
  NULL, 'Aucun format imposé : numéro unique et séquence continue. Peppol BIS 3 (UBL).',
  '380', 'complete',
  'https://finances.belgium.be/fr/entreprises/tva/assujettissement-tva/taux-et-calcul/taux-tva',
  DATE '2026-10-30', DATE '2026-10-30'
) ON CONFLICT ("country_code") DO NOTHING;
--> statement-breakpoint

-- ============================================================================
-- BLOC 7 — TAUX : la loi européenne contraint la FORME des taux, pas leurs nombres
-- ============================================================================
-- Directive 2006/112/CE (art. 97 et 98), modifiée par la directive (UE) 2022/542 :
--   * taux normal >= 15 % ;
--   * taux super-réduit < 5 % ;
--   * taux « parking » >= 12 % ;
--   * taux zéro = 0.
-- Ces bornes sont EUROPÉENNES et donc vraies pour les 27 : c'est ce qui remplace le `CHECK`
-- français `IN (0, 550, 1000, 2000)` sans relâcher la contrainte.
-- CE QUE LA BASE NE PEUT PAS JUGER : « parking < taux normal » compare DEUX lignes, et un
-- `CHECK` ne voit pas les autres lignes. Cette relation est vérifiée par le module pur
-- (`isLegalRate(kind, rateBps, standardRateBps)`), pas par une seconde vérité en base.
CREATE TABLE IF NOT EXISTS "ref_tax_rates" (
  "id"           uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "country_code" varchar(2) NOT NULL REFERENCES "ref_country_packs"("country_code") ON DELETE CASCADE,
  "kind"         varchar(15) NOT NULL,
  "rate_bps"     integer NOT NULL,
  "label"        varchar(80) NOT NULL,
  -- Intervalle de validité. On n'affirme JAMAIS « ce taux existe depuis telle date » : on affirme
  -- « au 30/10/2026, ce taux est en vigueur ». Une réforme crée une NOUVELLE ligne et ferme
  -- l'ancienne (`effective_to`) : l'historique des documents déjà émis reste juste.
  "effective_from" date NOT NULL,
  "effective_to"   date,
  "source_url"   text NOT NULL,
  "verified_on"  date NOT NULL,
  CONSTRAINT "ref_tax_rates_kind_chk" CHECK (
    "kind" IN ('standard', 'reduced_1', 'reduced_2', 'super_reduced', 'zero', 'parking')
  ),
  CONSTRAINT "ref_tax_rates_bounds_chk" CHECK (
    ("kind" = 'standard'      AND "rate_bps" >= 1500)
    OR ("kind" = 'super_reduced' AND "rate_bps" >= 0 AND "rate_bps" < 500)
    OR ("kind" = 'zero'       AND "rate_bps" = 0)
    OR ("kind" = 'parking'    AND "rate_bps" >= 1200)
    OR ("kind" IN ('reduced_1', 'reduced_2') AND "rate_bps" > 0 AND "rate_bps" < 1500)
  ),
  CONSTRAINT "ref_tax_rates_rate_chk" CHECK ("rate_bps" BETWEEN 0 AND 5000),
  CONSTRAINT "ref_tax_rates_label_chk" CHECK (char_length(btrim("label")) BETWEEN 1 AND 80),
  CONSTRAINT "ref_tax_rates_source_chk" CHECK ("source_url" LIKE 'https://%'),
  CONSTRAINT "ref_tax_rates_window_chk"
    CHECK ("effective_to" IS NULL OR "effective_to" > "effective_from"),
  CONSTRAINT "ref_tax_rates_unique" UNIQUE ("country_code", "kind", "effective_from")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ref_tax_rates_country_kind"
  ON "ref_tax_rates" ("country_code", "kind", "effective_from" DESC);
--> statement-breakpoint
-- FRANCE — 20 / 10 / 5,5 / 2,1 (economie.gouv.fr, relevé 30/10/2026).
-- La ligne « exonération » est une VRAIE ligne `zero` : la confondre avec un taux nul saisi
-- librement ferait perdre la distinction entre exonération et absence de taux.
INSERT INTO "ref_tax_rates" ("country_code", "kind", "rate_bps", "label", "effective_from", "source_url", "verified_on") VALUES
  ('FR', 'standard',      2000, 'TVA 20 % (taux normal)',              DATE '2026-10-30', 'https://www.economie.gouv.fr/particuliers/impots-et-fiscalite/gerer-mes-autres-impots-et-taxes/tva-quels-sont-les-taux-de-votre-quotidien', DATE '2026-10-30'),
  ('FR', 'reduced_1',     1000, 'TVA 10 % (taux intermédiaire)',       DATE '2026-10-30', 'https://www.economie.gouv.fr/particuliers/impots-et-fiscalite/gerer-mes-autres-impots-et-taxes/tva-quels-sont-les-taux-de-votre-quotidien', DATE '2026-10-30'),
  ('FR', 'reduced_2',      550, 'TVA 5,5 % (taux réduit)',             DATE '2026-10-30', 'https://www.economie.gouv.fr/particuliers/impots-et-fiscalite/gerer-mes-autres-impots-et-taxes/tva-quels-sont-les-taux-de-votre-quotidien', DATE '2026-10-30'),
  ('FR', 'super_reduced',  210, 'TVA 2,1 % (taux particulier)',        DATE '2026-10-30', 'https://www.economie.gouv.fr/particuliers/impots-et-fiscalite/gerer-mes-autres-impots-et-taxes/tva-quels-sont-les-taux-de-votre-quotidien', DATE '2026-10-30'),
  ('FR', 'zero',             0, 'Exonération (aucune TVA facturée)',   DATE '2026-10-30', 'https://www.economie.gouv.fr/particuliers/impots-et-fiscalite/gerer-mes-autres-impots-et-taxes/tva-quels-sont-les-taux-de-votre-quotidien', DATE '2026-10-30')
ON CONFLICT ("country_code", "kind", "effective_from") DO NOTHING;
--> statement-breakpoint
-- BELGIQUE — 21 (R03) / 12 (R02) / 6 (R01) / 0 (R00), SPF Finances, relevé 30/10/2026.
-- Les codes R0x sont dans le libellé : le jour où un contrôle belge les demande, le libellé les
-- porte déjà, sans colonne inventée.
INSERT INTO "ref_tax_rates" ("country_code", "kind", "rate_bps", "label", "effective_from", "source_url", "verified_on") VALUES
  ('BE', 'standard',   2100, 'TVA 21 % (R03)', DATE '2026-10-30', 'https://finances.belgium.be/fr/entreprises/tva/assujettissement-tva/taux-et-calcul/taux-tva', DATE '2026-10-30'),
  ('BE', 'reduced_1',  1200, 'TVA 12 % (R02)', DATE '2026-10-30', 'https://finances.belgium.be/fr/entreprises/tva/assujettissement-tva/taux-et-calcul/taux-tva', DATE '2026-10-30'),
  ('BE', 'reduced_2',   600, 'TVA 6 % (R01)',  DATE '2026-10-30', 'https://finances.belgium.be/fr/entreprises/tva/assujettissement-tva/taux-et-calcul/taux-tva', DATE '2026-10-30'),
  ('BE', 'zero',          0, 'Taux zéro (R00)', DATE '2026-10-30', 'https://finances.belgium.be/fr/entreprises/tva/assujettissement-tva/taux-et-calcul/taux-tva', DATE '2026-10-30')
ON CONFLICT ("country_code", "kind", "effective_from") DO NOTHING;
--> statement-breakpoint

-- ============================================================================
-- BLOC 8 — LE VENDEUR DE TEST (mandat du 30/10/2026 : « Kelyos n'étant pas encore officiel
--          et immatriculé, tu dois créer un vendeur avec information obligatoire de test »)
-- ============================================================================
-- CIBLE MESURÉE : les espaces qui portent au moins une identité de connexion, donc réellement
-- utilisables (un seul aujourd'hui : `kelyos-jeremy`). Les 6 résidus de scripts de vérification
-- (0 identité) sont laissés intacts : semer une identité dessus ne servirait personne.
--
-- VALEURS STRUCTURELLEMENT IMPOSSIBLES À CONFONDRE AVEC UNE ENTREPRISE RÉELLE :
--   * code postal `00000` (hors plage réelle 01000-95999) ;
--   * ville « VILLE DE TEST » ;
--   * SIREN `000000000` (valide au contrôle de Luhn, attribué à personne) ;
--   * TVA `FR00000000000` ;
--   * IBAN `FR00…` (deux chiffres de contrôle à zéro : aucun IBAN valide ne commence ainsi) ;
--   * adresse e-mail en `.test`, domaine réservé (RFC 2606) qui ne peut pas recevoir de courrier.
-- `capital_cents` et `vat_on_debits` sont des valeurs de TEST déclarées, remplacées dès la
-- première saisie réelle dans Réglages — c'est la raison pour laquelle `is_test_data` existe.
UPDATE "kernel_tenants" AS t
   SET "legal_name"       = 'KELYOS (vendeur de test)',
       "legal_form"       = 'SASU (test)',
       "address_line1"    = '1 rue du Vendeur de Test',
       "address_line2"    = NULL,
       "postal_code"      = '00000',
       "city"             = 'VILLE DE TEST',
       "country_code"     = 'FR',
       "siren"            = '000000000',
       "siret"            = '00000000000000',
       "vat_number"       = 'FR00000000000',
       "rcs"              = 'RCS 00000 TEST',
       "capital_cents"    = 100000,
       "capital_currency" = 'EUR',
       "iban"             = 'FR0000000000000000000000000',
       "bic"              = 'XXXXXXXX',
       "vat_on_debits"    = false,
       "locale"           = 'fr-FR',
       "email"            = 'facturation@kelyos.test',
       "phone"            = '+33000000000',
       "website"          = 'https://kelyos.test',
       "is_test_data"     = true
 WHERE t."legal_name" IS NULL
   AND EXISTS (SELECT 1 FROM "kernel_identities" i WHERE i."tenant_id" = t."id");
--> statement-breakpoint

-- ============================================================================
-- BLOC 9 — LES DEUX PORTÉES NOUVELLES (FR-025), accordées et non supposées
-- ============================================================================
-- `company:read` / `company:write` ne réutilisent pas une portée ERP : l'identité de
-- l'entreprise n'est pas la facturation, et lire un devis ne doit pas donner le droit de changer
-- le SIREN du vendeur. Attribution ADDITIVE et IDEMPOTENTE aux principaux du noyau.
UPDATE "kernel_principals"
   SET "scopes" = array_append("scopes", 'company:read')
 WHERE "scopes" @> ARRAY['mission:read']::text[]
   AND NOT ("scopes" @> ARRAY['company:read']::text[]);
--> statement-breakpoint
UPDATE "kernel_principals"
   SET "scopes" = array_append("scopes", 'company:write')
 WHERE "scopes" @> ARRAY['mission:write']::text[]
   AND "scopes" @> ARRAY['erp:write']::text[]
   AND NOT ("scopes" @> ARRAY['company:write']::text[]);
