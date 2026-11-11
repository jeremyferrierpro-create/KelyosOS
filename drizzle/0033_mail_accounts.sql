-- 0033 — COMPTES DE MESSAGERIE DU TENANT (geste F du 08/11/2026, moteur `#18`)
--
-- Migration ADDITIVE et réversible : une seule table nouvelle, aucune colonne touchée ailleurs.
-- Ce qu'elle porte : une boîte connectée par ligne, son refresh token CHIFFRÉ (AES-256-GCM côté
-- application), les scopes réellement accordés, et l'état d'authentification mesuré.
--
-- Ce qu'elle NE porte PAS, et c'est le contrat : aucun mot de passe, aucun jeton en clair, aucun
-- secret lisible. `refresh_token_enc` n'est jamais rendu par une lecture d'écran — la vue
-- applicative (`MailAccountView`) ne le contient pas.
--
-- Deux invariants sont tenus EN BASE, pas seulement en code :
--   1. `provider` est une liste fermée (`gmail` aujourd'hui) — un fournisseur non déclaré n'entre pas ;
--   2. au plus UNE boîte par défaut par tenant (index unique partiel) — deux « défauts » rendraient
--      la voix ambiguë, donc l'index le rend irreprésentable.

CREATE TABLE IF NOT EXISTS kernel_mail_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES kernel_tenants(id) ON DELETE CASCADE,
  provider varchar(20) NOT NULL DEFAULT 'gmail',
  email varchar(320) NOT NULL,
  label varchar(60),
  refresh_token_enc text NOT NULL,
  scopes text NOT NULL DEFAULT '',
  is_default boolean NOT NULL DEFAULT false,
  disabled_at timestamptz,
  last_auth_error text,
  connected_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT kernel_mail_accounts_provider_chk CHECK (provider IN ('gmail')),
  CONSTRAINT kernel_mail_accounts_email_len_chk CHECK (char_length(email) BETWEEN 3 AND 320),
  CONSTRAINT kernel_mail_accounts_token_present_chk CHECK (char_length(refresh_token_enc) > 0)
);

-- Une boîte = une ligne par tenant : reconnecter la même adresse MET À JOUR, elle ne duplique pas.
CREATE UNIQUE INDEX IF NOT EXISTS kernel_mail_accounts_tenant_email_uq
  ON kernel_mail_accounts (tenant_id, email);

CREATE INDEX IF NOT EXISTS kernel_mail_accounts_tenant_idx
  ON kernel_mail_accounts (tenant_id);

-- Une seule boîte par défaut par tenant. Index PARTIEL : la forme que drizzle-orm ne sait pas exprimer.
CREATE UNIQUE INDEX IF NOT EXISTS kernel_mail_accounts_one_default_uq
  ON kernel_mail_accounts (tenant_id)
  WHERE is_default;
