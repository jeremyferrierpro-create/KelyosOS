-- 0036 — MOTEUR VOCAL (060 / T024, FR-012) : audit des tours vocaux.
-- Migration ADDITIVE : une table, aucun impact sur l'existant.
--
-- Ce que la table PORTE (métadonnées du tour) :
--   kind/intent/décision/champ — quoi s'est passé, jamais le contenu audio ;
--   excerpt — transcription CLIPPÉE à 160 car. (FR-012 : la transcription
--     fait partie du journal, bornée « au-delà du besoin » ; l'audio, lui,
--     n'est JAMAIS persisté — pas de blob, pas de pièce jointe) ;
--   latency_ms — latence mesurée du tour (honesty SC-001/SC-002).
-- Ce qu'elle ne porte PAS : audio, secrets, chemins internes, contenu
-- intègre d'un document — `excerpt` est la seule chaîne libre et elle est
-- bornée par CHECK.
--
-- Isolation : (tenant_id, principal_id) composite FK vers kernel_principals,
-- même patron que kernel_notifications (0020). session_ref est une
-- corrélation vers la session vocale éphémère — PAS de FK : les sessions
-- vocales vivent en mémoire et meurent avec le processus.

CREATE TABLE IF NOT EXISTS kernel_voice_turns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  principal_id uuid NOT NULL,
  session_ref varchar(64),
  seq integer,
  kind varchar(24) NOT NULL,
  intent varchar(80),
  decision varchar(24),
  field varchar(64),
  excerpt varchar(160),
  latency_ms integer,
  at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT kernel_voice_turns_kind_chk
    CHECK (kind IN ('utterance', 'tool_call', 'clarification', 'consent', 'error', 'brief')),
  CONSTRAINT kernel_voice_turns_excerpt_chk
    CHECK (excerpt IS NULL OR char_length(excerpt) BETWEEN 1 AND 160),
  CONSTRAINT kernel_voice_turns_latency_chk
    CHECK (latency_ms IS NULL OR latency_ms >= 0)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'kernel_voice_turns_principal_fk'
  ) THEN
    ALTER TABLE kernel_voice_turns
      ADD CONSTRAINT kernel_voice_turns_principal_fk
      FOREIGN KEY (tenant_id, principal_id)
      REFERENCES kernel_principals (tenant_id, id)
      ON DELETE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_kernel_voice_turns_tenant_at
  ON kernel_voice_turns (tenant_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_kernel_voice_turns_tenant_principal
  ON kernel_voice_turns (tenant_id, principal_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_kernel_voice_turns_session
  ON kernel_voice_turns (tenant_id, session_ref);
