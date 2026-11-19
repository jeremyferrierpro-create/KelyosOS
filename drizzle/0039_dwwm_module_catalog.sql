-- 0039 — Catalogue des modules de formation DWWM (specs/062 / P086 / T001).
-- Référentiel GLOBAL (tenant_id NULL) : les 21 modules thématiques de
-- D:\FORMATION\MODULES, reliés aux codes compétences canoniques
-- (dwwm_modules : AT1-C*, AT2-C*, MET-C1) et à l'app candidate de la
-- suite dev web. Additive : aucune table existante touchée.

CREATE TABLE IF NOT EXISTS dwwm_module_catalog (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES kernel_tenants(id) ON DELETE CASCADE,
  module_slug varchar(60) NOT NULL,
  title varchar(150) NOT NULL,
  domain varchar(40) NOT NULL,
  file_count integer NOT NULL DEFAULT 0,
  competency_codes text[] NOT NULL DEFAULT '{}',
  app_candidate varchar(40),
  priority smallint NOT NULL DEFAULT 3,
  ingested_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Unicité (tenant, slug) avec tenant NULL = référentiel global :
-- Postgres traite les NULL comme distincts → index sur coalesce.
CREATE UNIQUE INDEX IF NOT EXISTS uq_dwwm_module_catalog_tenant_slug
  ON dwwm_module_catalog (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), module_slug);

CREATE INDEX IF NOT EXISTS idx_dwwm_module_catalog_domain ON dwwm_module_catalog(domain);
CREATE INDEX IF NOT EXISTS idx_dwwm_module_catalog_priority ON dwwm_module_catalog(priority);
