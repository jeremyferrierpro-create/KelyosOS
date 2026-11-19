-- 0035 — MOTEUR VOCAL (060 / P084 / C-133) : portées voice:read / voice:write.
-- Migration ADDITIVE : deux portées nouvelles accordées aux porteurs existants,
-- aucune colonne ni table touchée. Pattern identique à 0021 (mail) :
--   voice:read  → porteurs de mission:read   (sonder les moteurs, lire l'état)
--   voice:write → porteurs de mission:write  (ouvrir/fermer une session vocale)
-- Jamais dans une liste codée en dur côté applicatif : GRANTABLE_SCOPES dérive
-- de SCOPE (operator-account.ts), la migration ne fait que peupler la base.

UPDATE kernel_principals
SET "scopes" = array_append("scopes", 'voice:read')
WHERE "scopes" @> ARRAY['mission:read']::text[]
  AND NOT ("scopes" @> ARRAY['voice:read']::text[]);

UPDATE kernel_principals
SET "scopes" = array_append("scopes", 'voice:write')
WHERE "scopes" @> ARRAY['mission:write']::text[]
  AND NOT ("scopes" @> ARRAY['voice:write']::text[]);
