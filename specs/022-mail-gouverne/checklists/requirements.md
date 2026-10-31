# Checklist des exigences — feature 022 (P057 · Mail #18)

Contrôle de complétude **avant** implémentation, comme pour 014→021. Une ligne sans `[x]` est une
raison de ne pas écrire la première ligne de code.

## Spécification

- [x] Chaque exigence est **mesurable** (FR-001→FR-017, SC-001→SC-008) et renvoie à un test ou à une
  assertion de preuve live.
- [x] Le terrain est **mesuré**, pas supposé : `smtp` = 0 dans `src/`, aucune dépendance, aucune clé
  `SMTP*`, `crm_contacts.email` nullable, 29 `pgTable(`, 21 groupes de routes, `SCOPE` = 16.
- [x] Le **blocage** est nommé (`BLOCKED`, `smtp_not_configured`) et **n'est pas** présenté comme une
  livraison : le statut du moteur reste `CONTRACT-PROVEN`, jamais `PROVEN-LIVE`.
- [x] Aucun `NEEDS CLARIFICATION` : les cinq décisions (D1→D5) sont tranchées **par mesure et par
  mandat**, et écrites dans `spec.md` § 8.
- [x] Les **limites** (pas d'envoi, pas de réception, pas de connecteur, pas de pièce jointe) sont
  écrites **dans** la spec, pas découvertes à la relecture.
- [x] Le **destinataire** ne peut pas venir du client (D4) : le contrat d'entrée ne porte ni `to`, ni
  `from`, ni `tenantId`, ni `principalId`.
- [x] La **décision humaine** est un préalable explicite, horodaté et attribué, jamais implicite.
- [x] La **péremption** est dérivée (D3), jamais stockée.

## Architecture

- [x] Cinq étages, patron du dépôt : modules **PURs** → dépôt **tenant-first** → routes **gouvernées**
  → client **pur** → vue **additive**.
- [x] Aucune nouvelle `AppId`, aucun thème, aucune fenêtre : la section vit **dans** `Facturation.tsx`.
- [x] Une **seule** migration additive (`0021`), `drizzle/meta/_journal.json` **non touché**.
- [x] Le transport est **isolé** derrière une interface : aucun appelant ne connaît SMTP.
- [x] Les bornes viennent d'**une seule source** (`mail/limits.ts`), reprises par les `CHECK` de base
  et comparées **réellement** par `scripts/apply-0021.mjs`.

## Gouvernance

- [x] Admission `P057` dans `specs/REGISTRE.md` **avant** ce plan (FR-004).
- [x] Aucune relance automatique, aucune exécution implicite : l'expédition est **demandée**.
- [x] Isolation multi-tenant : `tenant_id` **premier paramètre** partout, cross-tenant = `not_found`.
- [x] Aucun montant inventé : les totaux sont calculés par `erp/money.ts` sur les lignes lues.
- [x] Aucun commit/push sans demande explicite.

## Porte

- [x] `tsc --noEmit` EXIT 0 exigé.
- [x] Suite complète verte exigée, socle **1853** tests **non régressé**.
- [x] `eslint --max-warnings=0` sur les fichiers livrés exigé.
- [x] Catalogue `#18` mis à jour **avec** la bonne nuance (`IMPLEMENTED`/`CONTRACT-PROVEN`), et les
  épingles (`evidence.test.ts`, `catalogue.test.ts`) mises à jour **dans la même décision**.
