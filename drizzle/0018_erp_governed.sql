-- 0018 — ERP GOUVERNÉ (feature 018 / P053) : devis, factures, lignes, encaissements.
--
-- Contexte mesuré au 29/10/2026 : le catalogue déclare le moteur #15 « ERP Engine »
-- PLANNED / NOT_PROVEN avec `evidence: []` depuis la récitation de G1 — les preuves
-- d'inventaire du 28/10 (`commercial-vertical.ts`, `/api/{invoices,quotes,orders,
-- finance,erp}`) étaient des fantômes. Aucune route `/api/erp/*`, aucune table de
-- commerce. Cette migration ne rebranche donc rien : elle CRÉE, sur le même socle
-- gouverné que 014/015/016/017.
--
-- RÈGLES RESPECTÉES :
--   * ADDITIF : quatre tables nouvelles, aucun objet existant modifié ni supprimé ;
--   * IDEMPOTENT : rejouable sans effet de bord (`IF NOT EXISTS` partout) ;
--   * isolé par tenant sans exception : `tenant_id NOT NULL` sur les quatre tables ;
--   * l'argent est un ENTIER de centimes, jamais un flottant ni un `numeric` (que
--     Drizzle rend en chaîne) ; les quantités un ENTIER de centièmes ;
--   * `drizzle/meta/_journal.json` n'est pas touché : le journal est alimenté par
--     `scripts/apply-0018.mjs`, qui VÉRIFIE l'effet réel en base.
--
-- ISOLATION STRUCTURELLE, PAS SEULEMENT DÉFENSIVE : toute clé étrangère est
-- COMPOSITE `(tenant_id, …)`. Un document rattaché au contact d'un autre tenant, une
-- ligne collée au document d'autrui ou un règlement sur une facture étrangère sont
-- inreprésentables en base — même si le code de l'application se trompait.
--
-- INTÉGRITÉ COMPTABLE, DÉLIBÉRÉE :
--   * `erp_documents.contact_id` → `ON DELETE RESTRICT` : supprimer un contact ne
--     peut pas emporter ses factures. Le dépôt CRM le dit AVANT (409 lisible) ;
--   * `erp_payments.document_id` → `ON DELETE RESTRICT` : une facture encaissée ne
--     disparaît pas silencieusement ;
--   * `erp_documents.source_quote_id` → `ON DELETE SET NULL` : le devis d'origine est
--     une trace, pas une dépendance — le nettoyer n'efface pas la facture émise ;
--   * `CHECK (total_cents = subtotal_cents + tax_cents)` : un document dont le total
--     ne serait pas la somme de ses composantes ne peut pas être écrit ;
--   * le `CHECK` de `line_total_cents` réécrit la règle d'arrondi (demi-supériorité
--     sur `quantité × prix`) côté base : un total de ligne incohérent est impossible.

CREATE TABLE IF NOT EXISTS "erp_documents" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "kernel_project_id" uuid REFERENCES "kernel_projects"("id") ON DELETE SET NULL,
  -- Le contact vient du CRM LIVRÉ (0017) : un document commercial sans client n'est
  -- pas opposable. NOT NULL + RESTRICT, et la FK composite interdit le cross-tenant.
  "contact_id" uuid NOT NULL,
  "kind" varchar(10) NOT NULL,
  -- Numéro attribué par la séquence du tenant (jamais par le client), unique dans
  -- l'espace : le filet est `erp_documents_tenant_number_unique` ci-dessous.
  "number" varchar(40) NOT NULL,
  "status" varchar(20) DEFAULT 'draft' NOT NULL,
  "currency" varchar(3) DEFAULT 'EUR' NOT NULL,
  "issued_on" date NOT NULL,
  -- Une facture sans échéance n'est pas opposable : elle est calculée à l'émission.
  "due_on" date,
  "payment_term_days" integer DEFAULT 30 NOT NULL,
  "source_quote_id" uuid,
  -- Les trois totaux sont RECALCULÉS par le dépôt depuis les lignes ; aucune valeur
  -- transmise par un client n'est lue. Ils sont stockés pour la lecture, pas pour la
  -- décision — la contrainte ci-dessous interdit qu'ils se contredisent.
  "subtotal_cents" integer DEFAULT 0 NOT NULL,
  "tax_cents" integer DEFAULT 0 NOT NULL,
  "total_cents" integer DEFAULT 0 NOT NULL,
  "notes" text,
  "created_by" uuid REFERENCES "kernel_principals"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "erp_documents_kind_chk" CHECK ("kind" IN ('quote', 'invoice')),
  -- Un devis se fait accepter ou refuser ; une facture se paie (état DÉRIVÉ, hors
  -- statut). Autoriser « accepted » sur une facture serait un état mort.
  CONSTRAINT "erp_documents_kind_status_chk" CHECK (
    ("kind" = 'quote' AND "status" IN ('draft', 'sent', 'accepted', 'refused', 'cancelled'))
    OR ("kind" = 'invoice' AND "status" IN ('draft', 'sent', 'cancelled'))
  ),
  CONSTRAINT "erp_documents_currency_chk" CHECK ("currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "erp_documents_number_chk" CHECK ("number" ~ '^(DE|FA)-[0-9]{4}-[0-9]{4,6}$'),
  CONSTRAINT "erp_documents_totals_chk" CHECK (
    "subtotal_cents" >= 0 AND "tax_cents" >= 0 AND "total_cents" >= 0
      AND "total_cents" = "subtotal_cents" + "tax_cents"
  ),
  CONSTRAINT "erp_documents_term_chk" CHECK ("payment_term_days" BETWEEN 0 AND 365),
  CONSTRAINT "erp_documents_dates_chk" CHECK ("due_on" IS NULL OR "due_on" >= "issued_on"),
  -- Cible des clés composites filles : (tenant_id, id) doit être explicitement unique.
  CONSTRAINT "erp_documents_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "erp_documents_contact_fk" FOREIGN KEY ("tenant_id", "contact_id")
    REFERENCES "crm_contacts"("tenant_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "erp_documents_source_quote_fk" FOREIGN KEY ("tenant_id", "source_quote_id")
    REFERENCES "erp_documents"("tenant_id", "id") ON DELETE SET NULL
);
--> statement-breakpoint
-- Un numéro ne se rejoue pas dans un tenant. La séquence est par année et le préfixe
-- par type, donc l'unicité spatiale suffit à couvrir tout le reste — c'est le filet
-- contre deux allocations concurrentes qui se croiraient séparées.
CREATE UNIQUE INDEX IF NOT EXISTS "erp_documents_tenant_number_unique"
  ON "erp_documents" ("tenant_id", "number");
--> statement-breakpoint
-- Un devis ne se convertit qu'une fois : deux factures pour une même acceptation
-- seraient un double-bail, pas un doublon de saisie.
CREATE UNIQUE INDEX IF NOT EXISTS "erp_documents_tenant_source_quote_unique"
  ON "erp_documents" ("tenant_id", "source_quote_id")
  WHERE "source_quote_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_documents_tenant_kind_status"
  ON "erp_documents" ("tenant_id", "kind", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_documents_tenant_issued"
  ON "erp_documents" ("tenant_id", "issued_on");
--> statement-breakpoint
-- Index PARTIEL : le retard ne concerne que les factures émises. Un devis y serait
-- compté comme un impayé inexistant.
CREATE INDEX IF NOT EXISTS "idx_erp_documents_tenant_due_invoices"
  ON "erp_documents" ("tenant_id", "due_on")
  WHERE "kind" = 'invoice';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_documents_tenant_contact"
  ON "erp_documents" ("tenant_id", "contact_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "erp_document_lines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "document_id" uuid NOT NULL,
  "position" integer DEFAULT 1 NOT NULL,
  "description" varchar(500) NOT NULL,
  -- Entier de centièmes : « 1,5 » devient 150. Aucun flottant binaire n'entre dans un
  -- total, ce qui rend la règle d'arrondi écrite et testable plutôt qu'inferée.
  "quantity_hundredths" integer NOT NULL,
  "unit_price_cents" integer NOT NULL,
  -- Taux en points de base : 550 = 5,5 %. Un taux en flottant recréerait exactement le
  -- problème que la monnaie en entiers supprime.
  "tax_bps" integer DEFAULT 2000 NOT NULL,
  "line_total_cents" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "erp_document_lines_description_chk" CHECK (char_length("description") BETWEEN 1 AND 500),
  CONSTRAINT "erp_document_lines_position_chk" CHECK ("position" >= 1),
  -- Une quantité nulle ou négative n'est pas une ligne de document commercial : elle
  -- n'a pas de prix applicable. La remise se note dans la description, pas en quantité.
  CONSTRAINT "erp_document_lines_quantity_chk" CHECK ("quantity_hundredths" > 0),
  CONSTRAINT "erp_document_lines_price_chk" CHECK ("unit_price_cents" >= 0),
  -- Liste AUTORISÉE, pas saisie libre : inventer un taux de TVA en base est un risque
  -- fiscal, pas une liberté de l'opérateur.
  CONSTRAINT "erp_document_lines_tax_chk" CHECK ("tax_bps" IN (0, 550, 1000, 2000)),
  CONSTRAINT "erp_document_lines_total_chk" CHECK ("line_total_cents" >= 0),
  -- Demi-supériorité (`half-up`) sur (quantité × prix) / 100, écrite en arithmétique
  -- entière : la base refuse un total de ligne qui n'appliquerait pas la règle.
  -- Le `::bigint` évite tout débordement par multiplication intermédiaire.
  CONSTRAINT "erp_document_lines_rounding_chk" CHECK (
    "line_total_cents" = FLOOR(("quantity_hundredths"::bigint * "unit_price_cents" + 50) / 100)::integer
  ),
  CONSTRAINT "erp_document_lines_tenant_document_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "erp_document_lines_position_unique" UNIQUE ("tenant_id", "document_id", "position"),
  CONSTRAINT "erp_document_lines_document_fk" FOREIGN KEY ("tenant_id", "document_id")
    REFERENCES "erp_documents"("tenant_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_document_lines_document_position"
  ON "erp_document_lines" ("tenant_id", "document_id", "position");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "erp_payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "document_id" uuid NOT NULL,
  "amount_cents" integer NOT NULL,
  "method" varchar(20) DEFAULT 'transfer' NOT NULL,
  "reference" varchar(120),
  -- La date d'encaissement et non l'horodatage d'écriture : un règlement enregistré
  -- aujourd'hui pour le 28 du mois passé doit se lire à sa date comptable.
  "paid_on" date NOT NULL,
  "created_by" uuid REFERENCES "kernel_principals"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  -- Aucun règlement nul : « payé 0 » est une écriture qui ne règle rien.
  CONSTRAINT "erp_payments_amount_chk" CHECK ("amount_cents" > 0),
  CONSTRAINT "erp_payments_method_chk" CHECK ("method" IN ('card', 'transfer', 'cheque', 'cash', 'other')),
  CONSTRAINT "erp_payments_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "erp_payments_document_fk" FOREIGN KEY ("tenant_id", "document_id")
    REFERENCES "erp_documents"("tenant_id", "id") ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_payments_tenant_document"
  ON "erp_payments" ("tenant_id", "document_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_payments_tenant_paid_on"
  ON "erp_payments" ("tenant_id", "paid_on");
--> statement-breakpoint
-- Séquence de numérotation : PAR TENANT, PAR TYPE, PAR ANNÉE. C'est la règle légale
-- française (`DE-2026-0001`, on reprend à 1 en janvier) et elle rend deux tenants
-- libres de leur propre compteur sans se marcher dessus.
CREATE TABLE IF NOT EXISTS "erp_number_sequences" (
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "kind" varchar(10) NOT NULL,
  "year" integer NOT NULL,
  -- Prochaine valeur à distribuer. L'allocation se fait par un seul `UPSERT … RETURNING`
  -- atomique : deux créations concurrentes ne peuvent pas lire la même valeur.
  "next_value" integer DEFAULT 1 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("tenant_id", "kind", "year"),
  CONSTRAINT "erp_number_sequences_kind_chk" CHECK ("kind" IN ('quote', 'invoice')),
  CONSTRAINT "erp_number_sequences_year_chk" CHECK ("year" BETWEEN 2000 AND 2999),
  CONSTRAINT "erp_number_sequences_value_chk" CHECK ("next_value" >= 1)
);
--> statement-breakpoint
-- Portées réelles `erp:read` / `erp:write`, accordées aux principaux qui détiennent
-- déjà `project:write` : la facturation vit DANS un espace de travail et n'ouvre aucun
-- droit nouveau au-delà du socle. Idempotent et strictement additif (jamais de retrait).
UPDATE "kernel_principals"
SET "scopes" = array_append("scopes", 'erp:read')
WHERE "scopes" @> ARRAY['project:write']::text[]
  AND NOT ("scopes" @> ARRAY['erp:read']::text[]);
--> statement-breakpoint
UPDATE "kernel_principals"
SET "scopes" = array_append("scopes", 'erp:write')
WHERE "scopes" @> ARRAY['project:write']::text[]
  AND NOT ("scopes" @> ARRAY['erp:write']::text[]);
