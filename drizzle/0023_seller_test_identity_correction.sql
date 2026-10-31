-- ============================================================================
-- 0023_seller_test_identity_correction.sql
-- Feature 027 — CORRIGE les deux valeurs du vendeur de test que 0022 avait semées à l'envers.
-- ============================================================================
-- POURQUOI CE FICHIER EXISTE, et pas une retouche de 0022 : 0022 est APPLIQUÉE et enregistrée
-- (`drizzle.__drizzle_migrations`, hash `00dad846f4f4`, 30/10/2026). En modifier le texte
-- changerait son hash, donc la ferait rejouer comme une migration neuve — et une migration qui
-- rejoue n'est plus additiva. La correction est donc un nouveau pas, nommé et prouvable.
--
-- CE QUE LA BASE NE POUVAIT PAS SAVOIR AU MOMENT DE 0022 : le module pur `src/lib/company/profile.ts`
-- a été écrit APRÈS, et ses calculs ont contredit deux valeurs semées « au pinceau » :
--
--   1. `vat_number = 'FR00000000000'` — FAUX à la règle française. La clé d'un numéro de TVA
--      français est `clé = (12 + 3 × (SIREN mod 97)) mod 97`. Pour le SIREN de test `000000000`,
--      la clé est `(12 + 0) mod 97 = 12`, pas `00`. Le vendeur de test échouait DONC sa propre
--      garde : impossible de l'utiliser comme preuve d'émission, alors que c'est son seul rôle.
--      Valeur corrigée : `FR12000000000`.
--
--   2. `iban = 'FR0000000000000000000000000'` et `bic = 'XXXXXXXX'` — un IBAN dont les deux
--      chiffres de contrôle sont `00` ne passe jamais ISO 13616 (le reste mod 97 doit valoir 1),
--      et `XXXXXXXX` est un BIC de fantaisie. Aucun texte obligatoire d'une facture n'exige un IBAN :
--      la mention « virement » est optionnelle. Un champ bancaire invalide stocké ne peut produire
--      qu'un refus aval incompréhensible. Les deux valeurs passent donc à NULL, et le module pur
--      accepte une identité sans coordonnées bancaires.
--
-- CE QUE CE FICHIER NE FAIT PAS, et c'est délibéré :
--   * il n'ajoute PAS de `CHECK` arithmétique sur la clé de TVA. La règle vit déjà dans
--     `profile.ts`, et une seconde implémentation en SQL est une seconde vérité — la divergence
--     entre les deux serait exactement le bug qu'on cherche à éviter. La base garde ses `CHECK`
--     de FORME (pays ISO, chiffres du SIREN) ; l'arithmétique et le jugement relèvent du module ;
--   * il ne touche AUCUNE ligne réelle : le filtre `is_test_data` est dans le WHERE de chaque
--     statement, et le script d'application vérifie que les 6 espaces résidus sans identité ne
--     sont pas modifiés.
-- ============================================================================

-- 1. Corriger la clé de TVA du vendeur de test (règle française : 12 + 3 × (SIREN mod 97), mod 97).
UPDATE "kernel_tenants"
   SET "vat_number" = 'FR12000000000'
 WHERE "is_test_data" = true
   AND "siren" = '000000000'
   AND "vat_number" = 'FR00000000000';
--> statement-breakpoint

-- 2. Retirer les coordonnées bancaires invérifiables semées par 0022 : elles ne sont exigées
--    par aucun texte, et leur invalidité ne pouvait que se retourner contre l'utilisateur.
UPDATE "kernel_tenants"
   SET "iban" = NULL,
       "bic"  = NULL
 WHERE "is_test_data" = true
   AND "iban" = 'FR0000000000000000000000000';
--> statement-breakpoint

-- 3. Documenter la colonne, pour que la règle ne dépende pas d'un commentaire dans un fichier.
--    Un `COMMENT ON` n'écrit aucune donnée : il laisse dans le catalogue la preuve de QUELLE
--    règle a été appliquée, à celui qui relira la base sans lire le dépôt.
COMMENT ON COLUMN "kernel_tenants"."vat_number" IS
  'Numéro de TVA intracommunautaire du vendeur. Pour un numéro FR, la clé des 2 premiers chiffres
   après le pays est calculée : (12 + 3 × (SIREN mod 97)) mod 97 — règle vérifiée, pas supposée.
   La forme est contrôlée en base, le calcul l''est dans src/lib/company/profile.ts (source unique).
   Un numéro d''un autre État membre se contrôle via VIES, qui n''est pas appelé ici.';
