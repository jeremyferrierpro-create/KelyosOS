# Implementation Plan — Feature 011 (#05) : Memory / Second Brain — mémoire sémantique fidèle, consommatrice du RAG (#22)

**Branch** : `speckit/011-memoire-semantique-second-cerveau` · **Spec** : [spec.md](./spec.md) · **Data model** : [data-model.md](./data-model.md)
**Moteur** : `memory-second-brain` (#5) · **Principe directeur** : une **couche FIDÈLE consommatrice de #22** qui **réappelle** `ingestDocument`/`retrieve`, **sans JAMAIS** réimplémenter chunking/embedding/retrieval/filtre tenant, **sans table propre ni migration**.

## Summary

Le #05 n'existe pas (preuves catalogue fantômes `memory-vertical.ts`, `cognitive-context.ts`, `/api/memory` — confirmées absentes). La capacité vectorielle **réelle** et **PROVEN-LIVE** est #22 (`src/lib/rag/`) : `ingestDocument` (chunking → embeddings Ollama → persistance `rag_chunks` tenant-scopée) et `retrieve` (similarité cosinus, filtre tenant **porté dans la SQL**, bornage top-k/budget). Ce plan **ajoute** au-dessus :

1. un module **pur** `src/lib/memory/memory.ts` : codage/décodage réversible d'un **souvenir** dans le champ `source` RAG (`{kind, ref, tags}` ↔ chaîne déterministe), **empreinte de contenu** `deriveMemoryRef` (SHA-256 borné) = **clé d'idempotence**, bornages (kind fermé, tags ≤ 8 × 24, contenu ≤ cap), types `MemoryKind`/`MemoryEntry`/`RememberInput`/`RememberResult`/`MemoryRecall`. **Aucun I/O, aucun LLM, aucune SQL** (sauf `node:crypto`).
2. une fine couche **fidèle** `src/lib/memory/memory-service.ts` : `rememberMemory` **délègue** à `ingestDocument` (#22), `recallMemories` **délègue** à `retrieve` (#22) puis **projette** les hits en `MemoryEntry` (kind/tags restaurés via `decodeMemorySource`). **Aucune** écriture/lecture vectorielle propre → **zéro dérive**, isolation tenant **héritée** de #22 (SC-003).
3. des routes **gouvernées** `POST /api/memory` (écriture, scopes `missionWrite`+`toolExecute`) et `POST /api/memory/recall` (lecture, scope `missionRead`) — `resolveAuth` fail-closed, `tenantId` du **serveur**, `runGuarded`, **n'exécute/n'approuve/Ne mute** aucune mission. Erreurs traduits par `ragErrorToKernel` (#22, qui passe-through les `KernelError`).
4. un rendu **additif** « dedans, pas autour » : `MemoryPanel.tsx` (**lecture seule**) monté dans l'app Notes, alimenté par `memoryClient.ts` (parseur **pur** `parseMemoryRecallResponse`, normalisation fail-fermée).

**Aucune migration** (écrit/lit `rag_chunks` #22), **aucune nouvelle dépendance npm**, **aucun LLM dans le noyau** (ADR-0001 ; embeddings = #22/#06), **aucune modification** de #22 (`ingest.ts`/`retrieve.ts`/`store.ts`/`gateway.ts`) ni de `execution.ts`/`catalogue-bridge.ts`/`approval.ts`/`resolveForExecution`/`runGovernedOrchestrated`/`state-machine.ts`/LOT 16 (FR-010).

## Technical Context

- Next.js 16 App Router (un `route.ts` par dossier imbriqué), React 19, TypeScript strict, Drizzle + Neon (déjà en place via #22), Vitest 4, Zod 4.
- #22 déjà en place et PROVEN-LIVE : `ingestDocument({tenantId,source,text}, deps)` → `{documentId, chunksPersisted, embeddingModel, embeddingDimension}` ; `retrieve({tenantId,query,k}, deps)` → `{hits:RetrievalHit[], empty}` ; `stableDocumentId(tenantId, source)` (dérive `documentId` = f(tenant, source) → **idempotence** ré-écriture même `source`).
- Injection de seams pour tests offline : `IngestDeps {embedder?, store?, config?}` et `RetrieveDeps {embedder?, store?, config?}` — la couche mémoire les **transperce** sans les réécrire.
- Gouvernance : `SCOPE.missionWrite="mission:write"`, `toolExecute="tool:execute"`, `missionRead="mission:read"` ; enveloppe `{ok:true,data,correlationId}` ; `sessionBearer`/`assertTrustedOrigin` (`cookies.ts`) ; `resolveAuth`/`requireScope` (`auth.ts`) ; `runGuarded`/`baseContext` (`http.ts`) ; `mustParse` (`contracts.ts`).

## Faithfulness contract (le cœur de #05)

La mémoire n'est crédible que si elle ne peut **ni dupliquer le RAG, ni diverger de son isolation**. Garantie structurelle :
- `memory-service.rememberMemory` **n'appelle que** `ingestDocument` (#22) pour vectoriser/persister ; il ne construit **aucun** vecteur, n'écrit **aucune** ligne, ne touche **aucune** SQL.
- `memory-service.recallMemories` **n'appelle que** `retrieve` (#22) ; le filtre tenant est celui, éprouvé, de `store.buildSearchQuery` (WHERE tenant_id — P042). Aucune projection ne relâche un hit d'un autre tenant (impossible par construction).
- Le **module pur** `memory.ts` **n'infère aucune capacité vectorielle** : il encode/décode le `source`, calcule l'empreinte de contenu, borner les entrées, et met en forme des projections.
- **Preuve de fidélité consommatrice (SC-003)** : (a) unit — tests injectent des seams `embedder`/`store` factices et assert que `remember`/`recall` transitent **exclusivement** par `ingest`/`retrieve` (aucun appel direct à `@/lib/db`/`rag/store` depuis `src/lib/memory/**`) ; (b) grep — `src/lib/memory/**` n'importe **ni** `@/lib/db` **ni** `rag/store` **ni** Drizzle ; (c) live — Neon réel (T050) : le souvenir réellement écrit est dans `rag_chunks` via #22.

## Components

- **`src/lib/memory/memory.ts`** (PUR, `node:crypto` seul) : `MEMORY_KINDS` fermé ; `normalizeMemoryContent` ; `deriveMemoryRef(content)` (SHA-256 hex, préfixe 12) ; `sanitizeTags` (≤ 8, chacun `[a-z0-9_-]` ≤ 24, minuscules) ; `encodeMemorySource({kind,ref,tags})` (`kelyos-memory:v1|kind=<k>|ref=<r>|tags=<csv>`, ≤ 300) ; `decodeMemorySource(source)` (→ `{kind,ref,tags}`, **fail-soft** : non-préfixé ⇒ `kind:"note"`, `ref:""`, `tags:[]`) ; types entité ; garde de cap contenu `MEMORY_MAX_CONTENT_BYTES` (souvenir = court, distinct du `maxDocBytes` #22).
- **`src/lib/memory/memory-service.ts`** (fidèle, thin) : `rememberMemory({ tenantId, content, kind?, tags? }, deps?: IngestDeps): Promise<RememberResult>` — validations (`tenantId` requis ; contenu non vide après normalisation ; cap ; `kind` dans l'enum sinon `invalid_input`), `ref = deriveMemoryRef`, `source = encodeMemorySource`, **`ingestDocument({tenantId, source, text})`**, renvoie `{memoryId:documentId, ref, kind, tags, chunksPersisted, embeddingModel, embeddingDimension}`. `recallMemories({ tenantId, query, k? }, deps?: RetrieveDeps): Promise<MemoryRecall>` — **`retrieve(...)`**, map hits → `MemoryEntry` (`decodeMemorySource(h.source)`), renvoie `{entries, empty}`. N'exécute/n'approuve/ne mute rien.
- **Routes gouvernées** `src/app/api/memory/route.ts` (sessionBearer, écriture) + `src/app/api/memory/recall/route.ts` (sessionBearer, lecture) : `force-dynamic` ; `baseContext`/`runGuarded` → `assertTrustedOrigin` → `resolveAuth` → `requireScope(...)` → parse corps **borné** (`z`) → service → `return {...}` assaini. Erreurs via `ragErrorToKernel` (passthrough `KernelError`).
- **`src/lib/memoryClient.ts`** (browser, parseur **pur** `parseMemoryRecallResponse` exporté, testable node) + `fetchMemoryRecall(...)` + `rememberMemory(...)` (POST same-origin, cookie HttpOnly, sans header Authorization).
- **`src/components/apps/MemoryPanel.tsx`** (vue **lecture seule**) : champ requête + liste d'entrées (badge `kind`, étiquettes, score, extrait), monté **additivement** dans `src/components/apps/Notes.tsx`.

## Idempotence & isolation (preuves)

- **Idempotence** : `ref = deriveMemoryRef(normalizeMemoryContent(content))` ; même contenu normalisé (+ même kind/tags) → même `source` → `stableDocumentId(tenant, source)` **identique** → `upsertChunks` (#22) **met à jour sans dupliquer**. SC-001/SC-004.
- **Isolation** : héritée de #22 (`retrieve` filtre tenant en SQL) + `documentId` selé par `tenantId` → A et B avec le même contenu produisent des `documentId` **distincts** et aucun rappel croisé. SC-005.

## Boundaries & non-regression

- **Aucune table, aucune migration** : persistance = `rag_chunks` #22 existant (P042).
- #22 **intact** : `memory-service` **importe** `ingest`/`retrieve` mais ne les **modifie** pas ; `gateway.ts` réutilisé tel quel.
- Assainissement FR-008 : la projection ne rend **ni** le `tenantId`, **ni** d'`embedding`, **ni** de secret — `ref` (empreinte courte), `kind`, `tags`, `text` (borné), `score`, `documentId`, `chunkIndex` uniquement.
- Moindre privilège FR-009 : écriture ≠ lecture ; aucune route mémoire n'exécute une mission ni n'approuve.

## Testing strategy

- **`memory.test.ts`** (pur) : `deriveMemoryRef` déterministe + sensible ; `normalizeMemoryContent` ; `sanitizeTags` (bornes, nettoyage, dédoublonnage) ; `encode`↔`decode` **rondes** (kind/ref/tags restaurés) ; `decode` fail-soft sur `source` non-mémoire → note/[]/"" ; cap contenu.
- **`memory-service.test.ts`** (offline, seams `IngestDeps`/`RetrieveDeps` injectés, **aucun Neon**) : `rememberMemory` → **appelle `ingest`** avec le `source` encodé attendu (embedder/store factices), renvoie `memoryId`=`documentId` ; **idempotence** : re-remember même entrée → même `source`/documentId (store factice compte 1) ; `recallMemories` → **appelle `retrieve`**, map hits→`MemoryEntry` (kind/tags restaurés), `empty` honnête ; validations fail-closed (contenu vide, kind hors enum, cap) ; **SC-003 fidélité** : seul `ingest`/`retrieve` invoqués.
- **`memory.route.test.ts`** + **`recall.route.test.ts`** (handler, `vi.mock` de `resolveAuth`, `requireScope` RÉEL) : scopes requis (403/401 sinon), corps borné/invalide → `invalid_input`, enveloppe corrélée, **sortie assainie** (ni embedding/tenantId), POST-only, **aucune mutation** d'état mission.
- **`memoryClient.test.ts`** (pur) : `parseMemoryRecallResponse` projection sûre, normalisation fail-fermée (kind hors enum→note, score non-nombreux→rejet, entrée malformée→descartée), `MemoryError` sur forme inattendue.
- **`scripts/verify-memory-live.ts`** (Neon réel + Ollama réel, tenants éphémères A/B) : voir T050.

## Gates (échelle VII)

`tsc --noEmit` EXIT 0 · suite `vitest` complète verte (non-régression #08/#09/#22/#24/#02/LOT 17/orchestrated/operator) · **preuve Neon réelle** `verify-memory-live.ts` (remember→recall fidèle, idempotence, isolation 2 tenants, assainissement). Statut visé : **#05 → PROVEN-LIVE** (persistance + rappel sémantique **réellement** exercés via #22 PROVEN-LIVE, projection typée prouvée en vif ; limitations consignées : consolidation **non-LLM** = collection/convergence par empreinte, `ref` ≠ signature à clé, mémoire hiérarchique/épisodique horodatée hors V1, Feature 011 non committée).
