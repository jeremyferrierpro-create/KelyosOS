# Implementation Plan: Suite d'applications de dev web (062 / P086)

**Branch**: `062-atelier-developpeur` | **Date** : 16/11/2026 | **Spec** : `spec.md`

## Summary

Construire la suite d'applications de développement web dans le dock
Kelyos à partir de l'audit des modules de formation DWWM : chaque module
→ capacité → application(s) Kelyos interconnectées, utilisables à la
souris et à la voix. **Production web (specs/042)** est le hub central
du pipeline projet (FR-000). La base de données est **partiellement
adéquate** — voir § Inventaire DB : les 11 compétences canoniques sont
en base, mais **0 chunk de contenu** et **aucun catalogue des 20 modules
thématiques**.

## Audit DWWM mesuré (FR-001 — premier livrable)

### Corpus réel : `D:\FORMATION\` (45 279 fichiers)

| Module | Fichiers | Domaine | Capacité → app candidate |
|---|---|---|---|
| DOCKER | 4 340 | Conteneurs | `dev.envs` — environnements Docker par projet (« VM ») |
| PHP | 2 860 | Backend PHP | `dev.editor` + exécution PHP gouvernée |
| infra_reseaux_hard_soft | 1 018 | Réseaux/systèmes | `dev.ops` — diagnostic, monitoring borné |
| hebergement | 723 | Déploiement | `dev.deploy` — pipelines de mise en ligne |
| GIT | 672 | Versioning | `dev.git` — client Git gouverné (status/diff/commit #09) |
| JAVASCRIPT | 270 | Langage | `dev.editor` (support langage) |
| html_css | 187 | Front statique | `dev.editor` + aperçu navigateur |
| CONCEPTION | 87 | Modélisation | → atelier diagrammes #25 **existant** |
| java | 58 | Backend Java | `dev.editor` (support) |
| LINUX | 49 | Systèmes | `dev.ops` (commandes bornées) |
| SQL | 40 | Données | `dev.db` — client SQL gouverné lecture |
| algo | 35 | Algorithmique | `dev.sandbox` — exécution bornée de scripts |
| POSITIONNEMENT | 34 | Agence/prestation | → Production web hub (devis, positionnement) |
| CNIL_RGPD | 28 | Conformité | → harnais AIDF (065) + checks projet |
| CAHIER DES CHARGES | 12 | Cadrage | → Production web (brief→CDC existant) |
| ANGLAIS | 12 | Langue | hors périmètre dev (à trancher) |
| GESTION DE PROJET | 8 | Pilotage | → Production web hub / bureau projet (063 fusionné) |
| PRO | 7 | Professionnel | → notes/RGPD projet |
| IA | 1 | IA | → skills AIDF (064) |
| STAGE | — | Stage | hors périmètre produit |

`docs/MODULES/` (9 700 fichiers, 18 dossiers) = **sous-ensemble** du
corpus D:\FORMATION — la source de vérité est D:\FORMATION.

### Inventaire DB (mesuré le 16/11)

| Table | Contenu | Verdict |
|---|---|---|
| `dwwm_modules` | **11/11** compétences canoniques (AT1-C1..C5, AT2-C1..C5, MET-C1) | ✅ complet |
| `dwwm_chunks` | **0 ligne** — RAG vide | ❌ contenu des cours non indexé |
| catalogue modules thématiques | **inexistant** — pas de table pour les 20 modules | ❌ à créer |
| progression/exercices/évaluations | **inexistant** | ❌ à créer si le besoin l'exige |

**La base ne correspond pas encore aux besoins de 062** : il faut un
catalogue `dwwm_module_catalog` (20 modules ↔ compétences AT↔ apps
candidates) et l'ingestion des chunks (au moins les modules à forte
valeur : GIT, DOCKER, SQL, CONCEPTION, html_css, JAVASCRIPT).

## Architecture

- **Apps candidates v1** (ordre de valeur/dépendance) :
  1. `dev.git` — client Git gouverné (plus petit, déjà outillé)
  2. `dev.db` — client SQL lecture bornée
  3. `dev.envs` — environnements Docker par projet
  4. `dev.editor` — éditeur + aperçu (le plus gros)
  5. `dev.sandbox` — exécution bornée de scripts
  6. `dev.ops` — diagnostic borné
- Chaque app : `AppId` dans `apps.ts`, groupe dock « Développement »,
  intents `dev.*` dans `lib/apps/actions.ts` (read auto `*:read`,
  write/exécution #09), routes `/api/dev/*` sous `runGuarded`.
- **Production web (042)** = hub : les apps y déposent artefacts
  (specs, code, requêtes SQL, environnements) — jamais de court-circuit.

## Phases (tasks à découper par `/speckit.tasks`)

- **P1 Inventaire** : table `dwwm_module_catalog` (migration 0039) +
  script d'ingestion catalogue (20 modules ↔ codes AT ↔ apps) +
  ingestion chunks prioritaire (modules dev à plus forte valeur).
- **P2 Noyau suite** : groupe dock « Développement », `dev.git` +
  `dev.db` en lecture (premières apps prouvables), intents vocaux.
- **P3 Approfondissement** : `dev.envs` (Docker par projet), `dev.editor`,
  `dev.sandbox` (exécution bornée — décision sécurité : liste blanche
  d'interpréteurs, cwd confiné sous workspace projet specs/039).
- **P4 Intégration hub** : branchement des apps dans Production web,
  artefacts projet, voix de bout en bout.

## Constitution gates

- Isolation tenant sur toute route `/api/dev/*` ; écritures #09.
- Aucune exécution de code utilisateur sans sandbox confiné (specs/039).
- Pas de secrets dans les chunks indexés (hygiène avant stockage —
  déjà prévu par `dwwm_chunks.chunkText`).
- Budget VRAM : pas de nouveau modèle résident ; code = on-demand existant.

## Risques

- **Volume** : 45k fichiers — l'ingestion chunks doit être **bornée et
  priorisée** (jamais full-corpus d'un coup ; modules à valeur d'abord).
- **Exécution de code** (`dev.sandbox`, `dev.ops`) = surface à risque
  maximale → deny-list + confinement workspace + #09 + timeouts durs.
- **docs/MODULES vs D:\FORMATION** : divergence possible — la source
  canonique est D:\FORMATION, docs/ = copie de travail.
