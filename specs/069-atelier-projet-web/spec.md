# 069 — Atelier : usine à projet web de bout en bout

**Statut** : ADMISE le 18/11/2026 — demande propriétaire : « un outil
IA permettant, à l'aide de ses applications, de développer un projet
numérique de bout en bout, de l'idée à la livraison, selon le pipeline
AIDF ».
**Origine** : audit applications du 18/11 — KelyOS a 15 apps et toute
la plomberie (missions orchestrées, #09, routines, mémoire 068, RAG
#22, routes `/api/dev/*`, `.aidf/` + `specs/`) mais **aucune ne produit
un projet client de A à Z**. L'app `production` (specs/042) est un hub
de lecture seule — elle devient l'**Atelier**.

## Contexte mesuré (audit du 18/11)

- Apps dock : dashboard, workspaces, crm, erp, code, terminal, files,
  notes, calendar, settings, diagrammes, maquettes, mail, production,
  dev — **15 apps**, toutes consommables.
- `production` = hub chaîne client (brief → CDC → maquettes → prix →
  devis → acompte → livraison), **lecture agrégée, jamais d'écriture**
  (specs/042, P066 redéfinie).
- `diagrammes` rend Mermaid + modèle de schéma ; `maquettes` exporte
  du TSX gouverné ; `/api/dev/{git,db,files,envs,sandbox,ops}` existent
  (specs/062) ; github MCP référencé au catalogue connecteurs.
- Missions orchestrées + state machine + journal = moteur de pipeline
  avec reprise après crash et audit — **réutilisé tel quel** pour les
  étapes du projet client.
- Approbations #09 = consentement humain par action sensible.
- Aucune génération PDF, aucun scaffolder de projet, aucune écriture
  GitHub — les trois manques majeurs.

## Exigences

- **FR-001 — Brief structuré → cahier des charges** : l'utilisateur
  saisit un mini-CDC (idée, domaine d'activité, style, couleurs,
  objectif, contraintes) ; KelyOS génère le CDC complet en markdown
  (vision, périmètre, fonctionnalités, charte graphique, critères
  d'acceptation) via le cerveau `converse`, validé par zod, versionné.
- **FR-002 — Pipeline projet AIDF** : chaque projet client est un
  pipeline de **6 étapes** — `specify → plan → tasks → generate →
  verify → deliver` — précédées de la **saisie initiale du brief**
  (création du projet, `stage=brief`, pas une étape orchestrée).
  Chaque étape = une transition atomique sur `prd_project_steps`
  (même patron que les missions orchestrées : états, reprise,
  journal) ; une vue temps réel montre l'étape courante, les
  artefacts produits, les blocages et des **compteurs réels**
  (étapes done/total, docs générés/total). Aucune relance
  automatique (constitution).
- **FR-003 — Documents générés en markdown** : arborescence projet
  (`docs/` : CDC, planning/échéancier, devis, mentions légales,
  MCD/MLD, schéma SQL, architecture, README) générée pas à pas,
  chaque fichier relisible et éditable avant livraison.
- **FR-004 — Export PDF professionnel** : tout document markdown →
  PDF avec mise en page Kelyos (charte, logo, mentions légales
  obligatoires en pied de page). Génération à la demande, jamais
  bloquante pour l'édition.
- **FR-005 — Code 100% + stack adaptée** : à l'étape `generate`,
  KelyOS produit l'arborescence complète du projet (framework et
  stack choisis selon le domaine — justifiés dans le plan) :
  composants, routes, schéma SQL, tests, README d'installation.
  Borné par projet (taille max documentée), jamais de secret dans
  le code généré.
- **FR-006 — Livraison** : bundle ZIP du dossier projet (docs +
  code + PDF) téléchargeable ; push GitHub du dépôt projet —
  **toujours sous approbation #09**, jamais automatique ; le dépôt
  porte le nom du projet.
- **FR-007 — Voix et actions exécutables** : les applications de
  l'Atelier sont exposées comme intentions vocales `atelier.*` dans
  le catalogue `catalog-voice` : briefing d'avancement, lancement
  d'étape, génération d'un document, export PDF, livraison — chaque
  intention à effet de bord passe par la chaîne #09 existante
  (proposals → decision → apply, usage unique). **Périmètre 069 =
  `atelier.*` uniquement** ; l'audit des autres apps du dock sans
  intention vocale est produit (écarts documentés), mais leurs
  intents relèvent de features dédiées. Principe directeur :
  **toute app du dock DOIT pouvoir être nommée et déclenchée à la
  voix** — les apps sans intention vocale sont un écart à résorber,
  pas une exception.
- **FR-008 — Honnêteté** : chaque artefact généré porte sa
  provenance (étape pipeline, modèle, date) ; un document non
  généré n'est jamais affiché comme tel ; les échecs d'étape sont
  des états visibles, pas des silences ; compteurs d'avancement
  réels.

## Critères d'acceptation (SC)

- **SC-001** : un brief complet → CDC markdown généré et relisible
  en moins de 5 min, sans saisie technique — mesuré live.
- **SC-002** : le pipeline affiche l'étape courante en temps réel
  et survit à un redémarrage serveur (reprise mission orchestrée)
  — mesuré.
- **SC-003** : un document → PDF aux couleurs KelyOS avec logo et
  mentions légales — mesuré sur fichier produit.
- **SC-004** : un mini-projet aboutit à un dossier livrable :
  docs + code + README + ZIP + push GitHub effectif sous #09 —
  mesuré live sur un projet jetable.
- **SC-005** : « Kelyos, où en est le projet X ? » et « lance
  l'étape plan du projet X » fonctionnent à la voix via #09 —
  mesuré.
- **SC-006** : aucune donnée d'un projet client ne fuit vers un
  autre tenant/principal — isolation testée comme partout.

## Hors périmètre (reporté)

- Marketplace de templates de projets (v1 = pipeline générique).
- Déploiement automatique de l'app générée (livraison = code +
  docs ; déployer chez un hébergeur = phase ultérieure).
- Collaboration multi-utilisateurs sur un même projet (v1 =
  propriétaire du tenant).
- Renommage de l'`id` interne `production` — le libellé devient
  « Atelier », l'id reste stable (stabilité routes/sélecteurs).
