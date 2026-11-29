# 080 — Atelier : design system complet dans le livrable (ex-073b)

**Statut** : ADMISE le 29/11/2026 — décomposition de specs/073.
**Parent** : specs/073-atelier-livraison-pro. **Dépend de** : 079
(prompts/outillage doc) — peut préparer l'installation en parallèle.

## Périmètre (FR du parent couverts)

FR-005 (design complet), FR-009 (ui-ux-pro-max intégré),
FR-010 partiel (choix du modèle par étape — volet design),
FR-012 partiel (provenance tokens/prompts).

## Contexte mesuré (reporté du parent)

- `brief.style`/`brief.colors` = 2 chaînes → `globals.css` quasi vide ;
  aucun système de design, aucune maquette exploitée.
- `src/lib/atelier/maquettes/` sait générer TSX + jetons Tailwind
  depuis les variables `globals.css` — capacité existante non branchée.
- `ui-ux-pro-max-skill` (ressource externe Python+CSV BM25) non
  installée.

## Exigences

- **FR-001** : le livrable contient un design system réel : tokens
  CSS/thème, composants stylés (pas des classes vides), responsive,
  états (hover/loaded/error), ≥1 page par écran du CDC.
- **FR-002** : `brief.style`/`colors` **traduites en tokens concrets**
  (jamais citées en prose) — la traduction passe par le catalogue
  ui-ux (FR-003) ou un mapping déclaré.
- **FR-003** : `ui-ux-pro-max-skill` **adaptée et installée** :
  données CSV versionnées dans le dépôt avec provenance/licence
  (Article IX) ; recherche ré-implémentée en TS ou encapsulée derrière
  un appel borné ; **le Python n'est jamais exécuté**. Consommée par
  les prompts design/UI de l'atelier et exposée aux autres moteurs UI.
- **FR-004** : choix du modèle IA déclaré par moteur (design =
  modèle le plus adapté, ex. vision/long-contexte) ; indisponible →
  échec nominé, jamais de repli silencieux.
- **FR-005** : provenance — chaque token/composant généré porte
  (moteur, modèle, étape, catalogue consulté, date).

## Critères d'acceptation (SC)

- **SC-001** : design livré = tokens + composants stylés + page
  responsive — mesuré sur les fichiers (pas de globals.css vide).
- **SC-002** : « palette SaaS sobre » → recommandation réelle du
  catalogue ui-ux (mesuré).
- **SC-003** : modèle design indisponible → échec nominé, pas de repli.

## Hors périmètre

Génération d'images/illustrations (v1 = CSS/SVG + placeholders).
Preview navigateur → 082. Multi-stack.
