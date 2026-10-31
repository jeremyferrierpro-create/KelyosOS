-- 0021 — MAIL GOUVERNÉ (feature 022 / P057) : la boîte d'envoi qui refuse au lieu de simuler.
--
-- Contexte mesuré au 29/10/2026 (avant écriture, consigné dans `specs/022-mail-gouverne/spec.md`
-- § 1) : `smtp` = **0** occurrence dans `src/` hors chaînes du catalogue, **aucune** dépendance
-- d'envoi dans `package.json`, **aucune** clé `SMTP*`/`MAIL*` dans l'environnement, et **0** table
-- de boîte d'envoi sur les 29 `pgTable(`. Autrement dit : le moteur `#18` promet « SMTP sending,
-- email parsing, connector management » et ne possède **rien** de tout cela.
--
-- CE QUE CETTE MIGRATION FAIT : elle persiste **la demande d'envoi et la décision humaine** qui
-- l'autorise, et le **refus motivé** quand aucun fournisseur ne peut partir. C'est très exactement
-- ce que le mandat §11.2 demande pour une dépendance indisponible : isoler derrière un contrat,
-- poursuivre les parties implémentables, et nommer le blocage.
--
-- CE QU'ELLE NE FAIT PAS, délibérément :
--   * elle n'ajoute **aucun état `sent` ni `failed`** à la liste fermée. Ces états supposent un
--     fournisseur qui n'existe pas ; les déclarer serait une promesse qu'aucune ligne ne pourrait
--     tenir (§11.3 : « une capacité déclarée n'est pas une capacité livrée »). Le jour où un
--     transport existera, une migration ÉLARGIRA la liste — pas avant ;
--   * elle ne stocke **aucune péremption jugée** : `expires_at` porte la BORNE, le caractère
--     « expiré » se calcule à la lecture (`lib/mail/outbox.ts`), selon la règle écrite en 018/019/021 ;
--   * elle ne touche **aucune** table du domaine commercial : composer un message ne modifie ni le
--     devis, ni le contact, ni la production (FR-016).
--
-- RÈGLES RESPECTÉES :
--   * ADDITIF : une table nouvelle, quatre index, deux portées accordées en `UPDATE` ; aucun objet
--     existant modifié ni supprimé ; `drizzle/meta/_journal.json` n'est pas touché ;
--   * IDEMPOTENT : rejouable sans effet de bord (`IF NOT EXISTS` partout) ;
--   * isolation : `tenant_id NOT NULL`, et toute lecture/écriture passe le tenant en premier paramètre.
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "kernel_mail_outbox" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  -- Auteur de la demande, RÉSOLU SERVEUR (principal de la session), jamais fourni par le client.
  -- Sa propriété de ligne est tenue EN BASE par la FK composite ci-dessous : demander un envoi au
  -- nom du principal d'un voisin y devient inreprésentable.
  "principal_id" uuid NOT NULL,
  -- Le devis dont ce message est issu. NULLABLE et non NOT NULL, pour une raison MESURÉE : la FK
  -- porte `ON DELETE SET NULL (document_id)` (la trace survit à la suppression du devis, forme
  -- prouvée en 0020 sur `kernel_notifications_project_fk`), et une action `SET NULL` sur une
  -- colonne NOT NULL ferait échouer la suppression en `23502` — exactement le défaut D-FK-01
  -- consigné au registre pour 0018/0019. La composition renseigne TOUJOURS la colonne.
  "document_id" uuid,
  "to_email" varchar(320) NOT NULL,
  "to_name" varchar(200),
  "subject" varchar(200) NOT NULL,
  "body_text" text NOT NULL,
  -- Liste fermée, DUO avec `src/lib/mail/limits.ts` : la base refuse un état que le code ne
  -- connaît pas, et `scripts/apply-0021.mjs` compare les deux listes RÉELLEMENT.
  "state" varchar(20) DEFAULT 'approval_required' NOT NULL,
  -- `devis:destinataire` — l'unicité n'est imposée que sur les états VIVANTS (index partiel
  -- ci-dessous) : après un refus, une nouvelle demande sur le même devis est licite. 400 et non 200 :
  -- la clé contient l'adresse (jusqu'à 320 caractères, borne RFC 5321) précédée de l'identifiant du
  -- document ; tronquer la clé créerait des collisions silencieuses entre deux destinataires.
  "dedupe_key" varchar(400) NOT NULL,
  -- Le motif du refus, quand il y en a un. `smtp_not_configured` est le seul code atteignable
  -- aujourd'hui ; il est écrit en base, pas seulement affiché.
  "error_code" varchar(40),
  -- Reste NULL tant qu'aucun fournisseur n'existe : un identifiant de message inventé serait le
  -- mensonge le plus coûteux de ce lot.
  "provider_message_id" varchar(200),
  "attempts" integer DEFAULT 0 NOT NULL,
  -- Borne de la fenêtre de décision. Le verdict « expiré » est DÉRIVÉ (`expires_at` + `now`).
  "expires_at" timestamp with time zone NOT NULL,
  "decided_at" timestamp with time zone,
  "decided_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "kernel_mail_outbox_state_chk" CHECK (
    "state" IN ('approval_required', 'approved', 'rejected', 'blocked')
  ),
  -- Injection d'en-têtes : un CR ou un LF dans l'objet ou l'adresse fabriquerait des en-têtes que
  -- personne n'a écrits. La base le refuse aussi, pas seulement le module PUR.
  CONSTRAINT "kernel_mail_outbox_subject_chk" CHECK (
    char_length("subject") BETWEEN 1 AND 200
    AND "subject" NOT LIKE '%' || chr(10) || '%'
    AND "subject" NOT LIKE '%' || chr(13) || '%'
  ),
  CONSTRAINT "kernel_mail_outbox_to_chk" CHECK (
    char_length("to_email") BETWEEN 3 AND 320
    AND "to_email" NOT LIKE '%' || chr(10) || '%'
    AND "to_email" NOT LIKE '%' || chr(13) || '%'
  ),
  CONSTRAINT "kernel_mail_outbox_to_name_chk" CHECK (
    "to_name" IS NULL OR char_length("to_name") BETWEEN 1 AND 200
  ),
  CONSTRAINT "kernel_mail_outbox_body_chk" CHECK (char_length("body_text") BETWEEN 1 AND 20000),
  CONSTRAINT "kernel_mail_outbox_attempts_chk" CHECK ("attempts" >= 0),
  CONSTRAINT "kernel_mail_outbox_expires_chk" CHECK ("expires_at" > "created_at"),
  -- La décision est TOUT OU RIEN : un `decided_at` sans auteur serait une décision sans
  -- responsable, et un auteur sans date une intention sans acte.
  CONSTRAINT "kernel_mail_outbox_decision_pair_chk" CHECK (
    ("decided_at" IS NULL AND "decided_by" IS NULL)
    OR ("decided_at" IS NOT NULL AND "decided_by" IS NOT NULL)
  ),
  -- L'état et la décision ne peuvent pas se contredire : on ne « bloque » pas un message que
  -- personne n'a approuvé, et une demande encore en attente n'a pas de décision.
  CONSTRAINT "kernel_mail_outbox_decision_state_chk" CHECK (
    ("state" = 'approval_required' AND "decided_at" IS NULL)
    OR ("state" IN ('approved', 'rejected', 'blocked') AND "decided_at" IS NOT NULL)
  ),
  -- Un refus sans motif est une affirmation sans preuve.
  CONSTRAINT "kernel_mail_outbox_error_chk" CHECK (
    ("state" = 'blocked' AND "error_code" IS NOT NULL)
    OR ("state" <> 'blocked' AND "error_code" IS NULL)
  ),
  CONSTRAINT "kernel_mail_outbox_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  -- L'auteur appartient au MÊME tenant que la ligne, ou la ligne n'existe pas.
  CONSTRAINT "kernel_mail_outbox_principal_fk" FOREIGN KEY ("tenant_id", "principal_id")
    REFERENCES "kernel_principals"("tenant_id", "id") ON DELETE CASCADE,
  -- Cible de la clé composite : `erp_documents_tenant_id_unique` (0018). Action QUALIFIÉE par
  -- colonne — voir le commentaire de `document_id` : le `SET NULL` brut casserait la suppression
  -- du devis en `23502` sur `tenant_id`.
  CONSTRAINT "kernel_mail_outbox_document_fk" FOREIGN KEY ("tenant_id", "document_id")
    REFERENCES "erp_documents"("tenant_id", "id") ON DELETE SET NULL ("document_id")
);
--> statement-breakpoint
-- LA promesse anti-doublon : une seule demande VIVANTE par (tenant, devis, destinataire). La clé
-- est LIBÉRÉE dès qu'une décision la sort de la vie de la file (`rejected`, `blocked`) : un refus
-- est une fin, pas une interdiction perpétuelle. Un index unique partiel est le SEUL objet qui
-- accepte un prédicat (mesure 0020 : `CONSTRAINT … UNIQUE … WHERE` répond `42601`).
CREATE UNIQUE INDEX IF NOT EXISTS "kernel_mail_outbox_dedupe_live_unique"
  ON "kernel_mail_outbox" ("tenant_id", "dedupe_key")
  WHERE "state" IN ('approval_required', 'approved');
--> statement-breakpoint
-- File d'attente de l'écran : les demandes les plus récentes d'abord, dans CE tenant.
CREATE INDEX IF NOT EXISTS "idx_kernel_mail_outbox_tenant_created"
  ON "kernel_mail_outbox" ("tenant_id", "created_at" DESC);
--> statement-breakpoint
-- Le filtre par état (ce qui attend une décision, ce qui a été refusé) est le geste principal.
CREATE INDEX IF NOT EXISTS "idx_kernel_mail_outbox_tenant_state"
  ON "kernel_mail_outbox" ("tenant_id", "state", "created_at" DESC);
--> statement-breakpoint
-- Relecture par devis (« ce devis a-t-il déjà été envoyé ? ») et support de la FK composite.
CREATE INDEX IF NOT EXISTS "idx_kernel_mail_outbox_tenant_document"
  ON "kernel_mail_outbox" ("tenant_id", "document_id");
--> statement-breakpoint
-- Portées réelles `mail:read` / `mail:write`, accordées aux principaux qui portent déjà le noyau
-- (et, pour l'écriture, la lecture du domaine commercial : on n'envoie pas un devis qu'on n'a pas
-- le droit de lire). Idempotent et strictement additif (jamais de retrait).
UPDATE "kernel_principals"
SET "scopes" = array_append("scopes", 'mail:read')
WHERE "scopes" @> ARRAY['mission:read']::text[]
  AND NOT ("scopes" @> ARRAY['mail:read']::text[]);
--> statement-breakpoint
UPDATE "kernel_principals"
SET "scopes" = array_append("scopes", 'mail:write')
WHERE "scopes" @> ARRAY['mission:write']::text[]
  AND "scopes" @> ARRAY['erp:read']::text[]
  AND NOT ("scopes" @> ARRAY['mail:write']::text[]);
