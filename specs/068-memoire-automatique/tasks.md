# Tasks — specs/068 mémoire automatique

## P1 — Socle extracteur
- [x] T001 migration `0047_memory_trust.sql` : colonne `trust`
  varchar(20) NOT NULL DEFAULT 'trusted' + CHECK
  `trusted|untrusted|sensitive` ; contrainte/élargissement `source`
  ∈ `auto-extract|voice|observe|action` ; script `apply-0047.mjs`.
- [x] T002 `src/lib/memory/extract-queue.ts` : file bornée 256
  (drop+compteur), schéma zod des candidats (≤3, catégorie fermée,
  fait ≤200 car.), prompt d'extraction dédié.
- [x] T003 `src/lib/memory/extract-worker.ts` : worker cycle de vie
  `instrumentation.ts` (start/stop idempotent), appel
  `/api/brain/ollama` rôle converse, cooldown 5 s, erreurs avalées.
- [x] T004 filtres : `injection-guard.ts` (motifs instruction
  détournement → rejet échange) ; marquage `trust=untrusted` si
  l'échange provient d'une source externe (web.search/doc).
- [x] T005 hook post-tour : enqueue après réponse aboutie (voix
  `response.done` final + texte) — fire-and-forget, timeout borné.
- [x] T006 tests unitaires : file bornée, parsing zod, injection
  guard, trust, cooldown.
- [x] T007 preuve live SC-001/002/005 (`check-memory-auto.ts`)
  → **10/10 PASS le 18/11** : fait « projet Phoenix » extrait en
  `auto-extract`/`trusted`, injection rejetée (`rejectedInjection=1`,
  aucun fait empoisonné), session voix intacte. Correctif en route :
  la route draine sa propre file (instances de module distinctes
  routes↔instrumentation sous Turbopack)..

## P2 — Rappel vectoriel
- [x] T008 index embeddings des faits vivants : table dédiée
  `voice_memory_embeddings` (migration 0048, HNSW cosinus) —
  `rag_chunks` est scopé tenant seul, insuffisant pour
  (tenant, principal) ; provider Ollama RAG #22 réutilisé
  (même modèle/dim 768). `src/lib/voice/memory-embeddings.ts` :
  indexFact/dropFactEmbedding/syncPrincipalEmbeddings/
  searchSemanticFacts, isolation portée en SQL.
- [x] T009 `recallFacts` hybride : score = 0.6·cosinus + 0.4·lexical
  normalisé (`memory-recall.ts` pur) ; une porte lexicale OU un
  plancher sémantique 0.5 inclut ; embedding/store down → sem=0
  partout → classement identique au lexical (fallback) ;
  `untrusted` exclu comme avant. Resync paresseux throttlé 60 s.
- [x] T010 réindexation incrémentale : rememberFact indexe à
  l'insert (dédup = texte inchangé → pas de ré-index), forgetFact
  supprime l'index dérivé, syncPrincipalEmbeddings rattrape les
  manquants/changés/périmés (borné 24/appel, ordre déterministe,
  plan pur `planEmbeddingSync`). Robustesse : timeout embed 10 s
  (`MEMORY_EMBED_TIMEOUT_MS`), coupe-circuit 60 s après panne
  Ollama (le rappel vocal ne paie jamais le timeout), propagation
  hermétique de `embedder:null`. Tests : memory-recall.test.ts +
  memory-embeddings.test.ts (forme SQL isolation, embed jamais
  fatal, plan de sync, classement hybride) — 269/269 src/lib/voice.
  Preuve live `scripts/check-memory-vector.ts` → **16/16 PASS**
  re-jouée le 18/11 (Neon+Ollama réels) : index 768 écrit, hit
  purement sémantique retrouvé, isolation principal+tenant
  (SC-004), untrusted jamais rappelé (SC-003), dédoublonnage
  conservé, révocation purge l'index, resync rattrape un fait
  inséré en direct. Journal drizzle réparé (0039–0048).

## P3 — Actions + consolidation
- [x] T011 post-hooks exécutions gouvernées : `rememberActionFact`
  (source:"action", « <action> exécutée le <date> — <résumé borné> »,
  fire-and-forget) branché sur POST /api/os/execute (ok),
  /api/aidf/docs/apply (ok), /api/voice/voicestudio/apply (ok) et
  runRoutine ok (dont briefing.daily). Jamais sur refus/échec.
- [x] T012 consolidation quotidienne : `memory-consolidation.ts` +
  scheduler 24 h (instrumentation) — fusion variantes (containment
  normalisé ≥0.6, garde la forme longue), révocation morts > TTL,
  reconduction expires_at = updated_at + TTL sur fait retouché ;
  sync index après chaque passe. Compteurs persistés dans
  `voice_memory_stats` (migration 0049, upsert atomique — car les
  instances de module divergent sous Turbopack) : autoExtracted
  (worker), dropped (file saturée), consolidated (passes).
- [x] T013 GET /api/voice/memory expose stats + source/trust/
  createdAt par fait ; UI Paramètres→Mémoire (`MemorySection`,
  onglet « mémoire ») : provenance lisible, badge « non fiable »,
  compteurs, bouton Oublier (révocation douce confirmée).
- [x] T014 preuve live `check-memory-p3.ts` → **10/10 PASS** le
  18/11 (serveur :3777 + Neon + Ollama réels) : chaîne #09 complète
  proposal→approve→apply→fait source=action (SC-006), autoExtracted
  persisté ≥1, provenance par fait, consolidation live (variante
  fusionnée, mort >TTL révoqué, expires_at repoussé, consolidated=3),
  CHANGELOG restauré, cleanup faits test. Tests :
  memory-consolidation.test.ts (5) + suites voice/memory/routines
  303/303, tsc 0. Journal drizzle 0049 réparé.
