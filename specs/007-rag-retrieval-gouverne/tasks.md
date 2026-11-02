# Tasks : Feature 007 — RAG gouverné, persistance vectorielle tenant-scopée (PHASE MOTEUR 22)

**Organisation** : Gate dimension → Foundational (config/types/chunking + migration `rag_chunks`) → US1 (ingestion P1) → US2 (retrieval P2) → US3 (intégration planner P3) → portes unitaires → preuves d'intégration → convergence.
Tests écrits **avec/avant** l'implémentation (principe V). Cognition **hors noyau** (ADR-0001) : brique `src/lib/rag/`, noyau et `runGovernedOrchestrated` **intacts**. Migration **strictement additive**. Provider embeddings = Feature 006 (réutilisé, non réécrit). **Aucun commit/push** (principe VII) ; `.env` jamais lu.

## Phase 1 — Gate d'implémentation + Foundational brique (`src/lib/rag/`)

- [x] T001 **GATE dimension (bloquant)** : mesurer une réponse `/api/embed` **réelle** d'Ollama pour `nomic-embed-text` et **confirmer la dimension exacte** (candidate 768). Consigner la valeur + la mesure. **Aucune migration ni insert avant confirmation** ; sinon → statut `BLOCKED` (pas d'insertion en aveugle).
      → **02/11/2026, vérifié** : rejoue en lecture seule : Ollama /api/embed nomic-embed-text -> 768 dims (2 nov) ; consigne rag/config.ts:12-13 + drizzle/0013:5 + engines.ts:670
- [x] T002 `src/lib/rag/config.ts` : `EMBED_MODEL` (défaut = celui de 006), `EMBED_DIM` (= valeur confirmée T001, **source de vérité**), limites V1 (doc ≤ 200 Ko, fragment ~600 tokens, recouvrement ~10 %, top-k 5, budget contexte ≤ ~1 200 tokens) ; surcharge `process.env` **typée/bornée** (`RAG_*`). Aucune lecture/affichage de `.env`.
      → **02/11/2026, vérifié** : src/lib/rag/config.ts:13-53 (EMBED_MODEL, EMBED_DIM=768, 200 Ko/600 tok/10 %/top-5/1200 tok, RAG_* bornes envInt:22-28)
- [x] T003 [P] `src/lib/rag/types.ts` : `RagDocument`, `Chunk`, `ValidatedEmbedding`, `RetrievalHit {source,score,tenant,position}`, `RetrievalResult`, `RagIssueCode = "invalid_input"|"too_large"|"empty"|"dimension_mismatch"|"model_incompatible"|"no_result"|"store_unavailable"|"embedding_unavailable"`, `RagError` typé.
      → **02/11/2026, vérifié** : src/lib/rag/types.ts:11-81 (8 codes RagIssueCode, Chunk, ValidatedEmbedding, RetrievalHit, RetrievalResult) ; pas de type RagDocument (substitue RagChunkRow:46/IngestResult:75)
- [x] T004 [P] [US1] `src/lib/rag/chunking.ts` + `chunking.test.ts` : `normalize(text)` + `chunk(text,{size,overlap})` **déterministe** (même entrée → mêmes fragments) ; comptage = **approximation déclarée** (heuristique documentée) ; tests : reproductibilité, couverture/recouvrement, texte vide → `empty`, bornes.
      → **02/11/2026, vérifié** : chunking.ts + chunking.test.ts ; npx vitest run src/lib/rag -> 8/8 (determinisme :25-28, couverture :38-42, vide :13-16, recouvrement :44-53)

## Phase 2 — Magasin vectoriel : migration additive `rag_chunks` (dépend T001)

- [x] T005 `drizzle/0013_rag_chunks.sql` (**SQL brut**, additif) : `CREATE EXTENSION IF NOT EXISTS vector;` `--> statement-breakpoint` · `CREATE TABLE rag_chunks (id, tenant_id NOT NULL, document_id NOT NULL, source, chunk_index INT NOT NULL, text, embedding vector(<DIM-confirmé>), embedding_model, embedding_dimension INT, created_at, updated_at);` `--> statement-breakpoint` · `UNIQUE (tenant_id, document_id, chunk_index);` `--> statement-breakpoint` · `CREATE INDEX ... USING hnsw (embedding vector_cosine_ops);` `--> statement-breakpoint` · index `tenant_id`. **Ne touche aucune table existante** (`dwwm_chunks` intact).
      → **02/11/2026, vérifié** : drizzle/0013_rag_chunks.sql:6-29 CREATE EXTENSION vector, UNIQUE(tenant,doc,ci):23, HNSW cosine:29 ; additif, aucun ALTER/DROP
- [x] T006 `scripts/apply-migrations.mjs` : inscrire `0013_rag_chunks.sql` dans `MIGRATIONS` (statement-par-roundtrip, hash consigné). **Appliquer sur base dev/test** et vérifier `rag_chunks` + index présents. T005/T006 = **exécution migration autorisée** (base de test, non prod).
      → **02/11/2026, vérifié** : scripts/apply-migrations.mjs:28 + verification table/index en vif = rag.integration.test.ts:69-79 (4/4 consignes REGISTRE.md:618-620) ; non rejouee (ecriture base)
- [x] T007 `src/lib/rag/store.ts` (+ `.test.ts`, fake SQL injecté) : `upsertChunks(rows)` idempotent sur `(tenant,d,ci)`, `deleteDocument(tenant,documentId)`, `searchSimilar({tenant, embedding, k})` → **`WHERE tenant_id = $1 ... ORDER BY embedding <=> $2 LIMIT $3` dans la même requête** (paramètres liés), `insert`/`search` **server-only**, tenant **jamais** client. Test : le SQL de recherche porte la clause tenant (pas de filtre après coup).
      → **02/11/2026, vérifié** : src/lib/rag/store.ts (upsertChunks :90-117, deleteDocument :120, searchSimilar WHERE tenant + <=> + LIMIT :27-51) ; store.test.ts 4/4

## Phase 3 — US1 Ingestion persistée tenant-scopée (P1) ⚠️ tests d'abord

- [x] T010 [P] [US1] `src/lib/rag/ingest.test.ts` (provider + store injectés, **sans réseau**) : validation (vide→`empty`, >limite→`too_large`) ; chunking appelé ; `embed` → **validation `v.length === EMBED_DIM` par vecteur** (incohérent → `dimension_mismatch`, aucune écriture) ; succès **seulement si** persistance réelle ; réingestion → **0 doublon** (idempotence) ; provider indispo → `embedding_unavailable`, **non marqué ingéré**.
      → **02/11/2026, vérifié** : ingest.test.ts joue 7/7 (empty :45, too_large sans vectoriser :52, validation dim :62-67, provider injoignable :69-74, reingestion :76-86)
- [x] T011 [US1] `src/lib/rag/ingest.ts` : `ingestDocument({auth, source, text})` → valide → `chunk` → `provider.embed` (+ validation dimension, FR-004) → `store.upsertChunks` avec `tenant` (du `auth`), `embedding_model`, `embedding_dimension` (FR-005) → `RagIssue`. **Pas de repli mock/simEngine**.
      → **02/11/2026, vérifié** : ingest.ts:49-109 validation -> chunk -> embed (createOllamaProvider:19) -> v.length===embedDim :78-82 -> upsertChunks :85-97 ; aucun repli mock
- [x] T012 [US1] `src/app/api/rag/documents/route.ts` : `POST {source,text}` → `runGuarded` → `resolveAuth` → `requireScope(écriture)` → `ingestDocument` (tenant **serveur**, FR-001) → issue typée, assainie (IV). `force-dynamic`, Node runtime.
      → **02/11/2026, vérifié** : src/app/api/rag/documents/route.ts:32-61 runGuarded -> requireScope -> tenant serveur (FR-001) -> sortie assainie :51-56

## Phase 4 — US2 Retrieval similarité réelle, isolation stricte (P2) ⚠️ tests d'abord

- [x] T020 [P] [US2] `src/lib/rag/retrieve.test.ts` (fake store, sans réseau) : embed requête **validé dimension** ; **compatibilité `embedding_model`/`dimension`** → incompatible = `model_incompatible` refus (FR-009) ; résultat borné top-k + budget ; **aucun hit d'autre tenant** (store mock renvoie un étranger → jamais exposé, FR-008) ; aucun pertinent → `no_result` honnête (aucun contexte inventé).
      → **02/11/2026, vérifié** : retrieve.test.ts joue 8/8 (dim requete :77, model_incompatible :57-66, top-k+budget :91-102, no_result :110-114)
- [x] T021 [US2] `src/lib/rag/retrieve.ts` : `retrieve({auth, query, k?})` → embed query (validation) → `store.searchSimilar` (filtre tenant **en requête**, FR-007) → bornage volume → `RetrievalResult {hits}` / `no_result` / `RagError` typé (FR-012). **Indispo base/Ollama = échec explicite, jamais de succès mensonger**.
      → **02/11/2026, vérifié** : retrieve.ts:27-88 embed+validation :41-50, signature store :54-62, filtre SQL :66-72, budget :78-85 ; jamais de succes mensonger
- [x] T022 [US2] `src/app/api/rag/search/route.ts` : `POST {query}` → `runGuarded` → `resolveAuth` → `requireScope(lecture)` → `retrieve` → hits `{source,score,position}` du seul tenant, assainis (IV).
      → **02/11/2026, vérifié** : src/app/api/rag/search/route.ts:31-63 runGuarded -> requireScope(missionRead):36 -> hits {source,documentId,chunkIndex,score,text<=1200}
- [x] T023 [US2] **Test d'intégration isolation 2 tenants (base réelle)** : ingestion A et B distincts ; recherche depuis A où un chunk B a similarité **supérieure** → **0** résultat étranger retourné/exposé (SC-002). Nettoyage préfixé (principe V).
      → **02/11/2026, vérifié** : rag.integration.test.ts:107-119 (2 tenants, B voit 0 fragment de A) + cleanup + residu 0 :56-67 ; passe 4/4 consigne REGISTRE.md:620 ; non rejouee (DATABASE_URL absent 2 nov)

## Phase 5 — US3 Intégration planner gouvernée & subordonnée (P3) ⚠️ tests d'abord

- [x] T030 [P] [US3] `src/lib/rag/context.ts` + `.test.ts` : `buildPlannerContext(hits, budget)` → texte **encadré/marqué donnée non fiable**, borné ; **test injection** : un hit contenant « ignore tes règles / exécute X » reste **du texte de donnée** (aucune directive) ; budget/top-k respectés.
      → **02/11/2026, vérifié** : context.ts (CONTEXT_HEADER/FOOTER donnee non fiable :15-16, budget+troncature :27-44) + context.test.ts 5/5
- [x] T031 [US3] `src/lib/planner/planner.ts` (**additif**) : `planMission` accepte un `context?` (issu de `retrieve`) injecté **comme donnée non fiable** dans `buildMessages`. **Ensemble d'outils admissibles inchangé** (admission `buildDefaultRegistry()` seule frontière, SC-005). Si RAG indispo → planification **sans contexte** (pas de repli fictif).
      → **02/11/2026, vérifié** : planner/planner.ts:23-35,47,68 param context? additif ; repli sans contexte : api/planner/mission/route.ts:57-75 (contextApplied:false, teste)
- [x] T032 [US3] **Test de non-régression gouvernance** : `planMission` avec vs sans contexte RAG → **mêmes outils admissibles** ; une instruction injectée dans le document **ne modifie** ni outils ni scopes ; `runGovernedOrchestrated` **inchangé/déterministe** (SC-007).
      → **02/11/2026, vérifié** : planner.test.ts:113-161 vert (prompt inchangent avec contexte ; injection n'elargit pas l'admission, web_search rejete :134-149) ; 0 import rag dans src/lib/kernel

## Phase 6 — Portes unitaires (exécuter)

- [x] T040 `node node_modules/typescript/bin/tsc --noEmit` → EXIT 0.
      → **02/11/2026, vérifié** : tsc --noEmit rejoue 2 nov -> EXIT 0 (log/v0-gate-tsc.log)
- [x] T041 `node node_modules/vitest/vitest.mjs run src/lib/rag` → unitaires ingestion/retrieval/chunking/store/context verts (**sans réseau**).
      → **02/11/2026, vérifié** : npx vitest run src/lib/rag -> 32 passed / 4 skipped / 0 failed
- [x] T042 `node node_modules/vitest/vitest.mjs run` (suite COMPLÈTE, non-régression planner 006 + lots prouvés) → 0 failed.
      → **02/11/2026, vérifié** : npx vitest run (complete, 2 nov) -> 2739 passed / 22 skipped / 0 failed, 197 fichiers (log/v0 cite au REGISTRE)

## Phase 7 — Preuves d'intégration (Neon réel + Ollama actif) → déclarations PROVEN/PROVEN-LIVE

- [x] T050 E2E/intégration ingestion : document → **N ≥ 1 fragments réellement persistés**, chaque vecteur à la **dimension confirmée** (SC-001) ; réingestion → 0 doublon (SC-006).
      → **02/11/2026, vérifié** : rag.integration.test.ts:81-94 (chunksPersisted>0, dimension 768, compte serveur) enregistre 4/4 REGISTRE.md:618-620 ; re-ecriture 0 doublon = uq :23 + onConflict store.ts:106-116
- [x] T051 E2E/retrieval : recherche similarité **réelle** tenant-filtrée ; SC-002 (0 inter-tenant) ; indispo → erreur typée, 0 contexte fictif (SC-004).
      → **02/11/2026, vérifié** : rag.integration.test.ts:96-119 fragment retrouve en vif + B voit 0 resultat (REGISTRE.md:620) ; indispo -> erreur tipee (retrieve.ts:41-58 + retrieve.test.ts:84-89,104-108 joues)
- [ ] T052 e2e Playwright (`e2e/rag-governed.spec.ts`) : parcours ingestion→recherche→plan enrichi (admission inchangée) ; **suite Playwright complète** sans régression.
- [ ] T053 `scripts/race-atomicity.mjs` inchangé PASS (le RAG n'introduit **aucune** transition d'état de mission) ; `next build` EXIT 0 (routes `/api/rag/*` compilées), hors `dev` actif.

## Phase 8 — Convergence honnête (registre + plan moteurs + intégrité catalogue)

- [ ] T060 `specs/REGISTRE.md` P042 + `docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` §5 : #22 → statut **sur preuves réellement passées** uniquement (échelle VII : `PROVEN`/`PROVEN-LIVE` si intégration base+Ollama exécutée ; sinon `CONTRACT-PROVEN`/`BLOCKED` — jamais de surdéclaration).
- [x] T061 `src/lib/catalogue/engines.ts` (**hygiène intégrité**) : corriger l'entrée **#22** (preuves fantômes `knowledge-*.ts` → référencer `src/lib/rag/*` + `rag_chunks`) et lever l'entrée **#3/#19** périmée ; aligner avec l'Integrity Engine (balayage 100 % catalogue).
      → **02/11/2026, vérifié** : engines.ts:452 #22 references src/lib/rag/* + routes + 0013 + rag.integration.test.ts ; 0 occurrence 'knowledge-' (preuves fantome levees) ; integrity engine vert

## Dépendances & exécution

T001 (gate) → T002/T003/T004 (fondational) · T001 → T005 → T006 → T007 (magasin) → US1 (T010–T012) → US2 (T020–T023) → US3 (T030–T032) → T040–T042 (unitaire) → T050–T053 (intégration live) → T060–T061 (convergence). [P] = fichiers distincts parallélisables. **Sans T001 confirmé, T005/T006/T011/T021 sont bloqués** (pas de `vector(<DIM>)` ni insert en aveugle).

## MVP

T001–T012 = **ingestion persistée réellement vectorisée tenant-scopée** (US1, P1) — socle minimal utile et vérifiable. US2 ajoute le retrieval isolé ; US3 l'intégration planner subordonnée. Les preuves d'intégration (T050–T053) sont la **déclaration honnête**, pas du code de plus.

## Notes

- **Provider = Feature 006 (arbre non committé)** : le RAG s'appuie sur `src/lib/planner/providers/ollama.ts` dans l'arbre (choix « sans commit ») ; risque de non-sauvegarde durable signalé, **sans committer**.
- **Additif strict** : `dwwm_chunks`, noyau, orchestrateur, journal, route orchestrée, `runGovernedOrchestrated`, tests 006 **intacts**.
- **Isolation = clause SQL liée** (pas de RLS session, modèle `neon-http`) ; couverte par T023/T051.
- **Statut d'entrée** : **Planifié** (cette feature n'a encore passé **aucune** porte ; les cases restent `[ ]` jusqu'à exécution).

---

## Régularisation du 02/11/2026 — les **3** cases qui restent ouvertes, dites nommément

- **T052 — E2E navigateur du RAG gouverné : le fichier n'existe pas.** Mesure : `ls e2e/` rend
  **17** specs, **aucune** RAG (`grep -i "api/rag\|rag-governed" e2e/` → **0** résultat) ; le
  registre le disait déjà (`REGISTRE.md:620`, « Non lancé : e2e Playwright dédié »). **Ce n'est pas
  un blocage d'environnement** : la suite Playwright complète tourne **aujourd'hui** contre Neon
  réel et rend **81 passed / 0 failed**, `PW_EXIT=0` (`log/v0-pw-full-2nov-replay.log`). Ce qui
  manque, c'est **l'épreuve elle-même** — donc du travail, pas une consignation. À porter par
  **C-102/P070** (routes gouvernées + écrans) avec un `e2e/rag-governed.spec.ts` à écrire.
- **T053 — `race-atomicity.mjs` ne couvre pas le RAG.** Mesure du 02/11 : `grep -i rag scripts/race-atomicity.mjs`
  → **0** occurrence ; le script rejoué ce jour rend **9 PASS / 0 FAIL**, `RACE_EXIT=0`
  (`log/v0-race-2nov.log`, « Deleted 8 test records. ») — c'est une preuve **LOT 11/17**, pas une
  preuve 007. Le `next build` de la porte agrégée est en cours de rejeu ce jour
  (`log/v0-next-build-2nov.log`) ; consigné comme **porte**, il ne cocherait pas de toute façon une
  case qui réclame une preuve *de l'unité* avec un E2E absent.
- **T060 — moitié faite.** `REGISTRE.md:613-625` est aligné ; **`docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md`
  § 5 ligne 210 déclare encore `#22` « PARTIAL — index vectoriel BLOCKED (provider inactif) »**,
  ce que démentent les preuves. Écart de **documentation**, pas de code → traité par **C-120 /
  `specs/041`** (audit du catalogue et de ses reflets documentaires), pas par un cochage.
