-- 0045 — AGENT POSTE (065 / phase 3, FR-009) : portées aidf:read / aidf:write.
-- Migration ADDITIVE : aucune colonne ni table touchée. Même patron que
-- 0035/0037 : la liste vit dans SCOPE (GRANTABLE_SCOPES en dérive), la
-- migration ne fait que peupler la base.
--
-- Attribution : aux porteurs d'`os:execute` — le harnais AIDF est une
-- capacité du même niveau de confiance que le pilotage du poste (édition
-- des documents de gouvernance du dépôt, jamais de code métier). Un
-- porteur de mission:write sans os:execute n'édite PAS la gouvernance.
-- Jamais dans DEFAULT_REAL_USER_SCOPES ; extension au compte-gouttes par
-- `operator-account.ts --grant aidf:read,aidf:write`.

UPDATE kernel_principals
SET "scopes" = array_append("scopes", 'aidf:read')
WHERE "scopes" @> ARRAY['os:execute']::text[]
  AND NOT ("scopes" @> ARRAY['aidf:read']::text[]);

UPDATE kernel_principals
SET "scopes" = array_append("scopes", 'aidf:write')
WHERE "scopes" @> ARRAY['os:execute']::text[]
  AND NOT ("scopes" @> ARRAY['aidf:write']::text[]);
