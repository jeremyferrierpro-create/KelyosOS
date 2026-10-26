# Specification: RAG DWWM — le corpus de cours comme mémoire vivante (pgvector)

**Track ID:** `rag-dwwm-pgvector_20261023`
**Type:** Feature
**Created:** 2026-10-23
**Status:** Planned
**Audité depuis:** [AUDIT-ROADMAP-AGENCE-DWWM.md](../../AUDIT-ROADMAP-AGENCE-DWWM.md) — concrétise la vision « pipeline d'agence » (Track C, mise hors-piste de la piste A)

## Summary
Transformer les cours DWWM de `D:\FORMATION\` en un **corpus interrogeable sémantiquement** : ingestion des documents (découpage + embeddings), stockage vectoriel dans **Neon PostgreSQL + pgvector**, et **outil de retrieval RAG** branché aux agents de `runMission`. ARIA ne se contente plus d'un moteur de mots-clés : elle retrouve les passages pertinents (cahiers des charges, critères AT1/AT2, bonnes pratiques, extraits de code) et les injecte dans les prompts — devenant un véritable copilote de production d'agence.

## Context
La piste A a livré la persistance Neon (source de vérité), le launcher qui migre, et un `queryDwwmKnowledge` **à base de mots-clés** (`competencies.ts`) + un `scanner.ts` qui indexe des chemins de fichiers mais **ne lit jamais leur contenu**. Le référentiel DWWM reste donc statique (11 compétences codées en dur). Pour piloter de vrais projets de l'idée au livrable, les agents doivent pouvoir **raisonner sur l'intégralité du cours**, pas seulement sur des mots-clés.

## User Story
En tant qu'agence/copilote, quand je demande « rédige le cahier des charges du projet X », je veux qu'ARIA **récupère les sections pertinentes de mes cours DWWM** (méthodologie MET-C1, AT1/AT2, RGPD, Git, SQL, etc.), les **cite dans le contexte** du prompt, et produise un livrable aligné sur les attendus réels du titre — même hors-ligne, avec une dégradation gracile.

## Acceptance Criteria
- [ ] **AC 1 (Extension vectorielle)** : `pgvector` activé sur Neon ; nouvelle table `dwwm_chunks(id, module_code, source_path, chunk_text, token_count, embedding vector(N), created_at)` + index HNSW/IVFFlat. Migration Drizzle dédiée.
- [ ] **AC 2 (Ingestion)** : script `npm run rag:ingest` qui parcourt `DWWM_FORMATION_PATH`, lit les documents (.md/.txt/.html ; extraction texte des .docx/.pdf si lib dispo sinon skip annoncé), découpe en chunks (fenêtre ~800 tokens, recouvrement ~15 %), génère un embedding par chunk et upserte dans `dwwm_chunks`.
- [ ] **AC 3 (Provider d'embeddings agnostique)** : abstraction `EmbeddingProvider` — (a) `openai:text-embedding-3-small` si clé serveur (`secret.apikey.openai` déchiffrée via AC 6 de la piste A) sinon `OPENAI_API_KEY`, (b) **repli déterministe hors-ligne** (TF-IDF/sac-de-mots projeté) pour que le RAG fonctionne sans clé ni réseau. Dimensions déclarées par le provider.
- [ ] **AC 4 (Retrieval)** : fonction serveur `retrieveDwwm(query, k)` → recherche par similarité cosinus sur `dwwm_chunks`, retourne les `k` meilleurs passages + source. Tool **`query_dwmm`** exposé aux agents dans `runMission` renvoie ces extraits (au-delà du simple keyword).
- [ ] **AC 5 (Injection dans les prompts)** : le contexte RAG (passages + références AT1/AT2 + chemins) est préfixé aux prompts des agents pertinents (Atlas/Sage/Forge/Quill), traçable dans `agentLogs`.
- [ ] **AC 6 (Dégradation gracile)** : sans `DATABASE_URL`/pgvector/embeddings, `queryDwwmKnowledge` (mots-clés) reste la source — la piste n'introduit AUCUNE régression du comportement actuel.
- [ ] **AC 7 (Hygiène)** : Vitest (découpage, provider repli, mapping) ; `tsc` + build OK ; ingestion idempotente (re-run = upsert, pas de doublons) ; aucune donnée `D:\FORMATION\` envoyée hors de la machine de l'utilisateur sans clé explicite (RGPD — cf. audit).

## Dependencies
- Piste A terminée (persistance + launcher + secrets AC 6) — **acquise**.
- Activation de l'extension `vector` sur le projet Neon (`CREATE EXTENSION IF NOT EXISTS vector;`).
- Optionnel : une clé embeddings (OpenAI) pour le mode sémantique ; sinon repli offline.

## Out of Scope
- Exécution serveur sandboxée & déploiement de livrables réels (Track D).
- CRM/devis/facturation (Track E).
- Ré-entraînement/finetuning de modèles (hors sujet « brain-agnostic »).

## Technical Notes
- `scanner.ts` expose déjà la liste des fichiers ; l'ingestion réutilise ce listing puis ajoute la **lecture de contenu**.
- Les embeddings de repli offline doivent avoir une **dimension fixe** (ex. 512) pour que la colonne `vector(N)` soit unique ; le provider sémantique (1536) nécessiterait une colonne séparée ou une normalisation — trancher en Phase 2 (plan).
- Recherche : `embedding <=> $1` (opérateur distance cosinus pgvector) + `ORDER BY` limit k.
- Idéalement, l'ingestion tourne côté Node (launcher/CLI), pas au runtime navigateur.
