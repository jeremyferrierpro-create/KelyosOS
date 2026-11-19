# Spec 062 — Atelier développeur : suite d'applications web spécialisées

> **Statut : RÉ-ADMise puis PRÉCISÉE le 16/11/2026 — audit FR-001
> MESURÉ, plan.md produit, à taskifier.**
> Reconstruction après perte + **clarification propriétaire du 16/11** :
> le besoin réel est l'audit des modules de formation (DWWM) pour créer
> des **applications spécialisées de développement web**, regroupant
> tous les outils nécessaires — outils **qui n'existent pas encore** —
> dans le **dock Kelyos**, interconnectées, utilisables **à la voix et
> de manière traditionnelle**.

## Contexte (mesuré)

- `docs/MODULES/` **DWWM** : ~9 700 fichiers, **18 modules** de formation
  audités le 15/11 (C-135) — la matière première des apps à créer.
- Machine : Docker 29.8.2, Git, StarUML, Bruno, Looping.exe,
  VS Code / Qoder / Devin ; « VM » = environnements Docker par projet.
- Existant réutilisable : applications Kelyos (`APP_MAP`), dock,
  workspace sandbox `specs/039`, moteur #25 atelier diagrammes,
  #29 tarification, routes `/api/*` gouvernées, catalogue vocal Phase 6.
- **Décision d'architecture actée (15/11)** : AIDF = gouvernance,
  Ollama = inférence.

## Exigences

- **FR-000** **Application existante à intégrer et améliorer** (précision
  propriétaire du 16/11) : **Production web** (`specs/042`, P066) — hub
  déjà codé (`Production.tsx`, `ProductionSection.tsx`, routes
  `/api/production/*`) qui orchestre brief → CDC → maquettes → prix →
  devis → acompte → livraison en consommant CRM/ERP/agenda/mail.
  Dans la suite 062 elle devient l'**application centrale du pipeline
  projet** : à intégrer au groupe « Développement » du dock, à relier
  aux apps dev (maquettes, diagrammes, code) et à faire evoluer avec
  elles — pas à réécrire, à faire grandir.
- **FR-001** Audit des modules DWWM → cartographie des capacités
  (quoi produire, avec quels outils) — livrable documenté, pas de code.
  **FAIT le 16/11** : corpus réel `D:\FORMATION\` = 20 modules /
  45 279 fichiers (docs/MODULES = sous-ensemble 9 700) ; cartographie
  module→capacité→app dans `plan.md` § Audit. **Base mesurée** :
  `dwwm_modules` 11/11 compétences OK ; `dwwm_chunks` **0 ligne** ;
  aucun catalogue des 20 modules thématiques → migration requise.
- **FR-002** Conception de la **suite d'applications de dev web** :
  chaque outil nécessaire devient une application Kelyos (AppId + dock),
  regroupée dans un groupe « Développement » du dock.
- **FR-003** Interconnexion : les apps partagent artefacts/projets
  (specs, code, maquettes, diagrammes, devis) via les routes gouvernées
  existantes — jamais de silo. **Production web (FR-000) est le hub
  naturel de cette interconnexion** : le pipeline deal → production y
  est déjà câblé, les apps dev viendront s'y brancher.
- **FR-004** Double usage : chaque app utilisable à la souris **et** à
  la voix (intents `dev.*` dans `lib/apps/actions.ts`, read auto /
  write #09 selon la politique Phase 6).
- **FR-005** Environnements Docker par projet (« VM ») : provisionnement
  gouverné #09, cycle de vie borné, isolation par projet.
- **FR-006** `[NEEDS CLARIFICATION]` Liste exacte des apps à créer —
  dépend de l'audit FR-001 (candidates : éditeur, terminal, Git,
  diagrammes, API client, déploiement…).
- **FR-007 — TRANCHÉE le 16/11** : specs/063 « bureau projet » est
  **fusionnée ici** (décision propriétaire : « même chose »). Le bureau
  projet = l'**espace de travail des projets de dev** au sein de la
  suite : chaque projet client/regroupe ses specs, artefacts,
  environnements Docker et sessions — adossé à `kernel_projects` +
  `specs/039` (sandbox projet isolé) existants.

## État

**Clarifiée le 16/11 — à planifier** (`/speckit.plan` après accord sur
FR-006). Ne pas implémenter avant l'inventaire FR-001.
