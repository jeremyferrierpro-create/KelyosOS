# Conductor — Aria (AI Operating System)

> **⚠️ ARCHIVÉ (26 oct. 2026)** — Ce système de spécification est remplacé par
> **GitHub Spec Kit** (`.specify/` + commandes `/speckit.*` dans `.agent/workflows/`).
> Ces documents sont conservés pour référence historique uniquement (tracks LOT 1–15,
> audits, roadmaps). Ne plus y ajouter de nouveau travail : spécifier via Spec Kit.

Plateforme de gestion et d'orchestration pour le développement d'ARIA.

## Documents Fondateurs

- [Définition du Produit (Product)](./product.md)
- [Directives et Principes (Product Guidelines)](./product-guidelines.md)
- [Stack Technique (Tech Stack)](./tech-stack.md)
- [Méthodologie & Workflow (Build Cycle)](./workflow.md)
- [Registre des Pistes (Tracks)](./tracks.md)

## Pistes Actives (Active Tracks)

- [neon-persistence-full_20261023](./tracks/neon-persistence-full_20261023/index.md) : **Persistance Neon de bout en bout (ARIA 100% DB)** (Statut : **Terminée** ✅ — migrations, read-through, DWWM, S3 objet, secrets AC 6 chiffrés ; validée en bout-en-bout contre Neon réel)
- [rag-dwwm-pgvector_20261023](./tracks/rag-dwwm-pgvector_20261023/index.md) : **RAG DWWM / pgvector** (Statut : **En cours** 🔨 — Phases 1–2 livrées : extension `vector` + table `dwwm_chunks` appliquées live sur Neon, round-trip pgvector validé)
- [core-engine-neon-launcher_20261023](./tracks/core-engine-neon-launcher_20261023/index.md) : Core Engine, Neon DB & Unified Launcher (archivée)

## Prochaines Étapes

1. Track C — RAG DWWM : Phase 3 (provider d'embeddings agnostique `src/lib/rag/embeddings.ts`), puis Phase 4 (ingestion CLI `npm run rag:ingest`).
2. Avant toute Livraison : scans bloquants RGAA/OWASP/RGPD (build-cycle) avec PAUSE humaine.
