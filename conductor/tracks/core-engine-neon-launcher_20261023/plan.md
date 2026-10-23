# Implementation Plan: Core Engine, Neon DB & Unified Launcher

**Track ID:** `core-engine-neon-launcher_20261023`  
**Spec:** [spec.md](./spec.md)  
**Created:** 2026-10-23  
**Status:** [~] In Progress  

## Overview
Ce plan structure l'implémentation du socle Neon PostgreSQL avec Drizzle ORM, la sécurisation du stockage serveur des artefacts et clés API, la création du programme de lancement unifié (`aria.bat` / `launch.ts`) et le connecteur d'ingestion des cours DWWM.

---

## Phase 1 : Dépendances, Schéma Neon & Drizzle ORM
Mettre en place la couche de données Neon PostgreSQL avec Drizzle ORM et la configuration d'environnement.

### Tasks
- [x] Task 1.1: Installer les dépendances requises (`drizzle-orm`, `@neondatabase/serverless`, `zod`, `dotenv`, et en dev `drizzle-kit`, `tsx`).
- [x] Task 1.2: Configurer Drizzle (`drizzle.config.ts`) et initialiser le client BDD dans `src/lib/db/index.ts` avec gestion d'erreur/fallback.
- [x] Task 1.3: Définir le schéma relationnel dans `src/lib/db/schema.ts` :
  - `projects` (id, name, description, status, clientName, createdAt, updatedAt)
  - `missions` (id, projectId, title, goal, plan, status, createdAt, updatedAt)
  - `artifacts` (id, missionId, projectId, title, type, content, path, version, createdAt)
  - `settings` (id, key, value, isEncrypted, updatedAt)
- [x] Task 1.4: Générer la première migration Drizzle et tester la connectivité.

### Verification
- [x] Lancer un script de test de connexion BDD pour vérifier que la table est accessible et requêtable.

---

## Phase 2 : API Endpoints, Validation Zod & Éradication du Bug P0
Créer les routes API serveur pour éliminer le stockage des données sensibles et artefacts dans le `localStorage`.

### Tasks
- [x] Task 2.1: Écrire les schémas de validation Zod (`src/lib/validators/*.ts`) pour les projets, missions et artefacts.
- [x] Task 2.2: Créer les routes API REST :
  - `GET/POST /api/projects`
  - `GET/POST /api/missions`
  - `GET/POST /api/artifacts` (avec sauvegarde intégrale du markdown, sans coupure)
- [x] Task 2.3: Corriger le bug P0 (`src/store/useAria.ts`) : synchroniser les missions et fichiers avec l'API Neon plutôt qu'un template markdown tronqué.
- [x] Task 2.4: Corriger le bug P1 (`src/store/useOS.ts`) : chiffrer / isoler la clé API côté serveur et sécuriser les paramètres.

### Verification
- [x] Exécuter les tests unitaires Vitest simulant la création d'une mission et vérifiant que l'artefact markdown est sauvegardé en BDD sans section vide.

---

## Phase 3 : Connecteur d'Ingestion DWWM (`D:\FORMATION\`)
Mettre en place le module d'analyse documentaire pour exploiter les cours du dossier DWWM.

### Tasks
- [x] Task 3.1: Créer le script d'ingestion `src/lib/dwwm/scanner.ts` capable de parcourir `D:\FORMATION\` et d'extraire les cours, exercices, évaluations et référentiels.
- [x] Task 3.2: Créer la table `knowledge_items` ou `dwwm_modules` dans le schéma Neon pour indexer les compétences Activité 1 (Front) et Activité 2 (Back).
- [x] Task 3.3: Exposer une fonction de recherche sémantique / par mot-clé pour que les agents (Atlas, Forge, Sage) puissent requêter les règles DWWM.

### Verification
- [x] Exécuter un test CLI sur un extrait de cours pour valider l'indexation et la récupération des métadonnées.

---

## Phase 4 : Programme de Lancement Unifié (`aria.bat` & `launch.ts`)
Créer l'expérience de lancement en 1 clic pour l'environnement ARIA.

### Tasks
- [x] Task 4.1: Développer le script `scripts/launch.ts` :
  - Vérification de Node.js et des variables d'environnement (`.env.local`).
  - Vérification et application des migrations Neon (`drizzle-kit migrate`).
  - Vérification de l'état du serveur backend/frontend.
  - Lancement du dev server Next.js.
  - Temporisation et ouverture automatique du bureau ARIA dans le navigateur par défaut.
- [x] Task 4.2: Créer le fichier racine `aria.bat` pour un lancement natif sous Windows d'un double-clic ou via terminal.
- [x] Task 4.3: Ajouter la commande dans `package.json` (`npm run launch`).

### Verification
- [x] Lancer `aria.bat` ou `npm run launch` et vérifier que tout le cycle de démarrage s'exécute avec les retours visuels attendus.

---

## Final Verification
- [x] Les 5 critères d'acceptation (AC 1 à AC 5) sont validés.
- [x] Tous les tests unitaires Vitest passent sans régression (`npm test` : 27/27 tests OK).
- [x] Le build de production Next.js compile avec succès (`npm run build`).
- [x] Le registre Conductor `tracks.md` et `index.md` sont à jour.
- [x] Prêt pour les scans de conformité de la Phase 4 du Build Cycle.
