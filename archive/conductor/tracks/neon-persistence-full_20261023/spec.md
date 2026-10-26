# Specification: Persistance Neon de bout en bout (ARIA 100% DB)

**Track ID:** `neon-persistence-full_20261023`
**Type:** Feature
**Created:** 2026-10-23
**Status:** In Progress
**Audité depuis:** [AUDIT-ROADMAP-AGENCE-DWWM.md](../../AUDIT-ROADMAP-AGENCE-DWWM.md) — corrige F1, F2(partiel), F3, F5, F6

## Summary
Faire d'ARIA un système **100 % branché à sa base de données Neon PostgreSQL** : la base devient la **source de vérité** (read-through), le `localStorage` n'étant plus qu'un cache hors-ligne. La piste corrige aussi le bug de schéma `"150"`, rend le launcher réellement fonctionnel (migrations + healthcheck), câble le référentiel DWWM comme outil vivant des agents, et sécurise les clés API côté serveur.

## Context
La piste `core-engine-neon-launcher_20261023` est marquée *Completed* mais l'audit du code prouve le contraire :
- `useAria.ts` persiste toujours dans `localStorage` ; Neon n'est écrit qu'en *fire-and-forget* (`/api/artifacts`) et **jamais relu** ; les `missions`/`projects` ne sont **jamais envoyés** (F1).
- `scripts/launch.ts` **n'exécute aucune migration** et ne teste aucune connexion : il affiche « Schéma Drizzle prêt » (F3).
- Schéma généré défectueux : colonne `title` de `dwwm_modules` nommée littéralement `"150"` (F5).
- Clé API ni persistée ni chiffrée serveur (F6).
- `.env.local` **ne contient pas `DATABASE_URL`** (Postgres) : aujourd'hui 100 % des routes `/api/*` renvoient 503.

## User Story
En tant que développeur/agence, je veux qu'ARIA lise et écrive **toutes** ses données (projets, missions, artefacts, mémoire, réglages) dans sa base Neon, qu'un simple `aria.bat` prépare réellement l'environnement (migration + vérification de connexion), et que les agents s'appuient sur le référentiel DWWM — pour ne plus rien perdre en cache navigateur et piloter de vrais projets.

## Acceptance Criteria
- [x] **AC 1 (Source de vérité Neon)** : Au démarrage, le store s'hydrate depuis `GET /api/projects|missions|artifacts`. Toute création/mise à jour de projet, mission et artefact est **écrite et relue** via l'API. `localStorage` = cache offline uniquement. *(validé serveur via `e2e.mjs` ; relecture navigateur à rejouer dans l'UI)*
- [x] **AC 2 (Intégrité refs)** : Chaque artefact est rattaché à son `missionId`/`projectId` réels ; les missions et projets sont persistés (plus d'artefacts orphelins).
- [x] **AC 3 (Launcher réel)** : `aria.bat` / `npm run launch` exécute `drizzle-kit migrate`, vérifie la connexion (`SELECT 1`), échoue explicitement si `DATABASE_URL` absent/invalide, puis démarre le serveur. *(migrations réellement appliquées à Neon)*
- [x] **AC 4 (Schéma sain)** : Bug `"150"` corrigé (`varchar("title",{length:150})`) ; migration régénérée ; `dwwm_modules` peuplé via `syncDwwmToDatabase` au lancement.
- [x] **AC 5 (DWWM vivant)** : `query_dwmm` est un **outil** exposé aux agents dans `runMission` ; les compétences AT1/AT2 pertinentes sont injectées dans les prompts. *(mots-clés — le RAG sémantique est la Track C)*
- [x] **AC 6 (Secrets)** : La clé API peut être stockée chiffrée côté serveur (table `settings`, AES-256-GCM) et n'est jamais persistée en clair dans le navigateur. `/api/chat` lit la clé serveur. *(validé via `e2e.mjs`)*
- [x] **AC 7 (Tests & build)** : Vitest vert (27/27) ; `tsc` 0 ; `next build` compile ; dégradation gracieuse hors-ligne conservée.

## Dependencies
- Une **chaîne de connexion Neon Postgres** (`DATABASE_URL=postgresql://…`) dans `.env.local` — aujourd'hui absente (seuls des identifiants Neon S3 Storage y figurent).
- `@neondatabase/serverless`, `drizzle-orm`, `drizzle-kit`, `zod` (déjà installés).

## Out of Scope
- RAG vectoriel complet (pgvector + embeddings du corpus `D:\FORMATION\`) → Track C.
- Exécution serveur sandboxée et déploiement de livrables réels → Track D.
- Modules business/personnel (CRM, devis, facturation) → Track E.

## Technical Notes
- Client API typé dans `src/lib/api.ts` (fetch wrappers) partagé par le store.
- Hydratation idempotente et non bloquante : en cas d'indisponibilité DB, bascule silencieuse sur le cache local (mode offline déjà en place).
- Migrations via `drizzle-kit generate` (offline) puis `drizzle-kit migrate` (au lancement, nécessite `DATABASE_URL`).
