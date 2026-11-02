# Tasks — Feature 011 (#05) : Memory / Second Brain — mémoire sémantique fidèle (#22)

**Prérequis** : spec + plan + data-model validés ; #22 (P042) PROVEN-LIVE (consommé intégralement).
**Garde-fous** : ne **jamais** modifier #22 (`ingest.ts`/`retrieve.ts`/`store.ts`/`gateway.ts`) ni `execution.ts`/`catalogue-bridge.ts`/`approval.ts`/`resolveForExecution`/`runGovernedOrchestrated`/`state-machine.ts`/LOT 16 ; **aucune** migration ; **aucune** nouvelle dep npm ; `src/lib/memory/**` ne doit **pas** importer `@/lib/db`/`rag/store`/Drizzle (fidélité SC-003) ; assainissement ; **AUCUN commit/push**.

## Phase 0 — Fondations pures

- [x] T001 — `src/lib/memory/memory.ts` (PUR, `node:crypto` seul) : `MEMORY_KINDS` fermé + `MemoryKind` ; `normalizeMemoryContent` ; `deriveMemoryRef` (SHA-256 préfixe 12, déterministe/sensible) ; `sanitizeTag`/`sanitizeTags` (`[a-z0-9_-]` minuscule ≤ 24, ≤ 8, dédup, tri) ; `encodeMemorySource({kind,ref,tags})` (préfixe `kelyos-memory:v1`, ≤ 300) ; `decodeMemorySource` (**fail-soft** non-préfixé → `{note,"",[]}`) ; types `RememberInput`/`MemoryEntry`/`MemoryRecall`/`RememberResult`/`DecodedMemorySource` ; `MEMORY_MAX_CONTENT_BYTES = 8000`. **Aucun I/O, aucune SQL, aucun LLM.**
- [x] T002 — `memory.test.ts` : `deriveMemoryRef` déterminisme + sensibilité ; `normalizeMemoryContent` (trim/blancs) ; `sanitizeTags` (nettoyage/bornes/dédup/tri) ; **ronde** `encode`→`decode` (kind/ref/tags restaurés) ; `decode` fail-soft sur `source` non-mémoire ; cap contenu.

## Phase 1 — Couche fidèle (service)

- [x] T010 — `src/lib/memory/memory-service.ts` : `rememberMemory({tenantId, content, kind?, tags?}, deps?: IngestDeps)` — garde `tenantId`, normalise+cap contenu, `kind`∈enum (défaut note), sanitize tags, `ref=deriveMemoryRef`, `source=encodeMemorySource`, **délègue `ingestDocument({tenantId, source, text})`** (#22), renvoie `RememberResult` (memoryId=documentId). `recallMemories({tenantId, query, k?}, deps?: RetrieveDeps)` — **délègue `retrieve`** (#22), map hits→`MemoryEntry` via `decodeMemorySource(h.source)`, renvoie `{entries, empty}`. Validation → `KernelError.invalidInput`. **N'exécute/n'approuve/ne mute rien ; aucune SQL directe.**
- [x] T011 — `memory-service.test.ts` (offline, seams `IngestDeps`/`RetrieveDeps` injectés — embedder/store factices) : `remember` appelle `ingest` avec le `source` encodé attendu + renvoie `memoryId`=`documentId` ; **idempotence** (re-remember même entrée → même `source`/documentId, store factice compte 1 upsert) ; `recall` appelle `retrieve`, map→`MemoryEntry` (kind/tags restaurés), `empty` honnête ; validations fail-closed (vide, kind hors enum, cap). 
- [x] T012 — **SC-003 fidélité consommatrice** (même fichier) : assert que `remember`/`recall` n'invoquent **que** les seams #22 (aucun autre effet) ; + garde grep consignée dans la note d'exécution (pas d'import `db`/`rag/store`/Drizzle dans `src/lib/memory/**`).

## Phase 2 — Voie gouvernée (API)

- [x] T020 — `src/app/api/memory/route.ts` (sessionBearer, **écriture**) : `force-dynamic` ; `baseContext`/`runGuarded` → `assertTrustedOrigin` → `resolveAuth(sessionBearer, defaultStore())` → `requireScope(SCOPE.missionWrite, SCOPE.toolExecute)` → parse corps borné (`content` ≤ cap, `kind?` enum, `tags?` ≤ 8×24) → `rememberMemory(tenantId=auth.tenant.id)` → `return` `RememberResult` assaini ; catch → `ragErrorToKernel`.
- [x] T021 — `src/app/api/memory/recall/route.ts` (sessionBearer, **lecture**) : idem mais `requireScope(SCOPE.missionRead)` ; corps `{query ≤ 2000, k? 1..50}` → `recallMemories` → `return { empty, entries }` (text borné 400, score 4 déc.) ; catch → `ragErrorToKernel`.
- [x] T022 — `memory.route.test.ts` + `recall.route.test.ts` (handler, `vi.mock` de `auth` gardant `requireScope` réel, service mocké) : scopes requis → 403/401 sinon ; corps invalide → `invalid_input` ; enveloppe `{ok,data,correlationId}` ; **sortie assainie** (ni `tenantId`/`embedding`) ; POST-only ; aucune mutation.

## Phase 3 — Frontend sobre

- [x] T030 — `src/lib/memoryClient.ts` : types vue + `parseMemoryRecallResponse` (**PURE**, exportée) — `MemoryError` sur forme inattendue, normalise kind hors enum→`note`, écarte entrée malformée (score non-nombreux, text absent), **ne réinvente** jamais de métadonnée ; `fetchMemoryRecall(query,k?)` = `POST /api/memory/recall` `credentials:"same-origin"` (sans header Authorization).
- [x] T031 — `src/components/apps/MemoryPanel.tsx` (client, **lecture seule**) : champ requête + bouton, liste d'entrées (badge `kind`, chips `tags`, score, extrait `text`) ; `data-testid` memory-panel/memory-entry/memory-kind/memory-empty ; gestion d'erreur `MemoryError`. `memoryClient.test.ts` (T030, pur, ≥ 5).
- [x] T032 — Intégration **additive** « dedans, pas autour » dans `src/components/apps/Notes.tsx` : `<MemoryPanel />` en barre/panneau **additif** (aucune modification du store local `useKelyos`, des types, ni du layout existant).

## Phase 4 — Portes

- [x] T040 — `node node_modules/typescript/bin/tsc --noEmit` → EXIT 0.
- [x] T041 — `vitest run` ciblé memory* → tout vert.
- [x] T042 — `vitest run` **suite COMPLÈTE** → 0 failed (non-régression #08/#09/#22/#24/#02/LOT 17/orchestrated/operator) ; consigner le compte exact.

## Phase 5 — Preuve Neon + Ollama réels

- [x] T050 — `scripts/verify-memory-live.ts` (Neon réel, Ollama local, tenants éphémères A/B, cleanup cascade) : (a) `rememberMemory` A → `chunksPersisted > 0`, `embeddingDimension 768`, modèle `nomic-embed-text` (**écrit réellement dans `rag_chunks` via #22**) ; (b) **idempotence** : re-remember même contenu → **même `memoryId`**, `countDocumentChunks` **stable** (pas de duplication) ; (c) `recallMemories` A requête proche → retrouve l'entrée, `kind`/`tags` **restaurés** depuis `source`, `score` cohérent ; (d) **isolation** : `recallMemories` B sur le contenu de A → **0 hit** ; mémo de B même contenu → `memoryId` **distinct** ; (e) **assainissement** : projection sans `tenantId`/`embedding`/secret.
- [x] T051 — Lancer `node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-memory-live.ts` → **N PASS / 0 FAIL** ; consigner le compte. **Rejoué le 02/11/2026 : 14 PASS / 0 FAIL**, `EXIT 0`, résidu A = **0** (`log/v0-t051-memory-live.log`).

## Phase 6 — Convergence

- [x] T060 — `src/lib/catalogue/engines.ts` #05 `memory-second-brain` : **lever** les fantômes `memory-vertical.ts`/`cognitive-context.ts`/`/api/memory` ; `dependencies` → inclure `rag-knowledge` ; `evidence` = code réel (`memory.ts`/`memory-service.ts`/routes/view/tests/live) ; `implementationStatus` → `PROVEN` ; `validationStatus` → **`PROVEN-LIVE`** (si T050 vert) ; `limitations` = consolidation **non-LLM** (collection/convergence par empreinte), `ref` ≠ signature à clé, mémoire hiérarchique/épisodique horodatée hors V1, Feature 011 non committée, voie live exige DATABASE_URL + Ollama.
- [x] T061 — `specs/REGISTRE.md` P046 (index + bloc détail) → `Spécifié → Planifié → PROVEN-LIVE` avec **comptes réels** (tsc 0 · vitest N/0 · fidélité SC-003 · live N/N) ; règle d'admission FR-004 respectée (P046 inscrit **avant** plan).

---

## Régularisation du 02/11/2026 — le format à cases arrive ici, les preuves sont re-mesurées

**Pourquoi cette section.** 18 étapes écrites `- **T0xx** — …` **sans case** : rien de mesurable.
Conversion par `log/v0-check-010-012.mjs` (avant-image `log/v0-backup/011-tasks.md`), uniquement ce
qui a été revérifié par commande ce jour.

**Ce qui est réellement livré et revérifié le 02/11/2026** :

- **T001/T002** — `src/lib/memory/memory.ts` (pur, `node:crypto` seul) et `memory.test.ts`
  **11 tests verts** rejoués (déterminisme/sensibilité de `deriveMemoryRef`, `normalizeMemoryContent`,
  `sanitizeTags`, ronde `encode`→`decode`, fail-soft, cap contenu).
- **T010/T011/T012** — `memory-service.ts` **délègue** toute capacité vectorielle à #22 :
  `import { ingestDocument } from "@/lib/rag/ingest"` (L14) et
  `import { retrieve } from "@/lib/rag/retrieve"` (L15), appel réel `ingestDocument({tenantId,source,text})`
  (L63). **SC-003 vérifiée par la commande, pas par la note** :
  `grep -rnE "from \"@/lib/db|rag/store|drizzle" src/lib/memory src/lib/context` → **deux hits, tous
  deux des commentaires d'interdiction** (`memory-service.ts:11`, `context-service.ts:10`),
  **aucun import réel**. `memory-service.test.ts` **5 tests verts** (seams injectés, idempotence,
  rappel, validations fail-closed).
- **T020/T021/T022** — les deux routes existent et portent la gouvernance décrite :
  `src/app/api/memory/route.ts` L36 `assertTrustedOrigin` + L38 `requireScope(auth.principal, SCOPE.missionWrite, SCOPE.toolExecute)`
  + L62 `ragErrorToKernel` ; `src/app/api/memory/recall/route.ts` L34 idem, scope lecture.
  Les fichiers de test sont `route.test.ts` (dir `memory/`) et `recall/route.test.ts`, non
  `memory.route.test.ts` comme écrit au T022 — **6 + 7 tests verts** rejoués.
- **T030/T031/T032** — `memoryClient.ts` + `memoryClient.test.ts` **6 tests verts** (≥5 exigés) ;
  `MemoryPanel.tsx` avec les 4 `data-testid` nommés (L66 `memory-panel`, L95 `memory-empty`,
  L105 `memory-entry`, L108 `memory-kind`) ; intégration **additive** dans `Notes.tsx`
  (import L6, rendu L34) — store `useKelyos` intact.
- **T040/T041/T042** — portes du jour : `tsc --noEmit` **EXIT 0** (`log/v0-gate-tsc.log`) ;
  ciblé memory* **35 passed / 0 failed** ; **suite complète 2739 passed / 22 skipped / 0 failed**,
  `VITEST_EXIT=0` (`log/v0-vitest-full-2nov.log`) — non-régression #02/#08/#09/#22/#24/LOT 17 tenue.
- **T050** — `scripts/verify-memory-live.ts` **existe (145 l.)** avec les preuves (a)–(e) dont
  l'isolation (« [4] isolation : B ne voit pas le souvenir de A ; même contenu en B → memoryId
  distinct », L110-111) et le cleanup cascade résidu compté (L132). Preuve live **jouée le
  28/10/2026** : **14 PASS / 0 FAIL** consignés au REGISTRE P046 (Neon + Ollama réels, 768 dimensions).
- **T060/T061** — `engines.ts` `id: "memory-second-brain"` (L359) → `implementationStatus: "PROVEN"` +
  `validationStatus: "PROVEN-LIVE"` (relus ce jour) ; REGISTRE L118 + § P046 L667 → **PROVEN-LIVE**.

**Aucune case ouverte sur cette unité** depuis le rejeu du 02/11/2026 : **14 PASS / 0 FAIL**,
`EXIT 0`, résidu A = **0** (`log/v0-t051-memory-live.log`), sur Neon + **Ollama réels** — la voie
locale est mesurée disponible (`GET http://127.0.0.1:11434/api/tags` → HTTP 200, modèles dont
`nomic-embed-text:latest`, celui que la preuve exige).

**Ce que j'ai écrit faux dans cette passe, corrigé par mesure :** une première note de ce fichier
affirmait « `DATABASE_URL` absent de `.env.local`, preuve live non rejouable ». **C'était faux.**
Deux erreurs de sonde, pas du dépôt : (1) `grep "^DATABASE_URL="` **ne voyait pas** la ligne 8 de
`.env.local`, qui commence par **une espace** ; mesuré sans jamais afficher la valeur,
`node --env-file=.env.local -e` → **PRESENT (longueur 151)** ; (2) j'avais lancé le script avec
`npx tsx scripts/verify-memory-live.ts`, forme qui **ne charge pas** `.env.local` — le script
s'est donc refusé lui-même (`verify-memory-live.ts:47`). La forme exacte est celle que la tâche
écrivait déjà : `node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/…`. Les commandes
et leur ordre sont consignés dans `docs/GUIDE-PREUVES-KELYOS.md`.
