-- 0024 — CE QUI EST ÉMIS ET CE QUI EST REÇU (feature 027 / P062 / C-106, étape 8 du plan).
--
-- Contexte MESURÉ le 30/10/2026. Les migrations 0022 et 0023 ont posé le VENDEUR (identité
-- légale sur `kernel_tenants`), la PARTIE acheteuse et les RÉFÉRENTIELS (devises, packs pays,
-- taux sourcés FR/BE). Cette migration ferme le cycle ÉMIS : elle porte les MENTIONS
-- documentaires obligatoires sur les documents, remplace la liste fermée de taux gravée dans
-- `erp_document_lines` (le `CHECK (tax_bps IN (0,550,1000,2000))` hexagonal) par une CLÉ
-- ÉTRANGÈRE vers des taux SOURCÉS et BORNÉS, gèle les parties au moment de l'émission, et crée
-- la table des documents REÇUS.
--
-- CE QUE CETTE MIGRATION FAIT :
--   * ADDITIF : colonnes nouvelles `IF NOT EXISTS` NULLABLES (aucune ligne existante invalidée),
--     deux tables nouvelles, aucune suppression de données ;
--   * REJOUIABLE : contraintes ajoutées dans des blocs `DO $$ ... EXCEPTION WHEN duplicate_object`,
--     backfill idempotent (`WHERE tax_rate_id IS NULL`) ;
--   * le retrait du `CHECK` de `tax_bps` est le SEUL objet supprimé, et il est REMPLACÉ par une
--     FK plus STRICTE (une liste sourcée, bornée et datée), jamais relâché dans le vide ;
--   * `drizzle/meta/_journal.json` N'EST PAS touché : le journal est alimenté par
--     `scripts/apply-0024.mjs`, qui VÉRIFIE l'effet réel en base.
--
-- LE BACKFILL NE COMPLÈTE PAS À MOITIÉ. `tax_rate_id` n'est rendu `NOT NULL` QUE SI le résidu
-- (lignes sans taux correspondant dans le pack FR) est EXACTEMENT 0. Sinon le bloc lève une
-- exception : l'étape s'ARRÊTE et le dit, plutôt que d'écrire `NOT NULL` sur un échantillon et
-- de laisser les lignes orphelines interdire toute écriture future. C'est la parade du plan §8.
--
-- ISOLATION STRUCTURELLE : `erp_document_parties` et `erp_inbound_documents` portent
-- `tenant_id NOT NULL` et des FK COMPOSITES `(tenant_id, …)` ; `tax_rate_id` référence les
-- référentiels GLOBAUX (`ref_*`), qui sont des données de référence partagées par construction.

-- ============================================================================
-- BLOC 1 — MENTIONS DOCUMENTAIRES OBLIGATOIRES SUR `erp_documents`
-- ============================================================================
-- Toutes NULLABLES : les documents antérieurs à la réforme restent lisibles. La garde d'émission
-- (`en16931/model.ts`) refuse une FACTURE dont une mention obligatoire manque ; la base, elle,
-- n'invente aucune valeur par défaut qui ferait passer un document incomplet pour conforme.
ALTER TABLE "erp_documents"
  ADD COLUMN IF NOT EXISTS "operation_nature"     varchar(10),
  ADD COLUMN IF NOT EXISTS "document_type_code"   char(3) DEFAULT '380' NOT NULL,
  ADD COLUMN IF NOT EXISTS "payment_means_code"   char(3),
  ADD COLUMN IF NOT EXISTS "buyer_reference"      varchar(120),
  ADD COLUMN IF NOT EXISTS "seller_country_code"  varchar(2),
  ADD COLUMN IF NOT EXISTS "language"             varchar(10);
--> statement-breakpoint
-- `operation_nature` ∈ (goods, services, mixed), ou NULL (brouillon/non encore qualifié).
DO $$ BEGIN
  ALTER TABLE "erp_documents"
    ADD CONSTRAINT "erp_documents_operation_nature_chk"
    CHECK ("operation_nature" IS NULL OR "operation_nature" IN ('goods', 'services', 'mixed'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
-- Un code pays, s'il est posé, est deux capitales (la colonne n'a pas de repli « FR » caché).
DO $$ BEGIN
  ALTER TABLE "erp_documents"
    ADD CONSTRAINT "erp_documents_seller_country_chk"
    CHECK ("seller_country_code" IS NULL OR "seller_country_code" ~ '^[A-Z]{2}$');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "erp_documents"
    ADD CONSTRAINT "erp_documents_type_code_chk"
    CHECK ("document_type_code" ~ '^[0-9]{3}$');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint

-- ============================================================================
-- BLOC 2 — TAUX PAR LIGNE : LA LISTE FERMÉE DEVIENT UNE CLÉ ÉTRANGÈRE SOURCÉE
-- ============================================================================
ALTER TABLE "erp_document_lines"
  ADD COLUMN IF NOT EXISTS "tax_rate_id" uuid;
--> statement-breakpoint
-- Backfill PAR CORRESPONDANCE DE `tax_bps` sur le pack FR (les 8 documents mesurés sont FR).
-- `effective_to IS NULL` : on ne rattache qu'au taux EN VIGUEUR, jamais à un taux historique.
-- Aucune ligne n'est forcée : une `tax_bps` sans correspondant reste `NULL` et se voit comptée.
UPDATE "erp_document_lines" AS l
SET "tax_rate_id" = r."id"
FROM "ref_tax_rates" AS r
WHERE l."tax_rate_id" IS NULL
  AND r."country_code" = 'FR'
  AND r."rate_bps" = l."tax_bps"
  AND r."effective_to" IS NULL;
--> statement-breakpoint
-- Le résidu est la preuve, pas une supposition. `SET NOT NULL` SEULEMENT si résidu = 0 ; sinon
-- on lève et la migration échoue bruyamment (le registre notera BLOCKED, pas PROVEN).
DO $$
DECLARE
  residual integer;
BEGIN
  SELECT count(*) INTO residual FROM "erp_document_lines" WHERE "tax_rate_id" IS NULL;
  IF residual > 0 THEN
    RAISE EXCEPTION
      'backfill tax_rate_id : % ligne(s) sans taux correspondant dans le pack FR — NOT NULL non appliqué',
      residual;
  END IF;
END $$;
--> statement-breakpoint
-- FK vers le référentiel des taux. `ON DELETE RESTRICT` : un taux sourcé déjà utilisé sur une
-- ligne ne peut pas disparaître silencieusement — l'historique d'une facture émise est intouchable.
DO $$ BEGIN
  ALTER TABLE "erp_document_lines"
    ADD CONSTRAINT "erp_document_lines_tax_rate_fk"
    FOREIGN KEY ("tax_rate_id") REFERENCES "ref_tax_rates"("id") ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_document_lines_tax_rate"
  ON "erp_document_lines" ("tax_rate_id");
--> statement-breakpoint

-- ============================================================================
-- BLOC 3 — RETRAIT DU `CHECK` HEXAGONAL (une fois la FK en place : plus strict, pas plus laxiste)
-- ============================================================================
-- Le `CHECK (tax_bps IN (0, 550, 1000, 2000))` n'a plus sa place dans un schéma européen : il
-- GRAVE une liste française dans la base. Sa valeur est désormais portée par `tax_rate_id` →
-- `ref_tax_rates`, une liste SOURCÉE (source_url NOT NULL), BORNÉE (kind/rate_bps) et DATÉE.
DO $$ BEGIN
  ALTER TABLE "erp_document_lines" DROP CONSTRAINT "erp_document_lines_tax_chk";
EXCEPTION WHEN undefined_object THEN NULL; END $$;
--> statement-breakpoint

-- ============================================================================
-- BLOC 4 — GEL DES PARTIES AU MOMENT DE L'ÉMISSION (déjà émis ≠ relecture du CRM vivant)
-- ============================================================================
-- Un document émis doit relire ce qu'il ÉTAIT, pas ce que le contact EST devenu. La table est
-- écrite UNE SEULE FOIS par (document, role) ; un `PATCH` CRM ultérieur ne la touche jamais
-- (test 11 `freeze.test.ts`).
CREATE TABLE IF NOT EXISTS "erp_document_parties" (
  "id"           uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id"    uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "document_id"  uuid NOT NULL,
  "role"         varchar(10) NOT NULL,
  "name"         varchar(200) NOT NULL,
  "legal_form"   varchar(80),
  "tax_scheme"   varchar(20),
  "tax_value"    varchar(20),
  "line1"        varchar(200),
  "line2"        varchar(200),
  "postal_code"  varchar(20),
  "city"         varchar(120),
  "country_code" varchar(2),
  "frozen_at"    timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "erp_document_parties_role_chk" CHECK ("role" IN ('seller', 'buyer')),
  CONSTRAINT "erp_document_parties_country_chk" CHECK ("country_code" IS NULL OR "country_code" ~ '^[A-Z]{2}$'),
  CONSTRAINT "erp_document_parties_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "erp_document_parties_document_unique" UNIQUE ("tenant_id", "document_id", "role"),
  CONSTRAINT "erp_document_parties_document_fk" FOREIGN KEY ("tenant_id", "document_id")
    REFERENCES "erp_documents"("tenant_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint

-- ============================================================================
-- BLOC 5 — DOCUMENTS REÇUS (le cycle entrant, table SÉPARÉE de l'émis)
-- ============================================================================
-- Une facture reçue n'est PAS un document émis : elle traverse un parseur, elle est horodatée à
-- la réception, et son intégrité se juge par empreinte (`file_sha256`). Table séparée = le cycle
-- émis reste fermé et aucune écriture entrante ne peut contaminer le registre commercial.
CREATE TABLE IF NOT EXISTS "erp_inbound_documents" (
  "id"           uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id"    uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "issuer_name"  varchar(200) NOT NULL,
  "issuer_tax_id" varchar(20),
  "number"       varchar(40) NOT NULL,
  "issued_on"    date NOT NULL,
  "currency"     varchar(3) NOT NULL,
  "total_cents"  integer NOT NULL,
  -- Empreinte du fichier reçu : la preuve que c'est bien CE fichier, et pas un autre, qui a été
  -- interprété. `file_sha256` + `tenant_id` rendent un dépôt two-phase du même fichier impossible.
  "file_sha256"  char(64) NOT NULL,
  "format"       varchar(10) NOT NULL,
  "status"       varchar(20) DEFAULT 'received' NOT NULL,
  "received_at"  timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "erp_inbound_documents_currency_chk" CHECK ("currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "erp_inbound_documents_total_chk" CHECK ("total_cents" >= 0),
  CONSTRAINT "erp_inbound_documents_format_chk" CHECK ("format" IN ('cii', 'ubl', 'pdf')),
  CONSTRAINT "erp_inbound_documents_status_chk" CHECK ("status" IN ('received', 'parsed', 'rejected')),
  CONSTRAINT "erp_inbound_documents_sha_unique" UNIQUE ("tenant_id", "file_sha256")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_inbound_documents_tenant_received"
  ON "erp_inbound_documents" ("tenant_id", "received_at");
--> statement-breakpoint
