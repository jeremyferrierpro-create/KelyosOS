-- 0020 — RÉVEIL BORNÉ (feature 021 / P056) : la table des notifications gouvernées.
--
-- Contexte mesuré au 29/10/2026 : le catalogue déclare `#27 notification-event` et
-- `#8 proactive-engine` en `PLANNED` / `MISSING`, et l'inventaire des preuves
-- (`scripts/audit-catalogue-evidence.ts`) compte ces deux moteurs comme les SEULS encore
-- « SANS preuve exacte ». Mesure du terrain avant écriture : **0** table de notification sur
-- les 28 `pgTable(` de `src/lib/db/schema.ts`, **0** scheduler serveur (les 6 `setInterval(`
-- du dépôt sont tous côté client), et un centre de notifications (`Notifications.tsx` +
-- `useOS.notify`) purement mémoire — `persist.partialize` ne conserve que `settings`, donc
-- rien de ce qui « remonte » ne survit à un rafraîchissement d'écran.
--
-- CE QUE CETTE MIGRATION NE FAIT PAS, délibérément :
--   * elle n'ajoute AUCUNE colonne métier. Les échéances et les blocages vivent déjà là
--     (`erp_documents.due_on`, `prd_deliverables.due_on`/`state`, `crm_deals.expected_close_date`,
--     `kernel_missions.state`, `kernel_mission_approvals.status`/`expires_at`,
--     `kernel_orchestrated_missions.state`) et se lisent par les dépôts gouvernés existants ;
--   * elle ne stocke AUCUN retard. `as_of` date le jugement, le chiffre s'obtient à la
--     lecture par `erp/schedule.ts` — règle déjà écrite et prouvée en 018 : une valeur
--     temporelle stockée ment dès le lendemain.
-- La table persiste donc UNE seule chose : **le fait d'avoir signalé**, à qui, et ce que
-- l'humain en a fait (lu / écarté / révoqué).
--
-- RÈGLES RESPECTÉES :
--   * ADDITIF : une table nouvelle, CINQ index (un unique cible sur `kernel_principals`, un
--     unique PARTIEL de déduplication, trois index de lecture), deux grants additifs. Aucun
--     objet existant modifié ni supprimé ; `drizzle/meta/_journal.json` n'est pas touché ;
--   * IDEMPOTENT : rejouable sans effet de bord (`IF NOT EXISTS` partout) ;
--   * isolation par tenant sans exception : `tenant_id NOT NULL`, et toute lecture/écriture
--     passe le tenant en premier paramètre ;
--   * aucune donnée sensible dans un libellé : la base borne la taille du titre et du corps,
--     le module PUR décide qu'on n'y met ni montant, ni adresse, ni clé.

-- DÉDUPLICATION, ET SON MESUREMENT. `dedupe_key` rend un scan idempotent : deux scans sur le
-- même état ne créent qu'une alerte. Mais une contrainte `UNIQUE (tenant_id, dedupe_key)`
-- TOTALE aurait un défaut réel : une alerte **révoquée** (objet soldé, puis ré-ouvert)
-- bloquerait à jamais la re-création du signal sur la même clé — une révocation est une fin,
-- pas une interdiction perpétuelle. L'index unique est donc **PARTIEL** (`WHERE revoked_at IS
-- NULL`) : il garantit l'unicité des alertes VIVANTES et libère la clé quand l'alerte est
-- éteinte. Une ligne révoquée reste en base avec ses horodatages — rien n'est effacé.
--
-- ET LA MESURE QUI A CORRIGÉ L'ÉCRITURE : cette unicité partielle n'est PAS exprimable par une
-- `CONSTRAINT … UNIQUE (…) WHERE …` dans le corps de la table. Posée telle quelle sur le
-- cluster, la base répond `42601 syntax error at or near "WHERE"` (position 3958 de la
-- première tentative, consignée ici parce qu'elle est la leçon) : un prédicat partiel
-- n'existe que sur un INDEX unique, pas sur une contrainte. L'objet est donc créé en
-- `CREATE UNIQUE INDEX … WHERE` juste après la table, et c'est bien lui qui sert d'arbiter au
-- `ON CONFLICT (tenant_id, dedupe_key) WHERE revoked_at IS NULL DO NOTHING` du dépôt.
--> statement-breakpoint
-- CIBLE DE CLÉ COMPOSITE, posée AVANT la table qui s'y référence (même motif qu'en 0019 pour
-- `kernel_projects` et `artifacts`) : la clé primaire de `kernel_principals` est mono-colonne,
-- et PostgreSQL refuse une FK composite sur une cible non couverte par un index unique. Sans
-- lui, « le destinataire est un principal DE CE tenant » ne serait qu'une convention du code.
-- Un index est un objet NOUVEAU : il ne change ni colonne, ni contrainte, ni ligne.
CREATE UNIQUE INDEX IF NOT EXISTS "kernel_principals_tenant_id_unique"
  ON "kernel_principals" ("tenant_id", "id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "kernel_notifications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  -- Destinataire RÉSOLU SERVEUR (principal de la session), jamais fourni par le client. Sa
  -- propriété de ligne est TENUE EN BASE par `kernel_notifications_principal_fk` ci-dessous :
  -- notifier le principal d'un voisin y devient inreprésentable. Pas de `REFERENCES` mono-
  -- colonne ici : la promesse composite ci-dessous la rend caduque, et deux FK sur la même
  -- colonne sont deux chemins de suppression — donc deux occasions de se contredire.
  "principal_id" uuid NOT NULL,
  "kind" varchar(40) NOT NULL,
  "dedupe_key" varchar(160) NOT NULL,
  "title" varchar(200) NOT NULL,
  "body" text,
  "severity" varchar(10) DEFAULT 'info' NOT NULL,
  "entity_kind" varchar(20) NOT NULL,
  -- L'objet signalé, SANS clé étrangère : six natures différentes (document, livrable,
  -- mission, approbation, mission orchestrée, affaire) ne peuvent pas partager une cible.
  -- C'est le scan suivant qui juge la disparition de la ligne et pose `revoked_at`.
  "entity_id" uuid NOT NULL,
  -- Deep-link optionnel vers l'espace de travail. NULLABLE, et c'est LA raison pour laquelle
  -- l'action de suppression est précisée COLONNE PAR COLONNE ci-dessous.
  "project_id" uuid,
  -- Le JOUR sur lequel le retard a été jugé. Un chiffre dérivé se date, sinon il se relit faux.
  "as_of" date NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "read_at" timestamp with time zone,
  "dismissed_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  -- Liste fermée, DUO avec `src/lib/notifications/limits.ts` : la base refuse un `kind` que
  -- le code ne connaît pas, et `scripts/apply-0020.mjs` compare les deux listes RÉELLEMENT.
  CONSTRAINT "kernel_notifications_kind_chk" CHECK (
    "kind" IN (
      'invoice_overdue', 'invoice_due_soon',
      'deliverable_overdue', 'deliverable_due_soon', 'deliverable_blocked',
      'approval_pending', 'approval_expiring', 'mission_awaiting_approval',
      'orchestrated_blocked', 'orchestrated_timed_out',
      'deal_expected_close'
    )
  ),
  CONSTRAINT "kernel_notifications_severity_chk" CHECK ("severity" IN ('info', 'warning', 'urgent')),
  CONSTRAINT "kernel_notifications_entity_kind_chk" CHECK (
    "entity_kind" IN ('document', 'deliverable', 'mission', 'approval', 'orchestrated', 'deal')
  ),
  CONSTRAINT "kernel_notifications_title_chk" CHECK (char_length("title") BETWEEN 1 AND 200),
  -- Le corps reste court : une notification est un relevé qui mène à la source, pas une copie
  -- de la source. 500 caractères bornent aussi le risque de faire traîner une donnée métier.
  CONSTRAINT "kernel_notifications_body_chk" CHECK ("body" IS NULL OR char_length("body") BETWEEN 1 AND 500),
  -- Un cycle n'a de sens qu'horodaté : une alerte « révoquée » sans horodatage de cessation
  -- serait une affirmation gratuite. Et un écartement qui PRÉCÈDE la première lecture dit que
  -- l'alerte a été jugée sans avoir été lue — licite (balayage), mais jamais l'inverse : une
  -- « lecture » postérieure à l'écartement reconstituerait un récit faux du geste humain.
  CONSTRAINT "kernel_notifications_cycle_chk" CHECK (
    "dismissed_at" IS NULL OR "read_at" IS NULL OR "dismissed_at" >= "read_at"
  ),
  CONSTRAINT "kernel_notifications_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  -- Le destinataire appartient au MÊME tenant que l'alerte, ou la ligne n'existe pas.
  CONSTRAINT "kernel_notifications_principal_fk" FOREIGN KEY ("tenant_id", "principal_id")
    REFERENCES "kernel_principals"("tenant_id", "id") ON DELETE CASCADE,
  -- Cible de la clé composite : index `kernel_projects_tenant_id_unique` posé par 0019.
  -- `ON DELETE SET NULL (project_id)` — PAS `SET NULL` brut. Mesuré sur le cluster (PostgreSQL
  -- 18.6) : l'action non qualifiée cherche à mettre NULL sur TOUTES les colonnes références,
  -- y compris `tenant_id` qui est NOT NULL, et fait ÉCHOUER la suppression de l'espace avec
  -- `23502 null value in column "tenant_id" violates not-null constraint` — une migration de
  -- lecture qui casserait une capacité déjà `PROVEN-LIVE` (P049). L'action par colonne ne
  -- nullifie que le lien profond et laisse la ligne dans son tenant.
  CONSTRAINT "kernel_notifications_project_fk" FOREIGN KEY ("tenant_id", "project_id")
    REFERENCES "kernel_projects"("tenant_id", "id") ON DELETE SET NULL ("project_id")
);
--> statement-breakpoint
-- LA promesse du réveil borné : une seule alerte VIVANTE par clé et par tenant (voir la note
-- de mesure ci-dessus : contrainte partielle impossible, index unique partiel uniquement).
CREATE UNIQUE INDEX IF NOT EXISTS "kernel_notifications_dedupe_active_unique"
  ON "kernel_notifications" ("tenant_id", "dedupe_key")
  WHERE "revoked_at" IS NULL;
--> statement-breakpoint
-- Liste du centre : les alertes les plus récentes d'abord, dans CE tenant.
CREATE INDEX IF NOT EXISTS "idx_kernel_notifications_tenant_created"
  ON "kernel_notifications" ("tenant_id", "created_at" DESC);
--> statement-breakpoint
-- Le scan qui juge « quoi révoquer » et l'écran qui cache ce qui est traité lisent par
-- (tenant, principal, lecture). Index PARTIEL sur les alertes non révoquées : une alerte
-- éteinte ne se relit jamais pour être jugée de nouveau.
CREATE INDEX IF NOT EXISTS "idx_kernel_notifications_tenant_principal_active"
  ON "kernel_notifications" ("tenant_id", "principal_id", "read_at")
  WHERE "revoked_at" IS NULL;
--> statement-breakpoint
-- Judication par objet signalé (révocation, redite) : la clé de déduplication porte l'objet,
-- mais la relecture d'un objet précis se fait par son identifiant.
CREATE INDEX IF NOT EXISTS "idx_kernel_notifications_tenant_entity"
  ON "kernel_notifications" ("tenant_id", "entity_kind", "entity_id");
--> statement-breakpoint
-- Portées réelles `notification:read` / `notification:write`, accordées aux principaux qui
-- portent déjà `mission:read` : le réveil ne signale QUE ce que le noyau écrit déjà
-- (missions, approbations, orchestrées) et n'ouvre AUCUN domaine métier — les portées `erp:*`,
-- `production:*`, `crm:*` restent la seule clé de lecture de leurs sources (FR-011, décision 4).
-- Idempotent et strictement additif (jamais de retrait).
UPDATE "kernel_principals"
SET "scopes" = array_append("scopes", 'notification:read')
WHERE "scopes" @> ARRAY['mission:read']::text[]
  AND NOT ("scopes" @> ARRAY['notification:read']::text[]);
--> statement-breakpoint
UPDATE "kernel_principals"
SET "scopes" = array_append("scopes", 'notification:write')
WHERE "scopes" @> ARRAY['mission:write']::text[]
  AND NOT ("scopes" @> ARRAY['notification:write']::text[]);
