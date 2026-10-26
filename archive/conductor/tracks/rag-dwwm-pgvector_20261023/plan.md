# Plan d'implémentation: RAG DWWM / pgvector

**Track:** `rag-dwwm-pgvector_20261023` · **Statut:** En cours (Phases 1–2 livrées)

Phases selon le workflow `build-cycle` (Cadrage ✓ → Conception → Planification → Implémentation → Scans bloquants → Livraison). Les scans RGAA/OWASP/RGPD sont requis avant livraison (PAUSE humaine).

## Phase 1 — Conception & décision dimension (bloquante)
- [x] Décider le modèle de colonnes vectorielles : **option A** retenue = `embedding vector(1536)` (sémantique OpenAI) + `embedding_local vector(512)` (repli offline). Flexible, cohérent brain-agnostic.
- [x] Index retenu : **HNSW** (`vector_cosine_ops`) sur les deux colonnes, ajouté dans la migration SQL (Drizzle ne modélise pas les opclass).
- [x] Schéma `dwwm_chunks` validé + contrainte d'unicité idempotente `(source_path, chunk_index)`.

## Phase 2 — Schéma & migration pgvector ✓ (appliquée live sur Neon)
- [x] Task 2.1 : extension activée — `CREATE EXTENSION IF NOT EXISTS vector;` en tête de `drizzle/0001_cool_johnny_blaze.sql`.
- [x] Task 2.2 : `src/lib/db/schema.ts` — table `dwwm_chunks` (uuid PK, module_code, source_path, chunk_index, chunk_text, token_count, `embedding vector(1536)`, `embedding_local vector(512)`, created_at) + uniqueIndex `(source_path, chunk_index)` + index module_code. Index HNSW appended manuellement dans la migration.
- [x] Task 2.3 : `drizzle-kit generate` (offline) puis `drizzle-kit migrate` → **migrations applied successfully** sur Neon. Vérifié round-trip `scripts/verify-pgvector.ts` : insert `vector(1536)` + cosine `<=>` (distance 0) + cleanup → **pgvector opérationnel ✅**.

## Phase 3 — Provider d'embeddings agnostique
- [ ] Task 3.1 : File `src/lib/rag/embeddings.ts` — interface `EmbeddingProvider { dimensions; embed(texts: string[]): Promise<number[][]> }`.
- [ ] Task 3.2 : Impl. `openaiEmbeddings` (text-embedding-3-small) — lit la clé via `getServerApiKey("openai")` (AC 6 piste A) puis `OPENAI_API_KEY`. Runtime nodejs.
- [ ] Task 3.3 : Impl. `localHashEmbeddings` — TF/sac-de-mots normalisé projeté sur 512 dims (déterministe, sans réseau) = repli offline.
- [ ] Task 3.4 : Fabrique `getEmbeddingProvider()` (sémantique si clé dispo sinon local). Vitest : déterminisme + dimension.

## Phase 4 — Ingestion (CLI)
- [ ] Task 4.1 : File `src/lib/rag/chunk.ts` — découpage fenêtre ~800 tokens / recouvrement 15 % ; fonction pure testable.
- [ ] Task 4.2 : File `src/lib/rag/ingest.ts` — réutilise le listing de `scanner.ts`, lit les .md/.txt/.html (skip .pdf/.docx annoncé), chunk, embed (provider), **upsert idempotent** (`onConflictDoUpdate` sur `(source_path, chunk_index)`).
- [ ] Task 4.3 : File `scripts/rag-ingest.ts` + script npm `"rag:ingest": "tsx scripts/rag-ingest.ts"` ; brancher dans `launch.ts` (option `--ingest`, ou après `syncDwwmToDatabase` si pgvector prêt) avec logs.

## Phase 5 — Retrieval & outil agent
- [ ] Task 5.1 : File `src/lib/rag/retrieve.ts` — `retrieveDwwm(query, k)` : embed de la requête (même provider) → `ORDER BY embedding <=> $1 LIMIT k` ; retourne passages + source + distance.
- [ ] Task 5.2 : Exposer l'outil **`query_dwmm`** aux agents (`src/lib/agents.ts` / runtime tools) ; en mode simulé/hors-ligne, retombe sur `queryDwwmKnowledge` (mots-clés).
- [ ] Task 5.3 : Injecter les extraits RAG dans les prompts de `runMission` (préfixe `[Contexte DWWM retrievé]`), log dans `agentLogs`.

## Phase 6 — Scans bloquants (build-cycle)
- [ ] RGAA (UI si un panneau « Memory/RAG » est ajouté) — sinon N/A justifié.
- [ ] OWASP : ingestion/lecture d'un dossier local = trust boundary ; valider chemins, éviter path traversal, ne JAMAIS exfiltrer le corpus sans clé explicite.
- [ ] RGPD : le corpus de cours est personnel/local — documenter la non-sortie de données ; registre de traitement. **PAUSE humaine obligatoire avant Livraison.**

## Final Verification
- [ ] `npm run rag:ingest` peuple `dwwm_chunks` sur Neon (compter les chunks, vérifier dimension).
- [ ] Retrieval : requêtes tests (« cahier des charges », « RGPD », « jointures SQL ») renvoient des passages pertinents mesurables.
- [ ] Mission type exécutée → les prompts des agents contiennent du contexte RAG cité.
- [ ] tsc 0, Vitest vert, `next build` compile, zéro régression hors-ligne.

## Retraits / Échecs connus
- Lecture .pdf/.docx dépend d'une lib d'extraction (non installée) → Phase 4 annonce les skips ; à couvrir plus tard si besoin.
- Coûts/tokens d'embeddings du corpus complet à estimer avant ingestion massive (échantillon d'abord).
