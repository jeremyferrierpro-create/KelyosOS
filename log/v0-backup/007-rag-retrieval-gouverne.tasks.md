# Tasks : Feature 007 — RAG gouverné, persistance vectorielle tenant-scopée (PHASE MOTEUR 22)

**Organisation** : Gate dimension → Foundational (config/types/chunking + migration `rag_chunks`) → US1 (ingestion P1) → US2 (retrieval P2) → US3 (intégration planner P3) → portes unitaires → preuves d'intégration → convergence.
Tests écrits **avec/avant** l'implémentation (principe V). Cognition **hors noyau** (ADR-0001) : brique `src/lib/rag/`, noyau et `runGovernedOrchestrated` **intacts**. Migration **strictement additive**. Provider embeddings = Feature 006 (réutilisé, non réécrit). **Aucun commit/push** (principe VII) ; `.env` jamais lu.

## Phase 1 — Gate d'implémentation + Foundational brique (`src/lib/rag/`)

- [ ] T001 **GATE dimension (bloquant)** : mesurer une réponse `/api/embed` **réelle** d'Ollama pour `nomic-embed-text` et **confirmer la dimension exacte** (candidate 768). Consigner la valeur + la mesure. **Aucune migration ni insert avant confirmation** ; sinon → statut `BLOCKED` (pas d'insertion en aveugle).
- [ ] T002 `src/lib/rag/config.ts` : `EMBED_MODEL` (défaut = celui de 006), `EMBED_DIM` (= valeur confirmée T001, **source de vérité**), limites V1 (doc ≤ 200 Ko, fragment ~600 tokens, recouvrement ~10 %, top-k 5, budget contexte ≤ ~1 200 tokens) ; surcharge `process.env` **typée/bornée** (`RAG_*`). Aucune lecture/affichage de `.env`.
- [ ] T003 [P] `src/lib/rag/types.ts` : `RagDocument`, `Chunk`, `ValidatedEmbedding`, `RetrievalHit {source,score,tenant,position}`, `RetrievalResult`, `RagIssueCode = "invalid_input"|"too_large"|"empty"|"dimension_mismatch"|"model_incompatible"|"no_result"|"store_unavailable"|"embedding_unavailable"`, `RagError` typé.
- [ ] T004 [P] [US1] `src/lib/rag/chunking.ts` + `chunking.test.ts` : `normalize(text)` + `chunk(text,{size,overlap})` **déterministe** (même entrée → mêmes fragments) ; comptage = **approximation déclarée** (heuristique documentée) ; tests : reproductibilité, couverture/recouvrement, texte vide → `empty`, bornes.

## Phase 2 — Magasin vectoriel : migration additive `rag_chunks` (dépend T001)

- [ ] T005 `drizzle/0013_rag_chunks.sql` (**SQL brut**, additif) : `CREATE EXTENSION IF NOT EXISTS vector;` `--> statement-breakpoint` · `CREATE TABLE rag_chunks (id, tenant_id NOT NULL, document_id NOT NULL, source, chunk_index INT NOT NULL, text, embedding vector(<DIM-confirmé>), embedding_model, embedding_dimension INT, created_at, updated_at);` `--> statement-breakpoint` · `UNIQUE (tenant_id, document_id, chunk_index);` `--> statement-breakpoint` · `CREATE INDEX ... USING hnsw (embedding vector_cosine_ops);` `--> statement-breakpoint` · index `tenant_id`. **Ne touche aucune table existante** (`dwwm_chunks` intact).
- [ ] T006 `scripts/apply-migrations.mjs` : inscrire `0013_rag_chunks.sql` dans `MIGRATIONS` (statement-par-roundtrip, hash consigné). **Appliquer sur base dev/test** et vérifier `rag_chunks` + index présents. T005/T006 = **exécution migration autorisée** (base de test, non prod).
- [ ] T007 `src/lib/rag/store.ts` (+ `.test.ts`, fake SQL injecté) : `upsertChunks(rows)` idempotent sur `(tenant,d,ci)`, `deleteDocument(tenant,documentId)`, `searchSimilar({tenant, embedding, k})` → **`WHERE tenant_id = $1 ... ORDER BY embedding <=> $2 LIMIT $3` dans la même requête** (paramètres liés), `insert`/`search` **server-only**, tenant **jamais** client. Test : le SQL de recherche porte la clause tenant (pas de filtre après coup).

## Phase 3 — US1 Ingestion persistée tenant-scopée (P1) ⚠️ tests d'abord

- [ ] T010 [P] [US1] `src/lib/rag/ingest.test.ts` (provider + store injectés, **sans réseau**) : validation (vide→`empty`, >limite→`too_large`) ; chunking appelé ; `embed` → **validation `v.length === EMBED_DIM` par vecteur** (incohérent → `dimension_mismatch`, aucune écriture) ; succès **seulement si** persistance réelle ; réingestion → **0 doublon** (idempotence) ; provider indispo → `embedding_unavailable`, **non marqué ingéré**.
- [ ] T011 [US1] `src/lib/rag/ingest.ts` : `ingestDocument({auth, source, text})` → valide → `chunk` → `provider.embed` (+ validation dimension, FR-004) → `store.upsertChunks` avec `tenant` (du `auth`), `embedding_model`, `embedding_dimension` (FR-005) → `RagIssue`. **Pas de repli mock/simEngine**.
- [ ] T012 [US1] `src/app/api/rag/documents/route.ts` : `POST {source,text}` → `runGuarded` → `resolveAuth` → `requireScope(écriture)` → `ingestDocument` (tenant **serveur**, FR-001) → issue typée, assainie (IV). `force-dynamic`, Node runtime.

## Phase 4 — US2 Retrieval similarité réelle, isolation stricte (P2) ⚠️ tests d'abord

- [ ] T020 [P] [US2] `src/lib/rag/retrieve.test.ts` (fake store, sans réseau) : embed requête **validé dimension** ; **compatibilité `embedding_model`/`dimension`** → incompatible = `model_incompatible` refus (FR-009) ; résultat borné top-k + budget ; **aucun hit d'autre tenant** (store mock renvoie un étranger → jamais exposé, FR-008) ; aucun pertinent → `no_result` honnête (aucun contexte inventé).
- [ ] T021 [US2] `src/lib/rag/retrieve.ts` : `retrieve({auth, query, k?})` → embed query (validation) → `store.searchSimilar` (filtre tenant **en requête**, FR-007) → bornage volume → `RetrievalResult {hits}` / `no_result` / `RagError` typé (FR-012). **Indispo base/Ollama = échec explicite, jamais de succès mensonger**.
- [ ] T022 [US2] `src/app/api/rag/search/route.ts` : `POST {query}` → `runGuarded` → `resolveAuth` → `requireScope(lecture)` → `retrieve` → hits `{source,score,position}` du seul tenant, assainis (IV).
- [ ] T023 [US2] **Test d'intégration isolation 2 tenants (base réelle)** : ingestion A et B distincts ; recherche depuis A où un chunk B a similarité **supérieure** → **0** résultat étranger retourné/exposé (SC-002). Nettoyage préfixé (principe V).

## Phase 5 — US3 Intégration planner gouvernée & subordonnée (P3) ⚠️ tests d'abord

- [ ] T030 [P] [US3] `src/lib/rag/context.ts` + `.test.ts` : `buildPlannerContext(hits, budget)` → texte **encadré/marqué donnée non fiable**, borné ; **test injection** : un hit contenant « ignore tes règles / exécute X » reste **du texte de donnée** (aucune directive) ; budget/top-k respectés.
- [ ] T031 [US3] `src/lib/planner/planner.ts` (**additif**) : `planMission` accepte un `context?` (issu de `retrieve`) injecté **comme donnée non fiable** dans `buildMessages`. **Ensemble d'outils admissibles inchangé** (admission `buildDefaultRegistry()` seule frontière, SC-005). Si RAG indispo → planification **sans contexte** (pas de repli fictif).
- [ ] T032 [US3] **Test de non-régression gouvernance** : `planMission` avec vs sans contexte RAG → **mêmes outils admissibles** ; une instruction injectée dans le document **ne modifie** ni outils ni scopes ; `runGovernedOrchestrated` **inchangé/déterministe** (SC-007).

## Phase 6 — Portes unitaires (exécuter)

- [ ] T040 `node node_modules/typescript/bin/tsc --noEmit` → EXIT 0.
- [ ] T041 `node node_modules/vitest/vitest.mjs run src/lib/rag` → unitaires ingestion/retrieval/chunking/store/context verts (**sans réseau**).
- [ ] T042 `node node_modules/vitest/vitest.mjs run` (suite COMPLÈTE, non-régression planner 006 + lots prouvés) → 0 failed.

## Phase 7 — Preuves d'intégration (Neon réel + Ollama actif) → déclarations PROVEN/PROVEN-LIVE

- [ ] T050 E2E/intégration ingestion : document → **N ≥ 1 fragments réellement persistés**, chaque vecteur à la **dimension confirmée** (SC-001) ; réingestion → 0 doublon (SC-006).
- [ ] T051 E2E/retrieval : recherche similarité **réelle** tenant-filtrée ; SC-002 (0 inter-tenant) ; indispo → erreur typée, 0 contexte fictif (SC-004).
- [ ] T052 e2e Playwright (`e2e/rag-governed.spec.ts`) : parcours ingestion→recherche→plan enrichi (admission inchangée) ; **suite Playwright complète** sans régression.
- [ ] T053 `scripts/race-atomicity.mjs` inchangé PASS (le RAG n'introduit **aucune** transition d'état de mission) ; `next build` EXIT 0 (routes `/api/rag/*` compilées), hors `dev` actif.

## Phase 8 — Convergence honnête (registre + plan moteurs + intégrité catalogue)

- [ ] T060 `specs/REGISTRE.md` P042 + `docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` §5 : #22 → statut **sur preuves réellement passées** uniquement (échelle VII : `PROVEN`/`PROVEN-LIVE` si intégration base+Ollama exécutée ; sinon `CONTRACT-PROVEN`/`BLOCKED` — jamais de surdéclaration).
- [ ] T061 `src/lib/catalogue/engines.ts` (**hygiène intégrité**) : corriger l'entrée **#22** (preuves fantômes `knowledge-*.ts` → référencer `src/lib/rag/*` + `rag_chunks`) et lever l'entrée **#3/#19** périmée ; aligner avec l'Integrity Engine (balayage 100 % catalogue).

## Dépendances & exécution

T001 (gate) → T002/T003/T004 (fondational) · T001 → T005 → T006 → T007 (magasin) → US1 (T010–T012) → US2 (T020–T023) → US3 (T030–T032) → T040–T042 (unitaire) → T050–T053 (intégration live) → T060–T061 (convergence). [P] = fichiers distincts parallélisables. **Sans T001 confirmé, T005/T006/T011/T021 sont bloqués** (pas de `vector(<DIM>)` ni insert en aveugle).

## MVP

T001–T012 = **ingestion persistée réellement vectorisée tenant-scopée** (US1, P1) — socle minimal utile et vérifiable. US2 ajoute le retrieval isolé ; US3 l'intégration planner subordonnée. Les preuves d'intégration (T050–T053) sont la **déclaration honnête**, pas du code de plus.

## Notes

- **Provider = Feature 006 (arbre non committé)** : le RAG s'appuie sur `src/lib/planner/providers/ollama.ts` dans l'arbre (choix « sans commit ») ; risque de non-sauvegarde durable signalé, **sans committer**.
- **Additif strict** : `dwwm_chunks`, noyau, orchestrateur, journal, route orchestrée, `runGovernedOrchestrated`, tests 006 **intacts**.
- **Isolation = clause SQL liée** (pas de RLS session, modèle `neon-http`) ; couverte par T023/T051.
- **Statut d'entrée** : **Planifié** (cette feature n'a encore passé **aucune** porte ; les cases restent `[ ]` jusqu'à exécution).
