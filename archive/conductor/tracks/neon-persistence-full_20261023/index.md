# Track: Persistance Neon de bout en bout (ARIA 100% DB)

**ID:** `neon-persistence-full_20261023`
**Status:** Terminée ✅

Née de l'audit [AUDIT-ROADMAP-AGENCE-DWWM.md](../../AUDIT-ROADMAP-AGENCE-DWWM.md). Objectif : faire d'ARIA un système 100 % branché à sa base Neon (read-through), corriger le schéma, rendre le launcher opérant, câbler DWWM aux agents et sécuriser les secrets.

## Documents

- [Spécification](./spec.md)
- [Plan d'Implémentation](./plan.md)

## Progression

- Phases: 5/5
- Tâches: 16/16

## Livré (Quick wins + S3 + Secrets)

- Schéma `"150"` corrigé + migration régénérée ; launcher = vraies migrations + healthcheck `SELECT 1` + sync DWWM ; client API read-through (hydratation au boot + sync projets/missions/artefacts liés) ; DWWM injecté aux agents ; Neon S3 Storage objet (`/api/storage` POST/GET/DELETE + miroir des gros artefacts + routing multi-bucket) ; **secrets AC 6** : `/api/settings` chiffré AES-256-GCM + `/api/chat` lit la clé serveur + UI Réglages ; **routes `DELETE` projets/artefacts** (purge du miroir S3 à la suppression, cascade FK) + script `npm run clean:e2e`.

## Validé en conditions réelles

`DATABASE_URL` Neon renseigné. `drizzle-kit migrate` appliqué (« migrations applied successfully »). Test bout-en-bout `scripts/e2e.mjs` (0 échec) contre `next start` : projet, artefact 240 Ko en DB + miroir `documents`, relecture, téléchargement présigné byte-identique, secret chiffré puis inventaire sans clair, **suppression via `DELETE` (artefact + cascade projet)**. `clean:e2e` purge les lignes résiduelles. `tsc` 0, Vitest 27/27, `next build` compile (exit 0).

## Reste à faire (hors périmètre / suivi)

- Scans de conformité build-cycle (RGAA/OWASP/RGPD) + validation humaine.
- Rejouer manuellement le read-through navigateur (`hydrateFromNeon`) dans l'UI.
- RAG sémantique DWWM → **Track C** `rag-dwwm-pgvector_20261023`.

## Liens Rapides

- [Retour aux Pistes](../../tracks.md)
- [Contexte Produit](../../product.md)
- [Stack Technique](../../tech-stack.md)
