-- 0037 — MOTEUR VOCAL (060 / T030, FR-009/FR-015) : portée os:execute.
-- Migration ADDITIVE : une portée nouvelle accordée aux porteurs de
-- voice:write (les opérateurs vocaux déjà habilités), aucune colonne ni
-- table touchée. Même patron que 0035 : la liste vit dans SCOPE
-- (operator-account.ts GRANTABLE_SCOPES dérive de SCOPE), la migration ne
-- fait que peupler la base.
--
-- Pourquoi voice:write et pas mission:write : os:execute gouverne le POSTE
-- (ouvrir une app, lire un fichier, taper du texte) — c'est une capacité
-- vocale, pas une capacité de mission. Un porteur de mission:write sans
-- voice:write ne doit PAS pouvoir faire exécuter des actions OS par la voix.

UPDATE kernel_principals
SET "scopes" = array_append("scopes", 'os:execute')
WHERE "scopes" @> ARRAY['voice:write']::text[]
  AND NOT ("scopes" @> ARRAY['os:execute']::text[]);
