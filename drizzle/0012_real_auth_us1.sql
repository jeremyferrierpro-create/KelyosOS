-- 0012_real_auth_us1 — Feature 005 (authentification réelle de production), socle US1.
-- ADDITIVE et idempotente (B6 : préparation autorisée, application sur base DEV/TEST uniquement).
-- N'altère AUCUNE donnée existante : nouvelles tables kernel_identities / kernel_credentials,
-- et colonne `status` nullable-with-default sur kernel_principals (défaut 'active' → non destructif
-- pour les principals démo/seed préexistants). Aucun DROP, aucun ALTER destructif, aucun backfill.
-- Le chemin DÉMO (kernel_principals/kernel_sessions + session.ts) reste inchangé.

-- 1) Colonne de statut de compte (additive, défaut 'active' pour préserver l'existant).
ALTER TABLE "kernel_principals" ADD COLUMN IF NOT EXISTS "status" varchar(10) NOT NULL DEFAULT 'active';
--> statement-breakpoint

-- 2) Identité de connexion : e-mail normalisé unique ↔ principal (sépare l'identifiant du principal).
CREATE TABLE IF NOT EXISTS "kernel_identities" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "principal_id" uuid NOT NULL,
  "tenant_id" uuid NOT NULL,
  "email" varchar(320) NOT NULL,
  "email_verified_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint

-- 3) Secret local : hash Argon2id à préfixe versionné, un seul enregistrement actif par principal.
CREATE TABLE IF NOT EXISTS "kernel_credentials" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "principal_id" uuid NOT NULL,
  "password_hash" varchar(255) NOT NULL,
  "params_version" integer NOT NULL DEFAULT 1,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint

-- 4) Contraintes de clés étrangères (ajoutées séparément, idempotentes via exception duplicate_object).
DO $$ BEGIN
  ALTER TABLE "kernel_identities"
    ADD CONSTRAINT "kernel_identities_principal_fk"
    FOREIGN KEY ("principal_id") REFERENCES "public"."kernel_principals"("id")
    ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "kernel_identities"
    ADD CONSTRAINT "kernel_identities_tenant_fk"
    FOREIGN KEY ("tenant_id") REFERENCES "public"."kernel_tenants"("id")
    ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "kernel_credentials"
    ADD CONSTRAINT "kernel_credentials_principal_fk"
    FOREIGN KEY ("principal_id") REFERENCES "public"."kernel_principals"("id")
    ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint

-- 5) Index / unicité.
CREATE UNIQUE INDEX IF NOT EXISTS "uq_kernel_identities_email" ON "kernel_identities" ("email");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_kernel_identities_principal" ON "kernel_identities" ("principal_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_kernel_credentials_principal" ON "kernel_credentials" ("principal_id");
