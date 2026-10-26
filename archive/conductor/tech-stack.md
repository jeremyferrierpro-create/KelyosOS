# Tech Stack: Aria (AI Operating System)

## Languages & Runtime
- **TypeScript 5.x** (Strict mode)
- **Node.js 20+ / 24+** (Environnement serveur et scripts d'outillage)

## Frameworks & Frontend
- **Next.js 16.2.6 (App Router)**
- **React 19.2.4**
- **Tailwind CSS 4.x** (Design system et composants avec PostCSS)
- **Zustand 5.x** (Gestion d'état réactive côté client)
- **Framer Motion 12.x** (Animations fluides, fenêtrage et transitions du bureau OS)
- **Lucide React** (Iconographie)

## Database & Persistence
- **Neon Cloud PostgreSQL** (Serverless PostgreSQL) — source de vérité (read-through via `/api/*`).
- **Drizzle ORM & Drizzle Kit** (Modélisation de schéma, migrations type-safe et requêtes performantes)
- **Neon S3 Storage** (base d'objets pour gros artefacts & binaires — client SigV4 maison `src/lib/storage/s3.ts`, route `/api/storage`). Activé dès que `AWS_ENDPOINT_URL_S3` + credentials sont présents ; **routing multi-bucket par catégorie** (assets/media/documents/exports/uploads/backups), aucune variable de bucket obligatoire.
- **pgvector** (Extension vectorielle pour le RAG, les mémoires long-terme des agents et les connaissances DWWM — à activer, Track C)

## Intelligence, Agents & LLM Engines
- **Hybride Cloud & Local** :
  - Fournisseurs Cloud : Anthropic (Claude 3.5 Sonnet), OpenAI (GPT-4o), DeepSeek via adaptateur unifié.
  - Fallback Local / Offline : Ollama (modèles locaux) et WebLLM (@mlc-ai/web-llm / WebGPU in-browser).
- **Runtime Agentique** : Orchestration en graphe dirigé acyclique (DAG) avec cycles ReAct, boucle de réflexion, outillage dynamique et streaming.
- **Sécurité & Isolation** : Exécution de code dans un sandbox backend isolé avec vérification AST et sans accès direct aux secrets d'environnement.

## Tooling, Tests & Quality
- **Vitest 4.x** (Tests unitaires et d'intégration)
- **Playwright / Puppeteer-core** (Tests End-to-End et automatisation navigateur)
- **ESLint 9** (Règles strictes de typage et de qualité de code)

## Launcher & Automation
- **Programme de lancement unifié** : CLI TypeScript / Node.js avec lanceur Windows (`launch.bat` / PowerShell).
  - Validation des variables d'environnement (`.env.local`)
  - Test de connectivité et migration automatique du schéma Neon
  - Vérification de l'index documentaire DWWM (`D:\FORMATION\`)
  - Démarrage des processus et ouverture automatique du bureau ARIA dans le navigateur.
