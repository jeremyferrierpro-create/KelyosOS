-- 0031 — MOTEUR DE SERVICES, COÛTS ET TARIFICATION (feature 043 / P067 / chantier C-122, moteur `#29`).
--
-- Contexte mesuré (sondes `log/v6-probe-tarification.log` et `log/v6-probe-tarification-2.log`,
-- `PROBE_EXIT=0` / `PROBE2_EXIT=0`) : **47** `CREATE TABLE` dans les 27 fichiers précédents et
-- **aucune** table de prestation, de tarif, de TJM, de coût ou de marge ; dans `src/`, occurrences de
-- `rate_card` **0**, `carte de taux` **0**, `TJM` **0**, `marge` **1** (un mot de commentaire). La
-- matière du calcul existe (`prd_time_entries.minutes_int`, `erp_document_lines.quantity_hundredths`,
-- `unit_price_cents`), **le taux qui la convertit en argent n'existe pas** — décision D11 du
-- propriétaire, chiffrée ici et non racontée.
--
-- RÈGLES RESPECTÉES :
--   * ADDITIF : **dix** tables nouvelles, **une** colonne additive nullable, des index. **Aucun** objet
--     existant modifié ni supprimé, **aucune** ligne existante touchée, **aucun** `UPDATE`, **aucun** `DROP` ;
--   * IDEMPOTENT : `IF NOT EXISTS` partout, et pour la seule contrainte ajoutée à une table existante, le
--     patron du dépôt (`DROP CONSTRAINT IF EXISTS` puis `ADD CONSTRAINT`, migration 0030) ;
--   * ISOLÉ PAR TENANT sans exception : `tenant_id NOT NULL` sur les dix tables, `UNIQUE (tenant_id, id)`
--     partout où une FK composite pointe, FK composites `(tenant_id, …)` — un prix d'un tenant ne peut pas
--     se coller à un devis d'un autre, même si le code se trompait (patron 0019) ;
--   * MONNAIE : `*_cents` **entier** et `*_bps` **entier**, exactement les conventions mesurées en base
--     (dix colonnes `*_cents` **toutes `integer`**, TVA `tax_bps IN (0, 550, 1000, 2000)`). Aucun montant
--     en flottant, aucune deuxième convention ;
--   * ARRONDI : **une seule** règle, recopiée à l'identique de `erp_document_lines_rounding_chk`
--     (0018/0025). Deux règles d'arrondi dans le même dépôt, c'est deux moteurs dont un seul est visible.
--
-- LE VERSIONNEMENT TEMPOREL N'EXISTAIT PAS ICI : `valid_from` **0** occurrence, `valid_to` **0** occurrence
-- dans les 27 fichiers précédents. « Une carte de taux ne se modifie pas, elle se remplace à compter d'une
-- date » (décision D14 du 31/10) devient donc une forme exécutable : `valid_from date NOT NULL`,
-- `valid_to date NULL` (= en cours), et la garde de non-chevauchement **jouée** avant d'être écrite.
--
-- LA FORME DE LA GARDE EST RENDUE PAR LA BASE, PAS PAR LE SOUHAIT (D-3, sonde `log/v6-probe-exclusion.log`,
-- `PROBE_EXIT=0`, jouée le 03/11 sur l'atelier) : serveur **18.6**, rôle `neondb_owner` avec
-- `superuser = false` — et `CREATE EXTENSION btree_gist` **accepté** (extension de confiance). La mesure
-- d'admission du 31/10 (« non installée, rôle non superuser », donc incertain) est **corrigée en place** au
-- § P067 du registre. `EXCLUDE USING gist` scopé par tenant est donc **utilisé**, et le contrôle reste aussi
-- **dans le code pur** (`rate-card.ts :: findCardOverlap`) pour deux raisons mesurées : (1) l'index partiel
-- `WHERE valid_to IS NULL`, lui aussi joué, **accepte** deux périodes fermées qui se recouvrent ; (2) la
-- contrainte rend un code `23P01` et une phrase de chaîne, là où l'écran doit nommer colonne, clef et date.
--
-- DEUX SUBTILITÉS DE L'EXCLUSION, ÉCRITES PARCE QU'ELLE SONT INVISIBLES :
--   * `NULL WITH =` ne conflitte **jamais** avec quoi que ce soit en PostgreSQL. Une carte « pour tous les
--     rôles » aurait donc été **non gardée**. Le `COALESCE(…, '*')` transforme l'absence en **valeur de
--     clef** : deux cartes globales qui se recouvrent conflitent, une globale et une « dev » ne conflitent
--     pas — c'est **voulu**, et la règle de résolution (`role_code` précis bat `role_code` global, à
--     égalité **refus**) est écrite dans le module pur, pas laissée à l'ordre des lignes ;
--   * une période sans fin est bornée à `9999-12-31` **dans la clef d'exclusion uniquement** : la colonne
--     `valid_to` reste `NULL` (un écran qui affiche « jusqu'au 9999 » mentrait sur une donnée absente).

--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Cible de la clé composite `erp_price_versions_deal_fk`. `crm_deals.id` est déjà clé primaire ; ce index
-- n'ajoute **aucune** contrainte et ne touche **aucune** ligne (patron des deux index additifs de 0019).
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "crm_deals_tenant_id_unique_index" ON "crm_deals" ("tenant_id", "id");

-- ---- 1. les familles de prestations ---------------------------------------------------------------
-- La liste est **duo** (décision D-7) : ce `CHECK` et `SERVICE_FAMILY_CODES` dans `src/lib/pricing/refs.ts`,
-- comparés par `refs.test.ts`. Le code refuserait une famille que la base accepterait : c'est l'autre moitié
-- de la même porte.
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "erp_service_families" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "code" varchar(30) NOT NULL,
  "label" varchar(120) NOT NULL,
  -- Marge **cible** en points de base. 10 000 bps = 100 % de marge = un prix sans coût : la division du
  -- moteur n'a plus de sens (FR-004). La borne est donc écrite **en base**, pas seulement en code.
  "target_margin_bps" integer DEFAULT 3000 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "erp_service_families_code_chk" CHECK ("code" IN ('web_build', 'web_rework', 'web_maintenance', 'training', 'consulting', 'support')),
  CONSTRAINT "erp_service_families_margin_chk" CHECK ("target_margin_bps" BETWEEN 0 AND 9999),
  CONSTRAINT "erp_service_families_label_chk" CHECK (char_length("label") BETWEEN 1 AND 120),
  CONSTRAINT "erp_service_families_tenant_code_unique" UNIQUE ("tenant_id", "code"),
  CONSTRAINT "erp_service_families_tenant_id_unique" UNIQUE ("tenant_id", "id")
);

-- ---- 2. les prestations, au cas par cas (D14 : « dans l'ERP, une section de gestion des services ») --
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "erp_services" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "family_id" uuid NOT NULL,
  "code" varchar(60) NOT NULL,
  "title" varchar(200) NOT NULL,
  -- Unité de **vente** : ce que le client achète (un jour, une session, un forfait, une année).
  "unit" varchar(20) NOT NULL,
  "description" varchar(1000),
  "active" boolean DEFAULT true NOT NULL,
  -- Récurrence uniquement pour une maintenance : `1` = annuelle. NULL = prestation non récurrente.
  "recurrence_years" integer,
  "created_by" uuid REFERENCES "kernel_principals"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "erp_services_unit_chk" CHECK ("unit" IN ('day', 'hour', 'session', 'attendee_day', 'flat', 'year')),
  CONSTRAINT "erp_services_code_chk" CHECK (char_length("code") BETWEEN 1 AND 60),
  CONSTRAINT "erp_services_title_chk" CHECK (char_length("title") BETWEEN 1 AND 200),
  CONSTRAINT "erp_services_description_chk" CHECK ("description" IS NULL OR char_length("description") BETWEEN 1 AND 1000),
  CONSTRAINT "erp_services_recurrence_chk" CHECK ("recurrence_years" IS NULL OR "recurrence_years" BETWEEN 1 AND 10),
  CONSTRAINT "erp_services_tenant_code_unique" UNIQUE ("tenant_id", "code"),
  CONSTRAINT "erp_services_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  -- `RESTRICT` et non `CASCADE` : supprimer une famille ne doit pas **effacer** le catalogue vendu.
  CONSTRAINT "erp_services_family_fk" FOREIGN KEY ("tenant_id", "family_id")
    REFERENCES "erp_service_families"("tenant_id", "id") ON DELETE RESTRICT
);

-- ---- 3. les cartes de taux, versionnées par date de départ ----------------------------------------
-- `bill` = ce qu'on facture (TJM). `cost` = ce qu'il coûte en interne. La **différence des deux est la
-- marge** : les mélanger dans une seule carte rendrait le prix d'un devis indéterminé.
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "erp_rate_cards" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "rate_kind" varchar(10) DEFAULT 'bill' NOT NULL,
  "family_id" uuid,
  "role_code" varchar(20),
  -- Le taux est un ENTIER de centimes **par unité**. `80000` centimes/jour = 800 €/jour : le moteur ne
  -- voit jamais un flottant, et l'écran n'a rien à re-diviser.
  "rate_cents" integer NOT NULL,
  "currency" varchar(3) DEFAULT 'EUR' NOT NULL,
  "unit" varchar(20) NOT NULL,
  "valid_from" date NOT NULL,
  -- NULL = carte **en cours**. Elle ne se modifie pas : elle se clôture, puis une autre naît (D-3bis).
  "valid_to" date,
  "note" varchar(300),
  "created_by" uuid REFERENCES "kernel_principals"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "erp_rate_cards_kind_chk" CHECK ("rate_kind" IN ('bill', 'cost')),
  CONSTRAINT "erp_rate_cards_role_chk" CHECK ("role_code" IS NULL OR "role_code" IN ('dev', 'designer', 'pm', 'trainer', 'ops')),
  CONSTRAINT "erp_rate_cards_unit_chk" CHECK ("unit" IN ('day', 'hour', 'session', 'attendee_day', 'flat', 'year')),
  CONSTRAINT "erp_rate_cards_rate_chk" CHECK ("rate_cents" >= 0),
  CONSTRAINT "erp_rate_cards_currency_chk" CHECK ("currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "erp_rate_cards_period_chk" CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from"),
  CONSTRAINT "erp_rate_cards_note_chk" CHECK ("note" IS NULL OR char_length("note") BETWEEN 1 AND 300),
  -- Deux cartes ne peuvent pas démarrer le même jour sur la même clef. (Le `NULL` de `role_code` échappe à
  -- l'unicité SQL : c'est exactement pourquoi l'exclusion gist ci-dessous, elle, scoppe avec `COALESCE`.)
  CONSTRAINT "erp_rate_cards_start_unique" UNIQUE ("tenant_id", "rate_kind", "family_id", "role_code", "valid_from"),
  CONSTRAINT "erp_rate_cards_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  -- LA GARDE DE CHEVAUCHEMENT, forme rendue par la sonde. Clef = (tenant, famille, rôle, kind) avec les
  -- NULL élevés en valeur sentinelle, période = [valid_from, valid_to[ bornée à 9999-12-31 si ouverte.
  CONSTRAINT "erp_rate_cards_period_excl" EXCLUDE USING gist (
    "tenant_id" WITH =,
    COALESCE("family_id", '00000000-0000-0000-0000-000000000000'::uuid) WITH =,
    COALESCE("role_code", '*'::varchar) WITH =,
    "rate_kind" WITH =,
    daterange("valid_from", COALESCE("valid_to", DATE '9999-12-31'), '[)') WITH &&
  ),
  CONSTRAINT "erp_rate_cards_family_fk" FOREIGN KEY ("tenant_id", "family_id")
    REFERENCES "erp_service_families"("tenant_id", "id") ON DELETE CASCADE
);
-- Au plus **une** carte en cours par clef : la parade mesurée, conservée **en plus** de l'exclusion parce
-- qu'elle rend un message nommé et qu'elle tient le cas que l'exclusion ne regarde pas.
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "erp_rate_cards_open_unique"
  ON "erp_rate_cards" ("tenant_id", "rate_kind",
    (COALESCE("family_id", '00000000-0000-0000-0000-000000000000'::uuid)),
    (COALESCE("role_code", '*'::varchar)))
  WHERE "valid_to" IS NULL;

-- ---- 4 et 5. les modalités de paiement (Réglages › D14) -------------------------------------------
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "erp_payment_terms" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "code" varchar(30) NOT NULL,
  "label" varchar(120) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "erp_payment_terms_code_chk" CHECK ("code" IN ('cash', 'deposit_30', 'deposit_50', 'three_parts', 'annual')),
  CONSTRAINT "erp_payment_terms_label_chk" CHECK (char_length("label") BETWEEN 1 AND 120),
  CONSTRAINT "erp_payment_terms_tenant_code_unique" UNIQUE ("tenant_id", "code"),
  CONSTRAINT "erp_payment_terms_tenant_id_unique" UNIQUE ("tenant_id", "id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "erp_payment_term_lines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "term_id" uuid NOT NULL,
  "position" integer NOT NULL,
  -- Pourcentage **ou** montant, exclusifs : les deux à la fois sont une somme qui double, aucun des deux
  -- est une échéance qui n'existe pas. La règle est écrite en base ; sa **somme** ne peut pas l'être.
  "share_bps" integer,
  "amount_cents" integer,
  -- Déclencheur : `on_acceptance` et `on_delivery` sont des événements que **specs/044** saura émettre ;
  -- `date` est une échéance saisie. `due_after_days` ne s'applique qu'à un déclencheur d'événement.
  "trigger_code" varchar(20) DEFAULT 'on_acceptance' NOT NULL,
  "due_after_days" integer,
  "fixed_on" date,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "erp_payment_term_lines_trigger_chk" CHECK ("trigger_code" IN ('on_acceptance', 'on_delivery', 'date')),
  CONSTRAINT "erp_payment_term_lines_position_chk" CHECK ("position" >= 1),
  CONSTRAINT "erp_payment_term_lines_share_chk" CHECK ("share_bps" IS NULL OR "share_bps" BETWEEN 1 AND 10000),
  CONSTRAINT "erp_payment_term_lines_amount_chk" CHECK ("amount_cents" IS NULL OR "amount_cents" > 0),
  CONSTRAINT "erp_payment_term_lines_due_days_chk" CHECK ("due_after_days" IS NULL OR "due_after_days" BETWEEN 0 AND 3650),
  -- Un `CHECK` **ne voit pas les autres lignes** (précédent `isLegalRate()`, feature 027) : la somme des
  -- parts d'une modalité doit faire **exactement 10 000 bps**, et c'est `schedule.ts` qui en juge, avec
  -- preuve live (`scripts/verify-pricing-live.ts`) — pas une contrainte qui prétendrait voir la table.
  CONSTRAINT "erp_payment_term_lines_kind_chk" CHECK (
    ("share_bps" IS NULL AND "amount_cents" IS NOT NULL) OR ("share_bps" IS NOT NULL AND "amount_cents" IS NULL)
  ),
  CONSTRAINT "erp_payment_term_lines_date_chk" CHECK (
    ("trigger_code" = 'date' AND "fixed_on" IS NOT NULL)
    OR ("trigger_code" <> 'date' AND "due_after_days" IS NOT NULL)
  ),
  CONSTRAINT "erp_payment_term_lines_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "erp_payment_term_lines_term_position_unique" UNIQUE ("tenant_id", "term_id", "position"),
  CONSTRAINT "erp_payment_term_lines_term_fk" FOREIGN KEY ("tenant_id", "term_id")
    REFERENCES "erp_payment_terms"("tenant_id", "id") ON DELETE CASCADE
);

-- ---- 6. les changes **apportés** (D-6 : jamais inventés, jamais récupérés) ---------------------------
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "erp_fx_rates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "from_currency" varchar(3) NOT NULL,
  "to_currency" varchar(3) NOT NULL,
  -- Six décimales en entier : un taux de change n'est pas un flottant, et `0` n'est pas un change.
  "rate_millionths" integer NOT NULL,
  -- Le **nom** de la source est une donnée, pas un appel : `banque_de_france`, `saisie_manuelle`…
  "source" varchar(120) NOT NULL,
  "valid_on" date NOT NULL,
  "created_by" uuid REFERENCES "kernel_principals"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "erp_fx_rates_pair_chk" CHECK ("from_currency" <> "to_currency"),
  CONSTRAINT "erp_fx_rates_from_chk" CHECK ("from_currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "erp_fx_rates_to_chk" CHECK ("to_currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "erp_fx_rates_rate_chk" CHECK ("rate_millionths" > 0),
  CONSTRAINT "erp_fx_rates_source_chk" CHECK (char_length("source") BETWEEN 1 AND 120),
  CONSTRAINT "erp_fx_rates_tenant_pair_date_unique" UNIQUE ("tenant_id", "from_currency", "to_currency", "valid_on"),
  CONSTRAINT "erp_fx_rates_tenant_id_unique" UNIQUE ("tenant_id", "id")
);

-- ---- 7 et 8. les versions de prix, avec leur copie gelée --------------------------------------------
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "erp_price_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  -- Une version naît avant d'être rattachée : les deux liens sont donc nullable, et un devis comme une
  -- affaire sont des cibles légitimes. Les deux à la fois est **refusé** par le moteur, pas par la base.
  "deal_id" uuid,
  "document_id" uuid,
  "number" integer DEFAULT 1 NOT NULL,
  "currency" varchar(3) DEFAULT 'EUR' NOT NULL,
  "subtotal_cents" integer DEFAULT 0 NOT NULL,
  "tax_cents" integer DEFAULT 0 NOT NULL,
  "total_cents" integer DEFAULT 0 NOT NULL,
  -- Marge **réalisée** de la version, calculée par le moteur. Jamais 10 000 : la borne est la même que
  -- celle des familles, pour la même raison (un prix sans coût n'est pas un prix).
  "margin_bps" integer,
  "status" varchar(10) DEFAULT 'draft' NOT NULL,
  "engine_version" varchar(20) NOT NULL,
  "computed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid REFERENCES "kernel_principals"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "erp_price_versions_status_chk" CHECK ("status" IN ('draft', 'issued')),
  CONSTRAINT "erp_price_versions_number_chk" CHECK ("number" >= 1),
  CONSTRAINT "erp_price_versions_currency_chk" CHECK ("currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "erp_price_versions_subtotal_chk" CHECK ("subtotal_cents" >= 0),
  CONSTRAINT "erp_price_versions_tax_chk" CHECK ("tax_cents" >= 0),
  CONSTRAINT "erp_price_versions_total_chk" CHECK ("total_cents" >= 0),
  CONSTRAINT "erp_price_versions_margin_chk" CHECK ("margin_bps" IS NULL OR "margin_bps" BETWEEN 0 AND 9999),
  CONSTRAINT "erp_price_versions_engine_chk" CHECK (char_length("engine_version") BETWEEN 1 AND 20),
  CONSTRAINT "erp_price_versions_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "erp_price_versions_deal_fk" FOREIGN KEY ("tenant_id", "deal_id")
    REFERENCES "crm_deals"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "erp_price_versions_document_fk" FOREIGN KEY ("tenant_id", "document_id")
    REFERENCES "erp_documents"("tenant_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "erp_price_versions_deal_number_unique"
  ON "erp_price_versions" ("tenant_id", "deal_id", "number") WHERE "deal_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "erp_price_versions_document_number_unique"
  ON "erp_price_versions" ("tenant_id", "document_id", "number") WHERE "document_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "erp_price_version_lines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "version_id" uuid NOT NULL,
  "position" integer NOT NULL,
  -- La prestation d'origine est **une trace** (D14, D-5) : le prix se relit depuis la ligne, jamais depuis
  -- la carte du jour. Nullable : une ligne libre (frais, remise) n'a pas de prestation.
  "service_id" uuid,
  "rate_card_id" uuid,
  "description" varchar(500) NOT NULL,
  -- Quantité en **centièmes d'unité** (12 500 = 125,00 jours), exactement la convention mesurée de
  -- `erp_document_lines.quantity_hundredths`.
  "quantity_hundredths" integer NOT NULL,
  -- Copie **gelée** du taux et de son unité, portée par la ligne : la carte peut être remplacée demain,
  -- cette ligne ne bouge plus (invariant 6).
  "rate_cents" integer NOT NULL,
  "rate_unit" varchar(20) NOT NULL,
  "card_valid_from" date,
  "line_total_cents" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "erp_price_version_lines_position_chk" CHECK ("position" >= 1),
  CONSTRAINT "erp_price_version_lines_quantity_chk" CHECK ("quantity_hundredths" > 0),
  CONSTRAINT "erp_price_version_lines_rate_chk" CHECK ("rate_cents" >= 0),
  CONSTRAINT "erp_price_version_lines_total_chk" CHECK ("line_total_cents" >= 0),
  CONSTRAINT "erp_price_version_lines_unit_chk" CHECK ("rate_unit" IN ('day', 'hour', 'session', 'attendee_day', 'flat', 'year')),
  -- **La même** règle d'arrondi que `erp_document_lines_rounding_chk`, à l'octet près. Deux règles
  -- d'arrondi dans ce dépôt, c'est un second moteur que personne ne regarde tourner (D-1).
  CONSTRAINT "erp_price_version_lines_rounding_chk" CHECK (
    "line_total_cents" = FLOOR(("quantity_hundredths"::bigint * "rate_cents" + 50) / 100)::integer
  ),
  CONSTRAINT "erp_price_version_lines_description_chk" CHECK (char_length("description") BETWEEN 1 AND 500),
  CONSTRAINT "erp_price_version_lines_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "erp_price_version_lines_position_unique" UNIQUE ("tenant_id", "version_id", "position"),
  CONSTRAINT "erp_price_version_lines_version_fk" FOREIGN KEY ("tenant_id", "version_id")
    REFERENCES "erp_price_versions"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "erp_price_version_lines_service_fk" FOREIGN KEY ("tenant_id", "service_id")
    REFERENCES "erp_services"("tenant_id", "id") ON DELETE SET NULL ("service_id"),
  CONSTRAINT "erp_price_version_lines_card_fk" FOREIGN KEY ("tenant_id", "rate_card_id")
    REFERENCES "erp_rate_cards"("tenant_id", "id") ON DELETE SET NULL ("rate_card_id")
);

-- ---- 9. la trace re-calculable ----------------------------------------------------------------------
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "erp_pricing_traces" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "version_id" uuid NOT NULL,
  "engine_version" varchar(20) NOT NULL,
  -- Les entrées **et** les cartes utilisées : sans elles, un prix d'il y a deux ans est relisible mais
  -- plus rejouable, et « re-calculable » (FR-003) ne serait qu'un mot.
  "inputs_json" jsonb NOT NULL,
  "cards_json" jsonb NOT NULL,
  "output_total_cents" integer NOT NULL,
  -- Empreinte SHA-256 des entrées, écrite en base et recalculée par le moteur : la détermination est
  -- ainsi **vérifiable**, pas seulement affirmée.
  "digest" char(64) NOT NULL,
  "computed_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "erp_pricing_traces_digest_chk" CHECK ("digest" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "erp_pricing_traces_engine_chk" CHECK (char_length("engine_version") BETWEEN 1 AND 20),
  CONSTRAINT "erp_pricing_traces_output_chk" CHECK ("output_total_cents" >= 0),
  CONSTRAINT "erp_pricing_traces_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "erp_pricing_traces_version_fk" FOREIGN KEY ("tenant_id", "version_id")
    REFERENCES "erp_price_versions"("tenant_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_pricing_traces_version" ON "erp_pricing_traces" ("tenant_id", "version_id");

-- ---- 10. les réglages de tarification du tenant -----------------------------------------------------
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "erp_pricing_settings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "default_currency" varchar(3) DEFAULT 'EUR' NOT NULL,
  "default_payment_term_id" uuid,
  -- Version du moteur **lu** à l'écriture : un prix ancien se relit avec le nom de ce qui l'a calculé.
  "engine_version" varchar(20) DEFAULT '1' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "erp_pricing_settings_currency_chk" CHECK ("default_currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "erp_pricing_settings_engine_chk" CHECK (char_length("engine_version") BETWEEN 1 AND 20),
  -- **Une** ligne par tenant : le réglage par défaut n'existe pas en deux exemplaires contradictoires.
  CONSTRAINT "erp_pricing_settings_tenant_one_row_unique" UNIQUE ("tenant_id"),
  CONSTRAINT "erp_pricing_settings_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "erp_pricing_settings_term_fk" FOREIGN KEY ("tenant_id", "default_payment_term_id")
    REFERENCES "erp_payment_terms"("tenant_id", "id") ON DELETE SET NULL ("default_payment_term_id")
);

-- ---- 11. la trace prestation ↔ ligne de document (FR-007, D14) -------------------------------------
-- Colonne **nullable**, ajoutée sans toucher une ligne : un document émiss avant cette migration garde sa
-- copie, il n'a simplement pas d'origine nommée. Elle ne sert **jamais** à retrouver un prix (D-5).
--> statement-breakpoint
ALTER TABLE "erp_document_lines" ADD COLUMN IF NOT EXISTS "service_id" uuid;
--> statement-breakpoint
ALTER TABLE "erp_document_lines" DROP CONSTRAINT IF EXISTS "erp_document_lines_service_fk";
--> statement-breakpoint
ALTER TABLE "erp_document_lines" ADD CONSTRAINT "erp_document_lines_service_fk"
  FOREIGN KEY ("tenant_id", "service_id") REFERENCES "erp_services"("tenant_id", "id")
  ON DELETE SET NULL ("service_id");

-- ---- index de lecture -------------------------------------------------------------------------------
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_services_tenant_family" ON "erp_services" ("tenant_id", "family_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_rate_cards_lookup" ON "erp_rate_cards" ("tenant_id", "rate_kind", "role_code", "valid_from");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_price_versions_tenant_status" ON "erp_price_versions" ("tenant_id", "status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_price_version_lines_version_position" ON "erp_price_version_lines" ("tenant_id", "version_id", "position");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_payment_term_lines_term_position" ON "erp_payment_term_lines" ("tenant_id", "term_id", "position");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_erp_fx_rates_pair_valid" ON "erp_fx_rates" ("tenant_id", "from_currency", "to_currency", "valid_on");
