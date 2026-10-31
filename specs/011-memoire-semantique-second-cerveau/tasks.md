# Tasks — Feature 011 (#05) : Memory / Second Brain — mémoire sémantique fidèle (#22)

**Prérequis** : spec + plan + data-model validés ; #22 (P042) PROVEN-LIVE (consommé intégralement).
**Garde-fous** : ne **jamais** modifier #22 (`ingest.ts`/`retrieve.ts`/`store.ts`/`gateway.ts`) ni `execution.ts`/`catalogue-bridge.ts`/`approval.ts`/`resolveForExecution`/`runGovernedOrchestrated`/`state-machine.ts`/LOT 16 ; **aucune** migration ; **aucune** nouvelle dep npm ; `src/lib/memory/**` ne doit **pas** importer `@/lib/db`/`rag/store`/Drizzle (fidélité SC-003) ; assainissement ; **AUCUN commit/push**.

## Phase 0 — Fondations pures

- **T001** — `src/lib/memory/memory.ts` (PUR, `node:crypto` seul) : `MEMORY_KINDS` fermé + `MemoryKind` ; `normalizeMemoryContent` ; `deriveMemoryRef` (SHA-256 préfixe 12, déterministe/sensible) ; `sanitizeTag`/`sanitizeTags` (`[a-z0-9_-]` minuscule ≤ 24, ≤ 8, dédup, tri) ; `encodeMemorySource({kind,ref,tags})` (préfixe `kelyos-memory:v1`, ≤ 300) ; `decodeMemorySource` (**fail-soft** non-préfixé → `{note,"",[]}`) ; types `RememberInput`/`MemoryEntry`/`MemoryRecall`/`RememberResult`/`DecodedMemorySource` ; `MEMORY_MAX_CONTENT_BYTES = 8000`. **Aucun I/O, aucune SQL, aucun LLM.**
- **T002** — `memory.test.ts` : `deriveMemoryRef` déterminisme + sensibilité ; `normalizeMemoryContent` (trim/blancs) ; `sanitizeTags` (nettoyage/bornes/dédup/tri) ; **ronde** `encode`→`decode` (kind/ref/tags restaurés) ; `decode` fail-soft sur `source` non-mémoire ; cap contenu.

## Phase 1 — Couche fidèle (service)

- **T010** — `src/lib/memory/memory-service.ts` : `rememberMemory({tenantId, content, kind?, tags?}, deps?: IngestDeps)` — garde `tenantId`, normalise+cap contenu, `kind`∈enum (défaut note), sanitize tags, `ref=deriveMemoryRef`, `source=encodeMemorySource`, **délègue `ingestDocument({tenantId, source, text})`** (#22), renvoie `RememberResult` (memoryId=documentId). `recallMemories({tenantId, query, k?}, deps?: RetrieveDeps)` — **délègue `retrieve`** (#22), map hits→`MemoryEntry` via `decodeMemorySource(h.source)`, renvoie `{entries, empty}`. Validation → `KernelError.invalidInput`. **N'exécute/n'approuve/ne mute rien ; aucune SQL directe.**
- **T011** — `memory-service.test.ts` (offline, seams `IngestDeps`/`RetrieveDeps` injectés — embedder/store factices) : `remember` appelle `ingest` avec le `source` encodé attendu + renvoie `memoryId`=`documentId` ; **idempotence** (re-remember même entrée → même `source`/documentId, store factice compte 1 upsert) ; `recall` appelle `retrieve`, map→`MemoryEntry` (kind/tags restaurés), `empty` honnête ; validations fail-closed (vide, kind hors enum, cap). 
- **T012** — **SC-003 fidélité consommatrice** (même fichier) : assert que `remember`/`recall` n'invoquent **que** les seams #22 (aucun autre effet) ; + garde grep consignée dans la note d'exécution (pas d'import `db`/`rag/store`/Drizzle dans `src/lib/memory/**`).

## Phase 2 — Voie gouvernée (API)

- **T020** — `src/app/api/memory/route.ts` (sessionBearer, **écriture**) : `force-dynamic` ; `baseContext`/`runGuarded` → `assertTrustedOrigin` → `resolveAuth(sessionBearer, defaultStore())` → `requireScope(SCOPE.missionWrite, SCOPE.toolExecute)` → parse corps borné (`content` ≤ cap, `kind?` enum, `tags?` ≤ 8×24) → `rememberMemory(tenantId=auth.tenant.id)` → `return` `RememberResult` assaini ; catch → `ragErrorToKernel`.
- **T021** — `src/app/api/memory/recall/route.ts` (sessionBearer, **lecture**) : idem mais `requireScope(SCOPE.missionRead)` ; corps `{query ≤ 2000, k? 1..50}` → `recallMemories` → `return { empty, entries }` (text borné 400, score 4 déc.) ; catch → `ragErrorToKernel`.
- **T022** — `memory.route.test.ts` + `recall.route.test.ts` (handler, `vi.mock` de `auth` gardant `requireScope` réel, service mocké) : scopes requis → 403/401 sinon ; corps invalide → `invalid_input` ; enveloppe `{ok,data,correlationId}` ; **sortie assainie** (ni `tenantId`/`embedding`) ; POST-only ; aucune mutation.

## Phase 3 — Frontend sobre

- **T030** — `src/lib/memoryClient.ts` : types vue + `parseMemoryRecallResponse` (**PURE**, exportée) — `MemoryError` sur forme inattendue, normalise kind hors enum→`note`, écarte entrée malformée (score non-nombreux, text absent), **ne réinvente** jamais de métadonnée ; `fetchMemoryRecall(query,k?)` = `POST /api/memory/recall` `credentials:"same-origin"` (sans header Authorization).
- **T031** — `src/components/apps/MemoryPanel.tsx` (client, **lecture seule**) : champ requête + bouton, liste d'entrées (badge `kind`, chips `tags`, score, extrait `text`) ; `data-testid` memory-panel/memory-entry/memory-kind/memory-empty ; gestion d'erreur `MemoryError`. `memoryClient.test.ts` (T030, pur, ≥ 5).
- **T032** — Intégration **additive** « dedans, pas autour » dans `src/components/apps/Notes.tsx` : `<MemoryPanel />` en barre/panneau **additif** (aucune modification du store local `useKelyos`, des types, ni du layout existant).

## Phase 4 — Portes

- **T040** — `node node_modules/typescript/bin/tsc --noEmit` → EXIT 0.
- **T041** — `vitest run` ciblé memory* → tout vert.
- **T042** — `vitest run` **suite COMPLÈTE** → 0 failed (non-régression #08/#09/#22/#24/#02/LOT 17/orchestrated/operator) ; consigner le compte exact.

## Phase 5 — Preuve Neon + Ollama réels

- **T050** — `scripts/verify-memory-live.ts` (Neon réel, Ollama local, tenants éphémères A/B, cleanup cascade) : (a) `rememberMemory` A → `chunksPersisted > 0`, `embeddingDimension 768`, modèle `nomic-embed-text` (**écrit réellement dans `rag_chunks` via #22**) ; (b) **idempotence** : re-remember même contenu → **même `memoryId`**, `countDocumentChunks` **stable** (pas de duplication) ; (c) `recallMemories` A requête proche → retrouve l'entrée, `kind`/`tags` **restaurés** depuis `source`, `score` cohérent ; (d) **isolation** : `recallMemories` B sur le contenu de A → **0 hit** ; mémo de B même contenu → `memoryId` **distinct** ; (e) **assainissement** : projection sans `tenantId`/`embedding`/secret.
- **T051** — Lancer `node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-memory-live.ts` → **N PASS / 0 FAIL** ; consigner le compte.

## Phase 6 — Convergence

- **T060** — `src/lib/catalogue/engines.ts` #05 `memory-second-brain` : **lever** les fantômes `memory-vertical.ts`/`cognitive-context.ts`/`/api/memory` ; `dependencies` → inclure `rag-knowledge` ; `evidence` = code réel (`memory.ts`/`memory-service.ts`/routes/view/tests/live) ; `implementationStatus` → `PROVEN` ; `validationStatus` → **`PROVEN-LIVE`** (si T050 vert) ; `limitations` = consolidation **non-LLM** (collection/convergence par empreinte), `ref` ≠ signature à clé, mémoire hiérarchique/épisodique horodatée hors V1, Feature 011 non committée, voie live exige DATABASE_URL + Ollama.
- **T061** — `specs/REGISTRE.md` P046 (index + bloc détail) → `Spécifié → Planifié → PROVEN-LIVE` avec **comptes réels** (tsc 0 · vitest N/0 · fidélité SC-003 · live N/N) ; règle d'admission FR-004 respectée (P046 inscrit **avant** plan).
