-- 0032 — PIPELINE BORNÉ, RELANCES GOUVERNÉES ET ÉCHÉANCIER (feature 044 / P068 / chantier C-123).
--
-- Contexte mesuré (sonde lecture seule `log/v7-probe-pipeline.mjs` → `log/v7-probe-pipeline.log`,
-- `PROBE_EXIT=0`, jouée le 03/11/2026 sur la base de l'atelier) : `crm_followups` **ABSENTE**,
-- `crm_activities` **ABSENTE**, `erp_document_schedules` et `erp_document_installments` **ABSENTES**,
-- **0** table homonyme (recherche sur `followup`, `relance`, `installment`, `schedule`, `échéance`,
-- `term`) ; `erp_documents` **35** colonnes et **une seule** `due_on` ; volumes **0** deals,
-- **0** documents, **0** règlements, **0** notifications. La relance n'existe donc **ni comme donnée,
-- ni comme geste, ni comme écran** — et les **14** occurrences de `relance` dans `src/` sont toutes des
-- **interdictions** écrites. Ce fichier change le **modèle**, pas la **posture**.
--
-- RÈGLES RESPECTÉES :
--   * ADDITIF **SAUF TROIS LIGNES, TROIS NOMMÉES** : deux tables nouvelles, une colonne additive
--     nullable, des index — et trois remplacements de borne, chacun écrit `DROP`/`ADD CONSTRAINT` :
--     `crm_deals_stage_chk` (six étapes → dix), `kernel_notifications_kind_chk` (onze kinds → treize)
--     et `kernel_notifications_entity_kind_chk` (six natures → huit). Les deux derniers viennent de la
--     re-lecture de FR-005 pendant E9/T025 : le troisième écran de 044 **persiste** ses signaux, donc
--     sa borne doit bouger avec son code (garde DUO de la feature 021). Écart **dit**, pas ravalé ;
--     rien d'autre n'est modifié, aucune ligne existante touchée (volumes **0** mesurés partout), aucun
--     `UPDATE`, aucun `DELETE` ;
--   * IDEMPOTENT : `IF NOT EXISTS` partout, et pour toute contrainte posée sur une table existante le
--     patron du dépôt (`DROP CONSTRAINT IF EXISTS` puis `ADD CONSTRAINT`, migrations 0030 et 0031) ;
--   * ISOLÉ PAR TENANT sans exception : `tenant_id NOT NULL`, `UNIQUE (tenant_id, id)` partout où une FK
--     composite pointe, FK composites `(tenant_id, …)` — une relance ne peut pas s'accrocher à l'affaire
--     d'un autre tenant, même si le code se trompait (patron 0019/0031) ;
--   * MONNAIE : `amount_cents` **entier** et `share_bps` **entier**, conventions mesurées (0018, 0031) ;
--   * INVERSION DE DÉPENDANCE COUPÉE (décision D-6) : `0032` **ne référence pas** `erp_payment_terms`
--     (table de `0031`, non appliquée à ce jour). La provenance d'une échéance est une **trace**
--     (`source_terms_code`, sans FK), exactement comme `erp_document_lines.service_id` chez `C-122`.
--     Le `CREATE UNIQUE INDEX` sur `crm_deals (tenant_id, id)` est **rejoué** ici sous le **même nom**
--     que `0031:54` : les deux fichiers deviennent indépendants de l'ordre, et aucun acte ne conditionne
--     l'autre en silence.
--
-- CE QUE CE FICHIER NE STOCKE **PAS**, ET C'EST VOLONTAIRE. Le règlement d'une échéance et son retard ne
-- sont **pas** des colonnes : `src/lib/erp/schedule.ts` (feature 018) a déjà édicté la règle — « Les
-- stocker produirait une écriture qui ment le lendemain » — et `src/lib/notifications/signals.ts` la
-- **rappelle** sans la réécrire. Une échéance porte donc son **engagement** (part **ou** montant,
-- déclencheur, rang), et son **état** se calcule à la lecture depuis les règlements et la date du jour.
-- Conséquence assumée : **aucun cron, aucun planificateur, aucun réveil nocturne** n'est requis pour que
-- le suivi d'impayés soit juste. Il est juste par construction.
--
-- LA BORNE EST **DUO** (décision D-7) : les dix étapes vivent **ici** (`crm_deals_stage_chk`) **et** dans
-- `src/lib/crm/pipeline.ts :: DEAL_STAGES`, comparées par `src/lib/crm/pipeline-relances.test.ts`. La base
-- **avait déjà** une borne à six valeurs (la ligne d'admission de P068 disait « sans `CHECK` » : fait
-- re-mesuré et **corrigé en place** au registre, invariant 14) — d'où le `DROP` préalable, et deux
-- contraintes cumulées feraient un **ET**, donc un pipeline étroitisé au lieu d'un pipeline borné.

--> statement-breakpoint
-- Cible de la clé composite `crm_followups_deal_fk`. Déjà créé par `0031:54` sous le même nom : rejoué
-- ici **en idempotent** (décision D-6). N'ajoute **aucune** contrainte et ne touche **aucune** ligne.
CREATE UNIQUE INDEX IF NOT EXISTS "crm_deals_tenant_id_unique_index" ON "crm_deals" ("tenant_id", "id");

-- ---- 1. la relance : un ACTE programmé et clos, pas une étape de cadence ---------------------------
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "crm_followups" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "deal_id" uuid NOT NULL,
  -- Canal **fermé à deux valeurs** (mesuré : l'atelier relance par mail et par téléphone ; un troisième
  -- canal serait une capacité sans écran ni trace). Duo avec `FOLLOWUP_CHANNELS` de `src/lib/crm/followups.ts`.
  "channel" varchar(10) DEFAULT 'mail' NOT NULL,
  -- Jour attendu de la relance, en `AAAA-MM-JJ`. Une relance à date **future** n'est pas exécutable :
  -- c'est `assertNotFutureForExecution` qui le dit à l'écran, la base ne tenant que la forme.
  "due_on" date NOT NULL,
  -- Le modèle employé, par **code** : le texte vit dans `followup-message.ts`, pas en base, pour qu'une
  -- correction de formulation ne soit pas une migration.
  "template_code" varchar(30) DEFAULT 'relance_devis' NOT NULL,
  "title" varchar(200) NOT NULL,
  "notes" text,
  -- Clôture **humaine** : le jour comptable du geste, le résultat, et l'auteur de la décision. Les trois
  -- tombent ensemble ou ne tombent pas — une relance « répondue » sans auteur ni jour serait un fait
  -- inventé par le formulaire.
  "completed_on" date,
  "result" varchar(20),
  "decided_by" uuid REFERENCES "kernel_principals"("id") ON DELETE SET NULL,
  -- La ligne d'outbox née de cette relance, quand le canal est `mail`. **Trace orientée** : l'envoi reste
  -- décidé dans la voie gouvernée `kernel_mail_outbox` (feature 021/022), jamais ici.
  "mail_outbox_id" uuid,
  "created_by" uuid REFERENCES "kernel_principals"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "crm_followups_channel_chk" CHECK ("channel" IN ('mail', 'tel')),
  CONSTRAINT "crm_followups_template_chk" CHECK ("template_code" IN ('relance_devis', 'relance_attente', 'relance_finale')),
  CONSTRAINT "crm_followups_result_chk" CHECK (
    "result" IS NULL OR "result" IN ('answered', 'no_answer', 'refused', 'rescheduled', 'unreachable')
  ),
  -- Pairing **des trois** faits de clôture (patron mesuré de `kernel_mail_outbox` avec `decided_at`) :
  -- un résultat exige le jour **et** l'auteur. C'est la traduction en base de « SC-004 : `result` posé
  -- seulement par un humain ».
  CONSTRAINT "crm_followups_closure_chk" CHECK (
    ("result" IS NULL AND "completed_on" IS NULL AND "decided_by" IS NULL)
    OR ("result" IS NOT NULL AND "completed_on" IS NOT NULL AND "decided_by" IS NOT NULL)
  ),
  CONSTRAINT "crm_followups_title_chk" CHECK (char_length("title") BETWEEN 1 AND 200),
  CONSTRAINT "crm_followups_notes_chk" CHECK ("notes" IS NULL OR char_length("notes") <= 2000),
  CONSTRAINT "crm_followups_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "crm_followups_deal_fk" FOREIGN KEY ("tenant_id", "deal_id")
    REFERENCES "crm_deals"("tenant_id", "id") ON DELETE CASCADE,
  -- Forme **qualifiée par colonne** (invariant 12, décision D-6 de `specs/047`) : un `SET NULL` brut
  -- nullerait aussi `tenant_id`, qui est `NOT NULL`, et le DDL passerait pour ne casser qu'à la
  -- suppression. La trace de relance survit à la suppression du message ; l'inverse effacerait une
  -- relance parce qu'un mail a été purgé.
  CONSTRAINT "crm_followups_mail_outbox_fk" FOREIGN KEY ("tenant_id", "mail_outbox_id")
    REFERENCES "kernel_mail_outbox"("tenant_id", "id") ON DELETE SET NULL ("mail_outbox_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_crm_followups_tenant_deal" ON "crm_followups" ("tenant_id", "deal_id");
--> statement-breakpoint
-- Index **partiel** : ce que les écrans et les signaux demandent est la file **ouverte** du jour, pas
-- l'historique clos (patron mesuré de l'index partiel de `0031` sur les cartes de taux ouvertes).
CREATE INDEX IF NOT EXISTS "idx_crm_followups_tenant_open_due"
  ON "crm_followups" ("tenant_id", "due_on") WHERE "result" IS NULL;

-- ---- 2. l'échéancier d'UN document : le plan, gelé, et rien qui mente le lendemain ------------------
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "erp_document_installments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "document_id" uuid NOT NULL,
  "label" varchar(120) NOT NULL,
  -- Rang **unique par document** : l'ordre d'un échéancier n'est pas décoratif, c'est ce qui dit quel
  -- encaissement est l'acompte (FR-008, le démarrage de production).
  "position" integer NOT NULL,
  -- Pourcentage **ou** montant, exclusifs — même loi que `erp_payment_term_lines_kind_chk` (0031) :
  -- les deux à la fois sont une somme qui double, aucun des deux est une échéance qui n'existe pas.
  -- La **somme** ne peut pas être une contrainte (un `CHECK` ne voit pas les autres lignes, précédent
  -- `isLegalRate()` feature 027) : elle est jugée par `src/lib/pricing/schedule.ts :: assertScheduleLines`,
  -- **rappelée** par `src/lib/erp/installments.ts`, et contrôlée en preuve live.
  "share_bps" integer,
  "amount_cents" integer,
  -- Déclencheur : `on_acceptance` et `on_delivery` sont des **événements** (la date se calcule quand
  -- l'événement est constaté par un humain, via `computeDueOn` de `erp/schedule.ts`) ; `date` est une
  -- échéance saisie. Les deux formes ne se mélangent pas dans une même ligne.
  "trigger_code" varchar(20) DEFAULT 'date' NOT NULL,
  "due_after_days" integer,
  "due_on" date,
  -- Provenance du plan : la modalité (`erp_payment_terms.code` de `0031`) dont l'échéancier a été tiré.
  -- **Trace sans FK** (D-6) : `0031` n'est pas appliqué, et une échéance **se gèle** — son montant ne se
  -- résout pas en relisant un tarif le lendemain (invariant 6).
  "source_terms_code" varchar(30),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "erp_document_installments_trigger_chk" CHECK ("trigger_code" IN ('on_acceptance', 'on_delivery', 'date')),
  CONSTRAINT "erp_document_installments_kind_chk" CHECK (
    ("share_bps" IS NULL AND "amount_cents" IS NOT NULL) OR ("share_bps" IS NOT NULL AND "amount_cents" IS NULL)
  ),
  CONSTRAINT "erp_document_installments_share_chk" CHECK ("share_bps" IS NULL OR "share_bps" BETWEEN 1 AND 10000),
  CONSTRAINT "erp_document_installments_amount_chk" CHECK ("amount_cents" IS NULL OR "amount_cents" > 0),
  CONSTRAINT "erp_document_installments_position_chk" CHECK ("position" >= 1),
  CONSTRAINT "erp_document_installments_label_chk" CHECK (char_length("label") BETWEEN 1 AND 120),
  CONSTRAINT "erp_document_installments_due_days_chk" CHECK ("due_after_days" IS NULL OR "due_after_days" BETWEEN 0 AND 3650),
  -- Soit une date **saisie**, soit un délai **après événement** : les deux à la fois serait deux vérités
  -- sur la même échéance, aucun des deux serait une échéance sans jour.
  CONSTRAINT "erp_document_installments_date_chk" CHECK (
    ("trigger_code" = 'date' AND "due_on" IS NOT NULL AND "due_after_days" IS NULL)
    OR ("trigger_code" <> 'date' AND "due_on" IS NULL AND "due_after_days" IS NOT NULL)
  ),
  CONSTRAINT "erp_document_installments_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "erp_document_installments_document_position_unique" UNIQUE ("tenant_id", "document_id", "position"),
  CONSTRAINT "erp_document_installments_document_fk" FOREIGN KEY ("tenant_id", "document_id")
    REFERENCES "erp_documents"("tenant_id", "id") ON DELETE CASCADE
);

-- ---- 3. le rapprochement : un règlement **descend** d'un cran -------------------------------------
-- `erp_payments` rattache déjà au **document** (`document_id NOT NULL`, FK composite `RESTRICT`, 0018).
-- La ligne d'admission de P068 (« sans rattachement à une échéance ») est donc **précisée** : ce qui
-- manquait était le lien à l'**échéance**, pas le lien à la facture.
--> statement-breakpoint
ALTER TABLE "erp_payments" ADD COLUMN IF NOT EXISTS "installment_id" uuid;
--> statement-breakpoint
ALTER TABLE "erp_payments" DROP CONSTRAINT IF EXISTS "erp_payments_installment_fk";
--> statement-breakpoint
-- `RESTRICT`, **pas** `SET NULL`, **pas** `CASCADE` : un encaissement constaté garde ce qu'il a réglé.
-- Supprimer une échéance rapprochée est **refusé** en base — l'inverse effacerait la trace d'un paiement.
ALTER TABLE "erp_payments" ADD CONSTRAINT "erp_payments_installment_fk" FOREIGN KEY ("tenant_id", "installment_id")
  REFERENCES "erp_document_installments"("tenant_id", "id") ON DELETE RESTRICT;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_payments_tenant_installment"
  ON "erp_payments" ("tenant_id", "installment_id") WHERE "installment_id" IS NOT NULL;

-- ---- 4. LES GESTES NON ADDITIFS, NOMMÉS UN PAR UN ---------------------------------------------------
-- `crm_deals_stage_chk` est vivante en base (mesuré `pg_constraint`, **17** contraintes sur la table) et
-- liste six valeurs. En PostgreSQL deux `CHECK` cumulés se **AND**ent : il faut donc retirer l'étroite
-- avant de poser la large, sinon `relance_1` resterait refusé. Les volumes mesurés sont **0** : aucune
-- ligne n'est revalidée, aucun reclassement n'est nécessaire — et c'est **dit**, pas supposé.
--> statement-breakpoint
ALTER TABLE "crm_deals" DROP CONSTRAINT IF EXISTS "crm_deals_stage_chk";
--> statement-breakpoint
ALTER TABLE "crm_deals" ADD CONSTRAINT "crm_deals_stage_chk" CHECK ("stage" IN (
  'new', 'qualified', 'proposal', 'negotiation', 'relance_1', 'relance_2', 'relance_3', 'won', 'lost', 'dead'
));

-- ---- 5. les deux bornes de notification, remplacées pour la même raison ------------------------------
-- FR-005 donne à 044 un troisième écran : le panneau de notifications doit dire « relance due » et
-- « échéance à rappeler ». `kernel_notifications` n'a pas de colonne `source` libre — un signal né ici
-- est **persisté** par le scan (`notifications/repository.ts:381`), donc sa nature et son espérance
-- d'objet doivent être licites EN BASE avant que le code les produise. La garde DUO de la feature 021
-- (`limits.ts` ↔ `kernel_notifications_kind_chk`, comparées RÉELLEMENT par `scripts/apply-0020.mjs:143`)
-- ne laisse pas écrire le code d'un côté et la borne de l'autre : les deux listes bougent dans le même
-- acte, et `limits.test.ts` rejoue l'égalité.
--
-- Deux remplacements, deux fois le même motif : `DROP` puis `ADD`, parce que deux `CHECK` cumulés se
-- **AND**ent. Volumes mesurés le 03/11 (`log/v7-probe-pipeline.log`) : `kernel_notifications` = **0**
-- ligne — aucune valeur existante n'est revalidée, et le `CHECK` large n'élargit que l'avenir.
--> statement-breakpoint
ALTER TABLE "kernel_notifications" DROP CONSTRAINT IF EXISTS "kernel_notifications_kind_chk";
--> statement-breakpoint
ALTER TABLE "kernel_notifications" ADD CONSTRAINT "kernel_notifications_kind_chk" CHECK ("kind" IN (
  'invoice_overdue', 'invoice_due_soon',
  'deliverable_overdue', 'deliverable_due_soon', 'deliverable_blocked',
  'approval_pending', 'approval_expiring', 'mission_awaiting_approval',
  'orchestrated_blocked', 'orchestrated_timed_out',
  'deal_expected_close',
  'followup_due', 'installment_due'
));
--> statement-breakpoint
ALTER TABLE "kernel_notifications" DROP CONSTRAINT IF EXISTS "kernel_notifications_entity_kind_chk";
--> statement-breakpoint
ALTER TABLE "kernel_notifications" ADD CONSTRAINT "kernel_notifications_entity_kind_chk" CHECK (
  "entity_kind" IN ('document', 'deliverable', 'mission', 'approval', 'orchestrated', 'deal', 'followup', 'installment')
);
