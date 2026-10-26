# Track: RAG DWWM — corpus de cours comme mémoire vivante (pgvector)

**ID:** `rag-dwwm-pgvector_20261023`
**Status:** Planifié 📋

Née de l'audit [AUDIT-ROADMAP-AGENCE-DWWM.md](../../AUDIT-ROADMAP-AGENCE-DWWM.md). Objectif : passer d'un référentiel DWWM **mots-clés codé en dur** à un **RAG vectoriel** sur l'intégralité de `D:\FORMATION\` (Neon + pgvector), branché aux agents — le cœur du « pipeline d'agence » de la vision.

## Documents

- [Spécification](./spec.md)
- [Plan d'Implémentation](./plan.md)

## Progression

- Phases: 0/6
- Tâches: 0/19

## Prérequis (acquis)

- Piste A **neon-persistence-full_20261023** : persistance Neon réelle (validée en bout-en-bout), launcher qui migre, secrets AC 6 chiffrés (AES-256-GCM) — la clé serveur servira aux embeddings.

## Point de départ conseillé

Phase 1 (décision dimension) puis Phase 2 (extension `vector` + table `dwwm_chunks`). Vérifier que Neon a bien `pgvector` activé sur le projet avant de générer la migration.

## Liens Rapides

- [Retour aux Pistes](../../tracks.md)
- [Contexte Produit](../../product.md)
- [Stack Technique](../../tech-stack.md)
