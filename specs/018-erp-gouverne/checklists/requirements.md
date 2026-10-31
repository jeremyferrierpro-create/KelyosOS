# Specification Quality Checklist: ERP gouverné (devis, factures, encaissements) + mini-application Facturation

**Purpose**: valider la complétude et la qualité de la spec avant de la considérer close
**Created**: 2026-10-29
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] Pas de HOW imposé dans les FR — les exigences décrivent des garanties **observables** (numéro unique par tenant, intégrité HT/TVA/TTC, cycle d'états, capacité d'encaissement, isolation tenant) ; l'architecture (modules purs, dépôt, routes, client, UI) est renvoyée au § Architecture.
- [x] Centrée sur la valeur — un opérateur établit, convertit et encaisse ses documents commerciaux **dans son espace**, et ce que son ERP produit appartient à son tenant. Le moteur `#15` n'existait que sur le papier (preuves fantômes levées en feature 017).
- [x] Lisible par un non-technicien — les histoires sont des parcours d'opérateur (« ma facturation », « un devis devient une facture », « je ne vois pas les factures de l'autre », « une facture ne peut pas être payée deux fois au-delà de son total »).
- [x] Sections obligatoires présentes (Contexte mesuré, User Scenarios, Edge Cases, Requirements, Entités, Architecture, Défauts corrigés, Success Criteria, Assumptions, Limites).
- [x] Les **défauts réels** trouvés en preuve live sont documentés dans une section dédiée, avec leur cause et leur verrou — pas dissimulés dans les notes.

## Requirement Completeness

- [x] Aucun marqueur `[NEEDS CLARIFICATION]` — les ambiguïtés réelles ont été tranchées par mesure : (a) `#15` n'a ni fichier ni route, donc il faut le **construire** ; (b) la conversion devis→facture est un lien de traçabilité (`source_quote_id`), pas une copie anonyme ; (c) le solde/retard est **dérivé à la lecture**, aucun champ « payé » stocké.
- [x] FR testables — FR-001..FR-018 ↔ `erp-pure.test.ts` (39), `repository.test.ts` (25), `documents/route.test.ts` (28), `convert/route.test.ts` (9), `payments/route.test.ts` (17), `finance/route.test.ts` (9), `erpClient.test.ts` (10) et `scripts/verify-erp-live.ts` (11 assertions étiquetées T-A→T-K).
- [x] SC mesurables — 401 sans session, 403 sans portée `erp:*`, 0 fuite inter-tenant (lecture cross-tenant = absence), 0 doublon de numéro intra-tenant, 0 numéro partagé inter-tenant, total = HT + TVA garanti par `CHECK` en base, 0 encaissement au-delà du solde, 0 résidu.
- [x] SC agnostiques technologiquement — aucune table ni framework nommés dans les SC.
- [x] Scénarios d'acceptation définis — création/lister, cycle de statut, conversion, encaissement partiel/total, finance par devise, isolation tenant.
- [x] Cas limites identifiés — session expirée, `limit` hors bornes, cross-site, taux TVA hors liste, montant flottant/négatif, quantité en centièmes, transition illégale, conversion d'un devis déjà converti, paiement d'un brouillon, suppression d'un document payé, course d'allocation de numéro, `total ≠ HT + TVA`.
- [x] Périmètre borné — **exclus** : notes de frais, relances automatiques, export PDF, multi-exercice comptable, TVA multi-taux par ligne, preuve navigateur.
- [x] Dépendances et hypothèses identifiées — `runGoverned`/`resolveAuth`/`requireScope`/`assertTrustedOrigin`/`mustParse`/`PaginationSchema`, `kernel_tenants`/`kernel_principals`/`crm_contacts`, portées `erp:*` accordées par la migration, base sans documents ERP préexistants.

## Feature Readiness

- [x] Chaque FR a un critère d'acceptation observable (test unitaire pur, contrat de route ou assertion live).
- [x] Les parcours principaux sont couverts — créer un devis, l'accepter, le convertir en facture, encaisser partiellement puis soldé, lire la finance, ne pas voir les documents des autres.
- [x] Les résultats mesurables sont atteints (voir § Notes).
- [x] Aucun détail d'implémentation ne fuit dans les FR.
- [x] L'**honnêteté de statut** est respectée : la preuve navigateur manquante est déclarée `NON_PROVEN` ; la course d'allocation est prouvée atomique en base mais non chronométrée ; les deux défauts corrigés sont nommés.

## Notes (exécution mesurée, 2026-10-29)

- **Migration** : `drizzle/0018_erp_governed.sql`, **15** instructions (14 points d'arrêt), `IF NOT EXISTS` partout, `drizzle/meta/_journal.json` **non touché**. Quatre tables : `erp_documents`, `erp_document_lines`, `erp_payments`, `erp_number_sequences`. Unicité `(tenant_id, number)`, PK de séquence `(tenant_id, kind, year)`, `CHECK` kind/statut/monnaie/centimes/total/arrondi/TVA — **vérifiés en base** par la preuve live (T-D/E/F retournent bien `23514`).
- **Portées** : `erp:read`, `erp:write` (`SCOPE` dans `src/lib/kernel/types.ts`) ajoutées idempotemment aux principaux portant `project:write`.
- **Types** : `tsc --noEmit` → **EXIT 0**.
- **Tests ERP** : **137** tests verts (8 fichiers, `evidence.test.ts` inclus portant le total à 146). Suite complète : **1385 passés / 22 ignorés / 0 échec** (111 fichiers), aucun échec résiduel.
- **Preuve live** : `scripts/verify-erp-live.ts` → **11 OK / 0 KO** sur **Neon réel**, tenants éphémères, **résidu zéro vérifié** (T-K). Numérotation atomique prouvée sous 5 écritures concurrentes (FA-2026-0001..0005, uniq=5/5, T-B).
- **Défaut réel n° 1 trouvé par la preuve live** : `SQLSTATE 42725 operator is not unique: unknown + unknown` — le total était calculé en SQL comme `${subtotal} + ${tax}` entre deux paramètres non typés. Corrigé : somme calculée **hors SQL** (un seul paramètre typé), le `CHECK` de base continuant de vérifier `total = HT + TVA`. **Verrouillé** par `repository.test.ts` (`params` contient le total calculé + regex interdisant `$n + $m`).
- **Défaut réel n° 2 trouvé par la preuve live** : sur `neon-http`, `db.execute()` renvoie `{ rows, fields, … }` et **non un tableau nu** ; le dépôt lisait `rows[0]?.id` sur cet objet → toujours `undefined` → **tout** create retournait « séquence épuisée » (409). Invisible en unitaire car le fake renvoyait un tableau. Corrigé par le helper `executeRows<T>()` aux 4 sites d'`execute()` ; le fake de test renvoie désormais `{ rows }` (fidèle à neon-http) pour **verrouiller** le déballage.
- **Reste NON_PROVEN** : preuve **navigateur** du parcours Facturation (aucun écran capturé).
- **Catalogue** : l'entrée `#15` (`erp-engine`) passe de `PLANNED`/`NOT_PROVEN`/`evidence: []` (preuves fantômes levées en feature 017) à **`PROVEN`/`PROVEN-LIVE`** avec ses preuves réelles (modules purs, dépôt, 4 routes, 4 tables, `scripts/verify-erp-live.ts`). La liste épinglée `withoutExactProof` de `evidence.test.ts` est mise à jour en conséquence (#15 retiré) ; l'invariant G1 reste vert.
