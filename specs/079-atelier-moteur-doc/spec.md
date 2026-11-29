# 079 — Atelier : moteur documentaire multi-moteurs (ex-073a)

**Statut** : ADMISE le 29/11/2026 — décomposition de specs/073
(décision propriétaire) : la spec monolithique est livrée en 5
sous-chantiers admis séparément. **Parent** : specs/073-atelier-livraison-pro.

## Périmètre (FR du parent couverts)

FR-001 (moteurs spécialisés doc), FR-002 (découpage en prompts),
FR-003 (catalogue de skills déclaratif), FR-011 (budgets/borne),
FR-012 partiel (provenance des artefacts doc), FR-013 (isolation tenant).

## Contexte mesuré (reporté du parent)

- `src/lib/atelier/docs.ts` produit 11 documents canoniques — chacun
  par **un seul appel** `callConverse` (`numPredict: 4096`,
  `MAX_DOC_CHARS` borné) → documents courts, pas de pagination.
- Machine à états `pipeline-steps.ts` PROVEN — ce chantier ajoute des
  sous-étapes document SANS casser les transitions.
- `pdf.ts` = gabarit A4 existant (réutilisable pour mesurer la
  pagination réelle du CDC).

## Exigences

- **FR-001** : moteur doc dédié par famille ; CDC = génération
  multi-sections en plusieurs passes (squelette → sections →
  cohérence croisée → relecture) visant 50-100 p. A4 équivalent
  (~40-80k car. agrégés).
- **FR-002** : découpage déclaratif — plan de sections → chaque
  section générée séparément (prompt borné) → assemblage →
  relecture de cohérence ; journalisé (sections, tailles, modèles).
- **FR-003** : catalogue de skills déclaratif (règles rédactionnelles,
  gabarits, contraintes métier) consommé par les prompts — donnée,
  pas code caché.
- **FR-004** : les 11 documents obligatoires listés en UN endroit ;
  `verify` contrôle la présence réelle et la non-vacuité de chacun.
- **FR-005** : analyse métier — relecture croisée (CDC↔architecture,
  critères d'acceptation, devis↔CDC) ; écarts rapportés dans
  `verification.md`, jamais corrigés en silence.
- **FR-006** : budgets par doc/section (taille, nb d'appels, timeout)
  — dépassement → `blocked` avec raison, jamais de doc tronqué.
- **FR-007** : provenance par artefact (moteur, modèle, étape, date) ;
  isolation tenant (données du projet restent dans son tenant).

## Critères d'acceptation (SC)

- **SC-001** : CDC ≥ 50 pages A4 équivalent mesuré en pagination PDF
  + 11 documents présents et non vides (mesuré par verify).
- **SC-002** : une section générée séparément puis assemblée →
  cohérence vérifiée par relecture, écarts listés dans
  verification.md.
- **SC-003** : budget dépassé → étape `blocked` raison nommée,
  aucun document tronqué.
- **SC-004** : chaque artefact doc porte provenance complète ;
  tenant d'un projet jamais mélangé.

## Hors périmètre

Reporté aux sous-chantiers : design system (080), code multi-étapes
(081), preview+ZIP (082), devis→ERP (083). Génération d'images.
Multi-stack au-delà de Next.js+Tailwind.
