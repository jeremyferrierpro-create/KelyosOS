# 083 — Atelier : devis CDC → écriture ERP gouvernée (ex-073e)

**Statut** : ADMISE le 29/11/2026 — décomposition de specs/073.
**Parent** : specs/073-atelier-livraison-pro. **Indépendant** des
sous-chantiers 079-082 — peut être planifié en premier si priorisé.

## Périmètre (FR du parent couverts)

FR-008 (devis → écriture ERP), FR-013 (isolation tenant), SC-004 du parent.

## Contexte mesuré (reporté du parent)

- Le CDC produit un devis (prestations, budget, acompte, conditions)
  en document — **aucun lien** avec l'ERP aujourd'hui.
- ERP : `src/lib/erp` + `/api/erp/*` — documents, finance, installments,
  payments — routes gouvernées (session + scopes + #09 si requis).

## Exigences

- **FR-001** : la partie financière du CDC est extraite (montants,
  lignes de prestation, acompte, conditions — champs déclarés, jamais
  parsés en prose libre) puis enregistrée dans l'ERP comme
  document/devis **du tenant du projet** — via les routes
  `/api/erp/*` gouvernées, jamais en écriture directe DB.
- **FR-002** : provenance conservée — le document ERP référence le
  projet atelier (id + slug) ; le CDC référence l'id du document ERP.
- **FR-003** : écriture sensible → #09 si la route l'exige ; sinon
  scope `erp:*` + audit comme les autres écritures gouvernées.
- **FR-004** : idempotence — rejouer l'étape ne crée pas de doublon
  de devis (clé d'unicité projet↔document déclarée).
- **FR-005** : échec ERP → `blocked`/`verification.md` avec raison
  nommée — jamais de devis « enregistré » sans preuve serveur.
- **FR-006** : isolation — tenant du projet uniquement ; aucun
  accès croisé.

## Critères d'acceptation (SC)

- **SC-001** : projet avec devis → document visible dans l'ERP du
  tenant (mesuré en base + UI ERP).
- **SC-002** : rejeu de l'étape → pas de doublon (mesuré).
- **SC-003** : route ERP en échec → raison nommée dans
  verification.md, aucune écriture fantôme.
- **SC-004** : tenant B ne voit jamais le devis du tenant A.

## Hors périmètre

Facturation/paiements au-delà du devis (relève des specs ERP
existantes). Devis multi-devises.
