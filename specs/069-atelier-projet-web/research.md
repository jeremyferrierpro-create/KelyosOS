# Research — specs/069 Atelier

Toutes les décisions ci-dessous sont **mesurées sur le dépôt** (18/11/2026),
pas supposées.

## D-1 Moteur de pipeline : missions orchestrées vs table dédiée

- **Décision** : table dédiée `prd_project_steps` avec transitions
  atomiques conditionnelles (même patron SQL que `kernel_orchestrated_*`),
  PAS réutilisation directe des missions kernel.
- **Rationale** : une mission kernel = un objectif agentique avec steps
  LLM ; une étape Atelier = un artefact déterministe (générer un doc,
  produire un ZIP). Le modèle `prd_project_steps(state, artifact_id,
  attempts, blocked_reason)` est plus simple et garde l'audit.
- **Alternatives** : réutiliser `orchestrated_missions` — rejeté : le
  schéma impose des steps LLM et du replanning, hors sujet pour un
  pipeline documentaire.

## D-2 Génération de contenu : Ollama `converse` vs template statique

- **Décision** : génération LLM (`converse`) pour le CDC, le plan, le
  code et les docs rédigés ; templates déterministes pour la structure
  (squelettes de fichiers, en-têtes PDF, mentions légales).
- **Rationale** : le contenu est créatif par nature ; la structure ne
  l'est pas. Même patron que l'extracteur 068 et le briefing routines.
- **Garde** : sortie zod-validée, bornée (taille max doc), jamais de
  secret, provenance (modèle/date/étape) stockée avec l'artefact.

## D-3 PDF : pdfkit vs Playwright

- **Décision** : **Playwright Chromium `page.pdf()`** sur un HTML
  template (CSS Kelyos inline, logo SVG, mentions légales fixes).
- **Rationale** : Playwright est déjà dépendance du projet (e2e) ; le
  rendu HTML→PDF donne une mise en page professionnelle réelle
  (polices, sauts de page, en-tête/pied) là où pdfkit impose un layout
  manuel fragile. Le template HTML est réutilisable pour l'aperçu.
- **Alternative** : `@react-pdf/renderer` — rejeté : nouvelle dépendance
  lourde, moins fidèle au design system Kelyos.

## D-4 Stack générée : choix par domaine

- **Décision** : stack **par défaut Next.js + TypeScript + Tailwind +
  Drizzle/Neon** (la stack KelyOS elle-même) ; le plan généré JUSTIFIE
  le choix et peut proposer une alternative (ex. site vitrine →
  Astro statique) si le domaine le justifie.
- **Rationale** : cohérence avec l'existant, réutilisation des patrons
  (routes gouvernées, zod, tests vitest) dans le code généré ; un
  générateur multi-stack = complexité non bornée.

## D-5 Voix : intents `atelier.*` dans catalog-voice

- **Décision** : ajouter un bloc `ATELIER_ACTIONS` à
  `src/lib/voice/catalog-voice.ts` + dispatch dans la route voix ;
  chaque action à effet de bord crée une proposition #09 (patron
  voicestudio/aidf existant).
- **Rationale** : FR-007 exige que TOUTE app soit nommable à la voix ;
  le catalogue est le point d'entrée unique déjà gouverné.
- **Alternative** : MCP tools — rejeté : le catalogue vocal est la
  surface vocale canonique du dépôt.

## D-6 Stockage des artefacts : base vs filesystem

- **Décision** : contenu markdown **en base** (`prd_project_docs.body`),
  fichiers du code généré **en base** (`prd_project_files.path+content`)
  jusqu'à la livraison ZIP.
- **Rationale** : isolation tenant/principal par clause SQL (constitu-
  tion III), versionnement par étape, pas de chemin absolu exposé ;
  le workspace `/api/dev/files` reste pour les projets locaux, pas
  pour les artefacts client.

## D-7 Renommage « production » → « Atelier »

- **Décision** : `id: "production"` **conservé** ; `name` → « Atelier »,
  icône `Factory`→`Hammer` ou `Workflow`, couleur conservée ou accent
  Kelyos ; `DOCK_APP_GROUP` inchangé (`projet`).
- **Rationale** : `data-dock-item`, deep-links, tests de navigation et
  `APP_MAP` référencent l'id ; le renommage visuel suffit (précédent :
  « Facturation » → ERP, apps.ts ligne 73-77).

## NEEDS CLARIFICATION résolus

- Aucune : toutes les dépendances existent déjà dans le dépôt.

## D-8 Livraison GitHub : Git Data API plutôt que `gh` CLI (T039)

- **Décision** : le push `atelier.deliver.push` passe par la **Git Data
  API REST** (`src/lib/atelier/github.ts`, HTTPS + `GITHUB_TOKEN` du
  coffre) — blobs → tree → commit → ref `main`, jamais de force-push.
  `gh` CLI n'est PAS le chemin canonique : absent de l'environnement de
  preuve (`gh: command not found`, vérifié 19/11/2026) et non portable.
- **Rationale** : le catalogue `github` existant est orienté lecture/
  exploration (sonde MCP `api.githubcopilot.com`) — il n'expose pas
  d'opération d'écriture de dépôt. La capacité d'écriture a été vérifiée
  explicitement : le catalogue ne la fournit pas → l'API REST authentifiée
  par jeton est le seul chemin d'écriture disponible sans dépendance
  externe. Le jeton vient de `readCredential("GITHUB_TOKEN")` (env puis
  settings chiffrés), jamais du client ni des logs.
- **Alternative** : `gh` CLI en fallback — rejeté comme chemin principal
  (absent ici) ; un opérateur peut toujours pousser le ZIP manuellement.
- **Conséquence** : `GITHUB_TOKEN` absent → refus honnête
  `github_not_configured` (503), jamais de faux succès. Les
  préconditions LOCALES (credential, livrable non vide) sont vérifiées
  AVANT la consommation : une config absente ne brûle pas l'approbation,
  qui reste valide pour un apply ultérieur. La consommation CAS
  n'intervient qu'une fois, juste avant l'appel GitHub.
