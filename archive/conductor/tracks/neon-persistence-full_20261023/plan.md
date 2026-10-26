# Implementation Plan: Persistance Neon de bout en bout (ARIA 100% DB)

**Track ID:** `neon-persistence-full_20261023`
**Spec:** [spec.md](./spec.md)
**Created:** 2026-10-23
**Status:** [x] Terminée ✅

## Overview
Ce plan transforme Neon en source de vérité (read-through), répare le schéma, rend le launcher réellement opérant, câble DWWM aux agents et sécurise les secrets. Déroulé TDD, commit atomique par tâche, **aucun merge avant les 3 PAUSE de conformité** (build-cycle Phase 4).

---

## Phase 1 — Schéma sain & migrations
- [x] Task 1.1: Corriger `src/lib/db/schema.ts` → `title: varchar("title", { length: 150 }).notNull()`.
- [x] Task 1.2: `drizzle-kit generate` pour produire la migration corrective (baseline régénéré `0000_init.sql`).
- [x] Task 1.3: Brancher `syncDwwmToDatabase` au lancement pour peupler `dwwm_modules` (+ scan du corpus `D:\FORMATION\`).

**Vérification :** migration régénérée OK (colonne `title varchar(150)`) ; `npm test` 27/27 ; `npm run build` compile. L'application de la migration (`drizzle-kit migrate`) exige `DATABASE_URL`.

## Phase 2 — Launcher réellement fonctionnel
- [x] Task 2.1: `scripts/launch.ts` — exécute `drizzle-kit migrate` (process enfant via `node bin.cjs`) quand `DATABASE_URL` est valide.
- [x] Task 2.2: Healthcheck connexion (`SELECT 1` via `@neondatabase/serverless`) + message d'erreur explicite si absent/invalide.
- [x] Task 2.3: Brancher `syncDwwmToDatabase` après migration réussie.

**Vérification :** migrations réellement appliquées à Neon (`drizzle-kit migrate` → « migrations applied successfully ») une fois `DATABASE_URL` renseigné ; healthcheck `SELECT 1` OK.

## Phase 3 — Client API & source de vérité (read-through)
- [x] Task 3.1: Créer `src/lib/api.ts` (fetch typés + mappers Remote→client, tolérants hors-ligne).
- [x] Task 3.2: `hydrateFromNeon()` appelé au boot (Desktop) — remplit `missions`/`files` depuis DB, dégradation si 503.
- [x] Task 3.3: Persistance de la **mission** (`saveMission`/`createMission`) avec `projectId`/`missionId` réels (uuid serveur).
- [x] Task 3.4: POST artefact rattaché (`saveArtifact` avec `projectId`+`missionId`) — plus d'artefact orphelin.

**Vérification :** **validé en bout-en-bout contre Neon réel** (`scripts/e2e.mjs`) : création projet + sauvegarde/relecture d'un artefact de 240 Ko via `/api/artifacts`. La couche read-through navigateur (`hydrateFromNeon` au boot) reste à confirmer manuellement dans l'UI.

## Phase 4 — DWWM vivant + secrets
- [x] Task 4.1: `queryDwwmKnowledge` (module client-sûr `dwwm/competencies.ts`) injecté dans les prompts de `runMission` pour chaque agent.
- [x] Task 4.2: `/api/settings` (upsert chiffré AES-256-GCM via `src/lib/crypto/secrets.ts`, inventaire sans valeur en clair, DELETE) ; `/api/chat` résout la clé serveur (`secret.apikey.<provider>`) quand le navigateur n'envoie aucune clé ; UI Réglages « Store on server » + flag `useServerKey`. Clé maître `ENCRYPTION_KEY` dans `.env.local`.

**Vérification :** les prompts de mission contiennent désormais les références DWWM AT1/AT2.

## Phase 5 — Neon S3 Storage (2ᵉ base d'objets) — *ajout demandé*
- [x] Task 5.1: Client objet sans dépendance (SigV4 maison) `src/lib/storage/s3.ts` (putObject, presigned GET ; **routing multi-bucket par catégorie** assets/media/documents/exports/uploads/backups, bucket = nom de catégorie surchargeable via `NEON_S3_BUCKET_<CAT>`).
- [x] Task 5.2: Route `src/app/api/storage/route.ts` (runtime nodejs) : POST téléverse, GET url présignée ; 503 si non configuré.
- [x] Task 5.3: Miroir objet des gros artefacts dans `/api/artifacts` (> 64 Ko → bucket de la catégorie, `metadata.storageKey`/`storageUrl`/`storageBucket`). **Aucune variable de bucket obligatoire** : les buckets existants sont ciblés par nom de catégorie.
- [x] Task 5.4: `deleteObject` + `listObjectKeys` (SigV4) dans `s3.ts`, handler `DELETE /api/storage`, et `scripts/test-s3.ts` auto-nettoyant + mode `cleanup`.

**Vérification :** tsc + build OK (route `/api/storage` présente). **Round-trip S3 RÉEL VALIDÉ** (`scripts/test-s3.ts`) : PUT + présignature GET + relecture avec intégrité sur 3 buckets (`uploads`, `assets`, `documents`), addressing path-style. La relecture cible le **bucket exact** (`metadata.storageBucket`), la catégorie ne servant plus que de défaut.

## Final Verification
- [x] AC 1→6 validés en conditions réelles contre Neon (`e2e.mjs` : migrations, projet, artefact 240 Ko, miroir S3 documents, secret chiffré, téléchargement présigné byte-identique). **AC 6 (secrets) : storage chiffré + résolution clé serveur ✅.** Subtilité : read-through navigateur (`hydrateFromNeon`) non rejoué manuellement dans l'UI.
- [x] `npm test` vert sans régression (27/27) ; `tsc` 0 ; `npm run build` compile.
- [ ] Scans de conformité Phase 4 du build-cycle (RGAA / sécurité / RGPD) + validation humaine.
