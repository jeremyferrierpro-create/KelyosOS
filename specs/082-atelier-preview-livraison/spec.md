# 082 — Atelier : preview navigateur + livraison installable (ex-073d)

**Statut** : ADMISE le 29/11/2026 — décomposition de specs/073.
**Parent** : specs/073-atelier-livraison-pro. **Dépend de** : 081
(code multi-étapes produisant un projet lançable).

## Périmètre (FR du parent couverts)

FR-006 (preview navigateur embarquée), FR-007 (livraison = projet
complet), FR-012 (honnêteté preview/vérification), SC-003/SC-007 du parent.

## Contexte mesuré (reporté du parent)

- `deliver.ts`/`zip.ts` = packaging ZIP ; `pdf.ts` gabarit A4 ;
  **aucune preview** du projet généré — l'utilisateur découvre les
  manques au moment du test.
- La preview est un **état d'étape** (serveur lancé/arrêté/erreur),
  pas une image statique.

## Exigences

- **FR-001** : après `generate` (et ré-ouvrable après `deliver`),
  l'utilisateur lance le projet généré dans un navigateur embarqué :
  stack du projet, dépendances installées (`npm install` borné),
  port dédié — arrêt propre du serveur de preview.
- **FR-002** : la preview affiche l'état RÉEL du serveur
  (démarré/arrêté/erreur + port) — jamais d'état inventé ; erreur de
  build/dépendance rapportée nommément.
- **FR-003** : le ZIP final = docs (11) + PDFs + code avec design +
  assets + README — `npm install && npm run dev` fonctionne sur
  machine propre (mesuré).
- **FR-004** : budgets — install bornée (timeout, taille), preview
  bornée ; dépassement → `blocked` nominé.
- **FR-005** : isolation tenant — la preview ne sert que les fichiers
  du projet courant, dans son tenant.

## Critères d'acceptation (SC)

- **SC-001** : preview live sur projet jetable : install → dev →
  page d'accueil affichée → arrêt propre (mesuré).
- **SC-002** : ZIP extrait sur machine propre → `npm install &&
  npm run dev` fonctionne (mesuré).
- **SC-003** : serveur de preview en échec → état `error` + raison
  affichée, jamais de faux « démarré ».

## Hors périmètre

Déploiement automatique. Boucle de feedback/annotations client (v1 =
preview lecture seule). Multi-stack.
