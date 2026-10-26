# Specification: Core Engine, Neon DB & Unified Launcher

**Track ID:** `core-engine-neon-launcher_20261023`  
**Type:** Feature  
**Created:** 2026-10-23  
**Status:** In Review  

## Summary
Mettre en place le programme de lancement autonome d'ARIA (`aria.bat` / `launch.ts`), connecter la base de données Neon PostgreSQL via Drizzle ORM, remplacer la persistance fragile `localStorage` par des routes API sécurisées (résolvant le bug P0 d'artefacts tronqués et de clés en clair), et initialiser le connecteur d'ingestion documentaire DWWM (`D:\FORMATION\`).

## Context
ARIA dispose d'une interface de bureau macOS de grande qualité, mais ses missions et données sont actuellement stockées dans le `localStorage` du navigateur avec des bugs critiques (artefacts `.md` corrompus avec sections vides, clés API exposées en clair). Pour devenir un vrai copilote d'agence web et personnel, ARIA a besoin d'un socle d'infrastructure robuste : base relationnelle Neon PostgreSQL, gestion serveur sécurisée des données et script de lancement autonome en un clic.

## User Story
En tant que développeur et solopreneur, je veux lancer ARIA d'un simple clic (programme de lancement unifié) avec son environnement Neon opérationnel, afin que tous mes projets, missions et artefacts soient stockés de façon pérenne et sécurisée sans dépendre du cache de mon navigateur.

## Acceptance Criteria
- [ ] **AC 1 (Launcher)** : Un script de démarrage unifié (`aria.bat` / `scripts/launch.ts`) vérifie l'environnement (.env, Node.js), valide la connexion Neon, exécute les migrations automatiques et démarre le serveur avec ouverture automatique du navigateur.
- [ ] **AC 2 (Schéma Neon)** : Modélisation et migration d'un schéma Neon PostgreSQL avec Drizzle ORM (`projects`, `missions`, `artifacts`, `memories`, `settings`).
- [ ] **AC 3 (Correction P0 & Sécurité)** : Remplacement de la persistance `localStorage` pour les artefacts et clés API par des routes API Next.js sécurisées avec validation Zod. Les artefacts `.md` sont sauvegardés intégralement (plus de sections vides).
- [ ] **AC 4 (Connecteur DWWM)** : Un module d'ingestion CLI scanne l'arborescence `D:\FORMATION\` et structure les métadonnées des cours pour préparer le pipeline d'agence web.
- [ ] **AC 5 (Tests & TDD)** : Tests unitaires Vitest couvrant le schéma BDD, la validation Zod et les opérations CRUD d'artefacts.

## Dependencies
- Dépendance aux composants et stores existants d'ARIA (`useAria`, `useOS`).
- Configuration de la chaîne de connexion Neon (`DATABASE_URL`) dans `.env.local` (avec gestion de fallback gracieux si hors ligne).
- Dépendances npm : `@neondatabase/serverless`, `drizzle-orm`, `drizzle-kit`, `zod`, `tsx`, `dotenv`.

## Out of Scope
- Le refactor complet de la boucle de réflexion des 7 agents par du function calling dynamique (Piste 2 "Agentic Runtime").
- Le module complet de facturation, devis et gestion de clients pour Aura (Piste 4 "Business & Agency").
- Le bac à sable d'exécution multi-conteneurs Docker (le confinement Worker/Node est préparé mais le clustering container viendra plus tard).

## Technical Notes
- Utiliser Drizzle ORM avec le driver `@neondatabase/serverless` pour une compatibilité native Edge/Node.
- Validation stricte des données avec Zod sur chaque route API (`/api/projects`, `/api/missions`, `/api/artifacts`).
- Script de lancement robuste avec feedback visuel clair dans le terminal.
