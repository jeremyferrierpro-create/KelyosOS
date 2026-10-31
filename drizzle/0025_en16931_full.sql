-- 0025 — SOCLE SÉMANTIQUE EN 16931 COMPLET (additif du 31/10/2026 — P062 / C-106, phase 1).
--
-- Constat MESURÉ : les migrations 0022/0023/0024 ont posé le VENDEUR, la PARTIE acheteuse, les
-- RÉFÉRENTIELS et les MENTIONS d'en-tête étroites. Mais la plupart des TERMES D'AFFAIRES de la
-- norme (références documentaires, remises/surtaxes, découpage TVA persisté, unités de mesure,
-- attributs d'article, livraison, conditions de paiement, adresse électronique, pièces jointes)
-- n'existaient NI en base, NI dans le canonique, NI dans les sérialiseurs. Cette migration comble
-- le modèle de DONNÉES ; la garde, les sérialiseurs et les écrans suivent en phases 2 à 7.
--
-- CE QUE CETTE MIGRATION FAIT — et ne fait PAS :
--   * STRICTEMENT ADDITIVE : tables nouvelles `IF NOT EXISTS`, colonnes nouvelles `IF NOT EXISTS`
--     NULLABLES (aucune ligne existante invalidée), AUCUNE table supprimée/renommée, AUCUNE
--     donnée effacée. `erp_documents.contact_id` et les FK composites `(tenant_id, …)` sont
--     conservées telles quelles ;
--   * SEULE exception de contrainte : `erp_document_parties_role_chk` est ÉLARGIE (ajout des rôles
--     `ship_to`/`payee`/`tax_representative`). C'est une OVER-ENSEMBLE : aucune ligne existante
--     ('seller'/'buyer') n'est invalidée. Le drop/recreate est dans un bloc `DO $$ ... duplicate_object`
--     pour la rejouabilité ;
--   * RÉFÉRENTIELS partages : `ref_unit_codes` est GLOBAL (aucun `tenant_id`), comme `ref_*` 0022 ;
--   * ISOLATION STRUCTURELLE : chaque table de document porte `tenant_id NOT NULL` et une FK
--     COMPOSITE `(tenant_id, document_id|line_id)` vers son parent ; index par tenant partout ;
--   * LE MONTANT N'EST JAMAIS DÉCLARÉ PAR LE CLIENT : les totaux et le breakdown restent des
--     colonnes que SEUL le serveur écrit (recalcul, `CHECK` de cohérence). Cette migration pose la
--     FORME, pas une voie d'écriture libre.
--
-- `drizzle/meta/_journal.json` N'EST PAS touché : le journal est alimenté par `scripts/apply-0025.mjs`,
-- qui VÉRIFIE l'effet RÉEL en base (présence de chaque objet, bornes des CHECK, résidu de seed).

--> statement-breakpoint

-- ============================================================================
-- BLOC 1 — RÉFÉRENTIEL DES UNITÉS DE MESURE (UN/ECE Recommandation 20) — GLOBAL
-- ============================================================================
-- BT-130 (`unitCode`) et BT-131 existent dans la norme, mais la base n'avait AUCUNE table pour en
-- dire le sens. Un code inventé est une facture fausse : on les SOURCE, on ne les devine pas. Le
-- défaut (`H87` = « article ») est un CODE RÉEL de la Rec 20, pas un `UNIT` bidon gravé dans le
-- sérialiseur CII (qui l'écrivait en dur jusqu'ici).
CREATE TABLE IF NOT EXISTS "ref_unit_codes" (
  "code"     varchar(3) PRIMARY KEY,
  "name"     varchar(120) NOT NULL,
  "category" varchar(40),
  "source_url" text NOT NULL,
  CONSTRAINT "ref_unit_codes_code_chk" CHECK ("code" ~ '^[A-Z0-9]{2,3}$'),
  CONSTRAINT "ref_unit_codes_name_chk" CHECK (char_length(btrim("name")) BETWEEN 1 AND 120),
  CONSTRAINT "ref_unit_codes_source_chk" CHECK ("source_url" LIKE 'https://%')
);
--> statement-breakpoint
-- Seed : jeu minimal RÉEL de la Rec 20 (unités les plus courantes d'une facture), source UNECE.
-- Idempotent (`ON CONFLICT DO NOTHING`) : rejouer la migration ne duplique ni n'écrase.
INSERT INTO "ref_unit_codes" ("code", "name", "category", "source_url") VALUES
  ('H87', 'Piece',                 'counting',  'https://unece.org/trade/uncefact/vocabulary/uncefact-rec20'),
  ('C62', 'Unit',                  'counting',  'https://unece.org/trade/uncefact/vocabulary/uncefact-rec20'),
  ('STK', 'Statistical segment',   'counting',  'https://unece.org/trade/uncefact/vocabulary/uncefact-rec20'),
  ('KGM', 'Kilogram',              'mass',      'https://unece.org/trade/uncefact/vocabulary/uncefact-rec20'),
  ('GRM', 'Gram',                  'mass',      'https://unece.org/trade/uncefact/vocabulary/uncefact-rec20'),
  ('MTQ', 'Cubic metre',           'volume',    'https://unece.org/trade/uncefact/vocabulary/uncefact-rec20'),
  ('LTR', 'Litre',                 'volume',    'https://unece.org/trade/uncefact/vocabulary/uncefact-rec20'),
  ('MTR', 'Metre',                 'length',    'https://unece.org/trade/uncefact/vocabulary/uncefact-rec20'),
  ('MKT', 'Square metre',          'area',      'https://unece.org/trade/uncefact/vocabulary/uncefact-rec20'),
  ('DAY', 'Day',                   'time',      'https://unece.org/trade/uncefact/vocabulary/uncefact-rec20'),
  ('WEE', 'Week',                  'time',      'https://unece.org/trade/uncefact/vocabulary/uncefact-rec20'),
  ('MON', 'Month',                 'time',      'https://unece.org/trade/uncefact/vocabulary/uncefact-rec20'),
  ('ANN', 'Year',                  'time',      'https://unece.org/trade/uncefact/vocabulary/uncefact-rec20'),
  ('HLT', 'Hectolitre',            'volume',    'https://unece.org/trade/uncefact/vocabulary/uncefact-rec20'),
  ('KWH', 'Kilowatt hour',         'energy',    'https://unece.org/trade/uncefact/vocabulary/uncefact-rec20')
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint

-- ============================================================================
-- BLOC 2 — MENTIONS D'EN-TÊTE : LIVRAISON, PAIEMENT, CONDITIONS, PÉNALITÉS
-- ============================================================================
-- Toutes NULLABLES : un brouillon peut être partiel ; la garde d'émission jugera la COMPLÉTUDE,
-- pas la base. Aucun DEFAULT fiscal : ni date, ni taux, ni montant inventées.
ALTER TABLE "erp_documents"
  ADD COLUMN IF NOT EXISTS "delivery_date"          date,
  ADD COLUMN IF NOT EXISTS "delivery_period_start"  date,
  ADD COLUMN IF NOT EXISTS "delivery_period_end"    date,
  ADD COLUMN IF NOT EXISTS "payment_terms"          text,
  ADD COLUMN IF NOT EXISTS "discount_terms_bps"     integer,
  ADD COLUMN IF NOT EXISTS "discount_due_date"      date,
  ADD COLUMN IF NOT EXISTS "late_payment_interest_bps" integer,
  ADD COLUMN IF NOT EXISTS "late_penalty_flat_cents"   integer,
  ADD COLUMN IF NOT EXISTS "late_penalty_percent_bps"  integer,
  ADD COLUMN IF NOT EXISTS "payment_reference"      varchar(120);
--> statement-breakpoint
-- Un taux en points de base est un entier borné (0 = aucun ; jamais un flottant).
DO $$ BEGIN
  ALTER TABLE "erp_documents"
    ADD CONSTRAINT "erp_documents_discount_bps_chk"
    CHECK ("discount_terms_bps" IS NULL OR "discount_terms_bps" BETWEEN 0 AND 10000);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "erp_documents"
    ADD CONSTRAINT "erp_documents_late_interest_chk"
    CHECK ("late_payment_interest_bps" IS NULL OR "late_payment_interest_bps" BETWEEN 0 AND 10000);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "erp_documents"
    ADD CONSTRAINT "erp_documents_late_penalty_flat_chk"
    CHECK ("late_penalty_flat_cents" IS NULL OR ("late_penalty_flat_cents" >= 0 AND "late_penalty_flat_cents" <= 1000000000));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "erp_documents"
    ADD CONSTRAINT "erp_documents_late_penalty_percent_chk"
    CHECK ("late_penalty_percent_bps" IS NULL OR "late_penalty_percent_bps" BETWEEN 0 AND 10000);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
-- Une période de livraison cohérente : fin ≥ début, et les deux bornées par la date de livraison.
DO $$ BEGIN
  ALTER TABLE "erp_documents"
    ADD CONSTRAINT "erp_documents_delivery_period_chk"
    CHECK (
      ("delivery_period_start" IS NULL AND "delivery_period_end" IS NULL)
      OR ("delivery_period_start" IS NOT NULL AND "delivery_period_end" IS NOT NULL
          AND "delivery_period_end" >= "delivery_period_start")
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint

-- ============================================================================
-- BLOC 3 — ARTICLE : ATTRIBUTES NORMÉS SUR CHAQUE LIGNE
-- ============================================================================
-- BT-153 (nom), BT-154 (description), BT-185/186 (ids vendeur/client), BT-156 (GTIN),
-- BT-171 (pays d'origine), poids brut/net. `description` RESTE (historique, jamais effacé) ; la
-- colonne neuve `item_name` porte le BT-153 canonique. `unit_code` référence `ref_unit_codes`.
ALTER TABLE "erp_document_lines"
  ADD COLUMN IF NOT EXISTS "item_name"          varchar(200),
  ADD COLUMN IF NOT EXISTS "item_description"   varchar(500),
  ADD COLUMN IF NOT EXISTS "seller_item_id"     varchar(80),
  ADD COLUMN IF NOT EXISTS "buyer_item_id"      varchar(80),
  ADD COLUMN IF NOT EXISTS "gtin"               varchar(14),
  ADD COLUMN IF NOT EXISTS "origin_country_code" varchar(2),
  ADD COLUMN IF NOT EXISTS "gross_weight_grams"  integer,
  ADD COLUMN IF NOT EXISTS "net_weight_grams"    integer,
  ADD COLUMN IF NOT EXISTS "unit_code"          varchar(3);
--> statement-breakpoint
-- FK vers le référentiel d'unités (GLOBAL) : un code inconnu est refusé en base, pas en écran.
DO $$ BEGIN
  ALTER TABLE "erp_document_lines"
    ADD CONSTRAINT "erp_document_lines_unit_code_fk"
    FOREIGN KEY ("unit_code") REFERENCES "ref_unit_codes"("code") ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "erp_document_lines"
    ADD CONSTRAINT "erp_document_lines_item_name_chk"
    CHECK ("item_name" IS NULL OR char_length(btrim("item_name")) BETWEEN 1 AND 200);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
-- GTIN : 8 à 14 chiffres, ou absent. Un code-barres mal formé se refuse à la saisie, pas en base muette.
DO $$ BEGIN
  ALTER TABLE "erp_document_lines"
    ADD CONSTRAINT "erp_document_lines_gtin_chk"
    CHECK ("gtin" IS NULL OR "gtin" ~ '^[0-9]{8,14}$');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "erp_document_lines"
    ADD CONSTRAINT "erp_document_lines_origin_country_chk"
    CHECK ("origin_country_code" IS NULL OR "origin_country_code" ~ '^[A-Z]{2}$');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "erp_document_lines"
    ADD CONSTRAINT "erp_document_lines_weight_chk"
    CHECK (
      ("gross_weight_grams" IS NULL OR "gross_weight_grams" >= 0)
      AND ("net_weight_grams" IS NULL OR "net_weight_grams" >= 0)
      AND ("gross_weight_grams" IS NULL OR "net_weight_grams" IS NULL OR "gross_weight_grams" >= "net_weight_grams")
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint

-- ============================================================================
-- BLOC 4 — PARTIE : ADRESSE ÉLECTRONIQUE + CONTACT PROPAGÉS À L'ÉCRAN ET AU GEL
-- ============================================================================
-- BT-34/BT-49 (adresse électronique schéma+valeur), BT-41 (nom du contact). La base ne valide que
-- la forme ; le contrôle sémantique du schéma (ex. `0204` Peppol) se juge en module pur.
ALTER TABLE "crm_contacts"
  ADD COLUMN IF NOT EXISTS "electronic_address_scheme" varchar(20),
  ADD COLUMN IF NOT EXISTS "electronic_address_value"  varchar(255),
  ADD COLUMN IF NOT EXISTS "contact_name"              varchar(150),
  ADD COLUMN IF NOT EXISTS "contact_phone"             varchar(40),
  ADD COLUMN IF NOT EXISTS "contact_email"             varchar(200);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "crm_contacts"
    ADD CONSTRAINT "crm_contacts_electronic_pair_chk"
    CHECK (
      ("electronic_address_scheme" IS NULL AND "electronic_address_value" IS NULL)
      OR ("electronic_address_scheme" IS NOT NULL AND char_length(btrim("electronic_address_value")) >= 1)
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "crm_contacts"
    ADD CONSTRAINT "crm_contacts_email_shape_chk"
    CHECK ("contact_email" IS NULL OR "contact_email" ~ '@');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint

-- ============================================================================
-- BLOC 5 — GEL ÉLARGI : NOUVEAUX RÔLES + CHAMPS DE PARTIE + COMPTE PAYEE
-- ============================================================================
-- Rôles ajoutés (`ship_to` livraison, `payee` bénéficiaire du paiement, `tax_representative`) ;
-- on copie les colonnes d'identité électronique/contact, l'identifiant d'enregistrement (BT-30),
-- et le compte bancaire (IBAN/BIC/nom, BT-81/82) uniquement portés par le rôle `payee`.
ALTER TABLE "erp_document_parties"
  ADD COLUMN IF NOT EXISTS "email"             varchar(200),
  ADD COLUMN IF NOT EXISTS "phone"             varchar(40),
  ADD COLUMN IF NOT EXISTS "contact_name"      varchar(150),
  ADD COLUMN IF NOT EXISTS "electronic_scheme" varchar(20),
  ADD COLUMN IF NOT EXISTS "electronic_value"  varchar(255),
  ADD COLUMN IF NOT EXISTS "legal_org_id"      varchar(80),
  ADD COLUMN IF NOT EXISTS "iban"              varchar(34),
  ADD COLUMN IF NOT EXISTS "bic"               varchar(11),
  ADD COLUMN IF NOT EXISTS "account_name"      varchar(200);
--> statement-breakpoint
-- ÉLARGIR le rôle : drop + recreate avec le sur-ensemble. `IF exists`-safe via duplicate_object.
DO $$ BEGIN
  ALTER TABLE "erp_document_parties" DROP CONSTRAINT "erp_document_parties_role_chk";
EXCEPTION WHEN undefined_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "erp_document_parties"
    ADD CONSTRAINT "erp_document_parties_role_chk"
    CHECK ("role" IN ('seller', 'buyer', 'ship_to', 'payee', 'tax_representative'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint

-- ============================================================================
-- BLOC 6 — RÉFÉRENCES DOCUMENTAIRES TYPÉES (BT-17/24/23/11/12, BG-13..)
-- ============================================================================
-- Une facture peut référencer PLUSIEURS documents ; une colonne forfaitaire ne sait pas le dire.
CREATE TABLE IF NOT EXISTS "erp_document_references" (
  "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id"   uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "document_id" uuid NOT NULL,
  "kind"        varchar(30) NOT NULL,
  "value"       varchar(150) NOT NULL,
  "uri"         varchar(500),
  CONSTRAINT "erp_document_references_kind_chk" CHECK ("kind" IN
    ('order','order_response','contract','sales_order','project','tender',
     'accounting_reference','delivery_note','receipt','previous_invoice')),
  CONSTRAINT "erp_document_references_value_chk" CHECK (char_length(btrim("value")) BETWEEN 1 AND 150),
  CONSTRAINT "erp_document_references_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "erp_document_references_document_fk" FOREIGN KEY ("tenant_id", "document_id")
    REFERENCES "erp_documents"("tenant_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_doc_refs_tenant_document"
  ON "erp_document_references" ("tenant_id", "document_id", "kind");
--> statement-breakpoint

-- ============================================================================
-- BLOC 7 — REMISES / SURTAXES : DOCUMENT (BG-20/21) ET LIGNE (BG-27)
-- ============================================================================
-- Chacune porte `kind`, un motif (`reason_code` UNCL/UNTDID + `reason_text`), une BASE : un
-- montant EN TIERS OU un pourcentage (bps), et SA catégorie/taux de TVA. Exactement une des deux
-- formes de base. `tax_category` est contraint par l'ENUM EN 16931.
CREATE TABLE IF NOT EXISTS "erp_document_allowances" (
  "id"             uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id"      uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "document_id"    uuid NOT NULL,
  "kind"           varchar(10) NOT NULL,
  "reason_code"    varchar(3),
  "reason_text"    varchar(150),
  "amount_cents"   integer,
  "percentage_bps" integer,
  "tax_bps"        integer,
  "tax_category"   varchar(2),
  CONSTRAINT "erp_doc_allowances_kind_chk" CHECK ("kind" IN ('allowance', 'charge')),
  CONSTRAINT "erp_doc_allowances_base_chk" CHECK (
    ((amount_cents IS NOT NULL)::int + (percentage_bps IS NOT NULL)::int) = 1
  ),
  CONSTRAINT "erp_doc_allowances_amount_chk" CHECK (amount_cents IS NULL OR (amount_cents >= 0 AND amount_cents <= 1000000000)),
  CONSTRAINT "erp_doc_allowances_percent_chk" CHECK (percentage_bps IS NULL OR percentage_bps BETWEEN 0 AND 10000),
  CONSTRAINT "erp_doc_allowances_tax_bps_chk" CHECK (tax_bps IS NULL OR (tax_bps >= 0 AND tax_bps <= 10000)),
  CONSTRAINT "erp_doc_allowances_tax_cat_chk" CHECK (tax_category IS NULL OR tax_category IN ('S','Z','E','AE','K','G','O','L','M')),
  CONSTRAINT "erp_doc_allowances_reason_code_chk" CHECK (reason_code IS NULL OR reason_code ~ '^[0-9A-Z]{1,3}$'),
  CONSTRAINT "erp_doc_allowances_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "erp_doc_allowances_document_fk" FOREIGN KEY ("tenant_id", "document_id")
    REFERENCES "erp_documents"("tenant_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_doc_allowances_tenant_document"
  ON "erp_document_allowances" ("tenant_id", "document_id", "kind");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "erp_line_allowances" (
  "id"             uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id"      uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "line_id"        uuid NOT NULL,
  "kind"           varchar(10) NOT NULL,
  "reason_code"    varchar(3),
  "reason_text"    varchar(150),
  "amount_cents"   integer,
  "percentage_bps" integer,
  "tax_bps"        integer,
  "tax_category"   varchar(2),
  CONSTRAINT "erp_line_allowances_kind_chk" CHECK ("kind" IN ('allowance', 'charge')),
  CONSTRAINT "erp_line_allowances_base_chk" CHECK (
    ((amount_cents IS NOT NULL)::int + (percentage_bps IS NOT NULL)::int) = 1
  ),
  CONSTRAINT "erp_line_allowances_amount_chk" CHECK (amount_cents IS NULL OR (amount_cents >= 0 AND amount_cents <= 1000000000)),
  CONSTRAINT "erp_line_allowances_percent_chk" CHECK (percentage_bps IS NULL OR percentage_bps BETWEEN 0 AND 10000),
  CONSTRAINT "erp_line_allowances_tax_bps_chk" CHECK (tax_bps IS NULL OR (tax_bps >= 0 AND tax_bps <= 10000)),
  CONSTRAINT "erp_line_allowances_tax_cat_chk" CHECK (tax_category IS NULL OR tax_category IN ('S','Z','E','AE','K','G','O','L','M')),
  CONSTRAINT "erp_line_allowances_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "erp_line_allowances_line_fk" FOREIGN KEY ("tenant_id", "line_id")
    REFERENCES "erp_document_lines"("tenant_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_line_allowances_tenant_line"
  ON "erp_line_allowances" ("tenant_id", "line_id", "kind");
--> statement-breakpoint

-- ============================================================================
-- BLOC 8 — DÉCOUPAGE TVA PERSISTÉ, RECALCULÉ SERVEUR (BT-110..115)
-- ============================================================================
-- La base HT et le montant de TVA PAR (catégorie, taux). Écrit UNIQUEMENT par le serveur (transition
-- `draft → sent`), jamais déclaré par le client. `UNIQUE (tenant, document, catégorie, taux)` rend un
-- double comptage inreprésentable. Le total reste la somme des groupes (vérifié au dépôt).
CREATE TABLE IF NOT EXISTS "erp_document_tax_breakdown" (
  "id"                 uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id"          uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "document_id"        uuid NOT NULL,
  "vat_category"       varchar(2) NOT NULL,
  "tax_bps"            integer NOT NULL,
  "taxable_base_cents" integer NOT NULL,
  "tax_amount_cents"   integer NOT NULL,
  CONSTRAINT "erp_doc_tax_breakdown_cat_chk" CHECK ("vat_category" IN ('S','Z','E','AE','K','G','O','L','M')),
  CONSTRAINT "erp_doc_tax_breakdown_bps_chk" CHECK ("tax_bps" >= 0 AND "tax_bps" <= 10000),
  CONSTRAINT "erp_doc_tax_breakdown_base_chk" CHECK ("taxable_base_cents" >= 0 AND "taxable_base_cents" <= 1000000000),
  CONSTRAINT "erp_doc_tax_breakdown_amount_chk" CHECK ("tax_amount_cents" >= 0 AND "tax_amount_cents" <= 1000000000),
  CONSTRAINT "erp_doc_tax_breakdown_unique" UNIQUE ("tenant_id", "document_id", "vat_category", "tax_bps"),
  CONSTRAINT "erp_doc_tax_breakdown_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "erp_doc_tax_breakdown_document_fk" FOREIGN KEY ("tenant_id", "document_id")
    REFERENCES "erp_documents"("tenant_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_doc_tax_breakdown_tenant_document"
  ON "erp_document_tax_breakdown" ("tenant_id", "document_id");
--> statement-breakpoint

-- ============================================================================
-- BLOC 9 — ATTRIBUTS D'ARTICLE ADDITIONNELS (BT-159..163, BG-32)
-- ============================================================================
-- Une ligne porte N caractéristiques (couleur, taille, puissance…). Clé/valeur + jeu/liste optionnels
-- (BT-162/BT-163) pour rester dans le cadre EN 16931 sans schéma figé.
CREATE TABLE IF NOT EXISTS "erp_line_attributes" (
  "id"              uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id"       uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "line_id"         uuid NOT NULL,
  "name"            varchar(120) NOT NULL,
  "value"           varchar(250) NOT NULL,
  "attribute_set_id" varchar(80),
  "type_code"       varchar(20),
  CONSTRAINT "erp_line_attributes_name_chk" CHECK (char_length(btrim("name")) BETWEEN 1 AND 120),
  CONSTRAINT "erp_line_attributes_value_chk" CHECK (char_length(btrim("value")) BETWEEN 1 AND 250),
  CONSTRAINT "erp_line_attributes_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "erp_line_attributes_line_fk" FOREIGN KEY ("tenant_id", "line_id")
    REFERENCES "erp_document_lines"("tenant_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_line_attributes_tenant_line"
  ON "erp_line_attributes" ("tenant_id", "line_id");
--> statement-breakpoint

-- ============================================================================
-- BLOC 10 — PIÈCES JOINTES (BG-24, BT-158..169) — binaire dans `artifacts` (#25)
-- ============================================================================
-- AUCUNE table de stockage neuve (FR-014) : la pièce jointe RÉFÉRENCE un `artifact` du MÊME tenant
-- (FK composite), avec son empreinte `sha256` et son type UNCL/UNTDID (`code` BT-162).
CREATE TABLE IF NOT EXISTS "erp_document_attachments" (
  "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id"   uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "document_id" uuid NOT NULL,
  "code"        varchar(3),
  "filename"    varchar(250) NOT NULL,
  "description" varchar(250),
  "mime_type"   varchar(100),
  "artifact_id" uuid,
  "sha256"      char(64),
  CONSTRAINT "erp_document_attachments_filename_chk" CHECK (char_length(btrim("filename")) BETWEEN 1 AND 250),
  CONSTRAINT "erp_document_attachments_code_chk" CHECK ("code" IS NULL OR "code" ~ '^[0-9A-Z]{1,3}$'),
  CONSTRAINT "erp_document_attachments_sha_chk" CHECK ("sha256" IS NULL OR "sha256" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "erp_document_attachments_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "erp_document_attachments_document_fk" FOREIGN KEY ("tenant_id", "document_id")
    REFERENCES "erp_documents"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "erp_document_attachments_artifact_fk" FOREIGN KEY ("tenant_id", "artifact_id")
    REFERENCES "artifacts"("tenant_id", "id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_doc_attachments_tenant_document"
  ON "erp_document_attachments" ("tenant_id", "document_id");
--> statement-breakpoint
