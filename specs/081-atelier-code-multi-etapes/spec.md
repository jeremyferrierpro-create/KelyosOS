# 081 — Atelier : moteur de code multi-étapes (ex-073c)

**Statut** : ADMISE le 29/11/2026 — décomposition de specs/073.
**Parent** : specs/073-atelier-livraison-pro. **Dépend de** : 079 + 080
(squelette docs) + 080 (design system pour la couche UI).

## Périmètre (FR du parent couverts)

FR-004 (code multi-étapes), FR-010 (choix modèle par étape — volet
code), FR-011 (budgets), FR-012/013 (provenance + isolation).

## Contexte mesuré (reporté du parent)

- `generate.ts` + `scaffold.ts` émettent scaffold Next.js+Tailwind +
  fichiers en une passe — pas de couches ordonnées, pas de tests,
  design quasi absent (couvert par 080).
- Le pipeline doit produire du code **cohérent** : imports réels,
  routes valides, aucun fichier orphelin.

## Exigences

- **FR-001** : `generate` = étapes ordonnées, chacune avec prompt et
  artefact propre :
  1. squelette projet ;
  2. couche données (schéma SQL + migrations) ;
  3. couche métier (routes/logique) ;
  4. interface (composants + pages) — consomme les tokens du design
     system (080) ;
  5. tests ;
  6. README d'installation.
- **FR-002** : chaque sous-étape est un état reprenable de la machine
  à états (jamais de régression des transitions PROVEN).
- **FR-003** : modèle par sous-étape déclaré en config ; indisponible
  → `blocked` nominé.
- **FR-004** : budgets par sous-étape (taille, appels, timeout) —
  dépassement → `blocked` raison, jamais de code tronqué silencieux.
- **FR-005** : vérification structurelle — imports résolus, routes
  déclarées, aucun orphelin ; écarts dans `verification.md`.
- **FR-006** : isolation tenant (code + données dans le projet).

## Critères d'acceptation (SC)

- **SC-001** : projet généré → les 6 familles d'étapes produisent des
  artefacts non vides et ordonnés (mesuré par verify).
- **SC-002** : code cohérent — aucune route qui importe un fichier
  absent (mesuré par la vérification structurelle).
- **SC-003** : sous-étape bloquée (budget/modèle) → état `blocked`
  raison visible, pipeline reprenable.

## Hors périmètre

Preview navigateur + ZIP installable → 082. Déploiement automatique.
