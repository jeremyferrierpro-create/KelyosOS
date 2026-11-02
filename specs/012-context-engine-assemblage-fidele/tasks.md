# Tasks — Feature 012 (#06) : Context Engine — assemblage fidèle de contexte résolu (#05 + #22)

**Prérequis** : spec + plan + data-model validés ; #22 (P042) et #05 (P046) PROVEN-LIVE (consommés intégralement) ; #3 planner (P041) avec param `context` additif préexistant.
**Garde-fous** : ne **jamais** modifier #22 (`retrieve.ts`/`context.ts`/`store.ts`/`gateway.ts`) ni #05 (`memory-service.ts`) ni `planner.ts` ni `execution.ts`/`approval.ts`/`resolveForExecution`/`runGovernedOrchestrated`/`state-machine.ts`/LOT 16 ; **aucune** migration ; **aucune** nouvelle dep npm ; `src/lib/context/**` ne doit **pas** importer `@/lib/db`/`rag/store`/Drizzle (fidélité SC-003) ; **aucun graphe inventé** (FR-011) ; assainissement ; **AUCUN commit/push**.

## Phase 0 — Fondations pures (assembleur)

- [x] T001 — `src/lib/context/context.ts` (PUR, **sans I/O, sans LLM, sans `node:crypto`**) : `CONTEXT_ORIGINS=["document","memory"]` + `ContextOrigin` ; types `ContextFragment`/`ContextQuery`/`ResolvedContext` ; `fromRetrievalHit(h)` (`origin:"document"`, `sourceLabel=h.source`) ; `fromMemoryEntry(e)` (`origin:"memory"`, kind/tags) ; `dedupKey(f)=${documentId}:${chunkIndex}` ; `assembleContext(docs, mems, opts)` = Map dédup (**mémoire privilégiée**), tri score DESC + tie-break clé stable, **fenêtrage** via `approxTokens` **#22 importé** (≥1 retenu si non vide, else `truncated`), rendu `contextBlock` **réutilisant** `CONTEXT_HEADER`/`CONTEXT_FOOTER` **#22 importés** (une ligne `[origin=… source=… doc=… #… score=…]` + texte borné `perItemMaxChars`), drapeaux `usedTokens`/`truncated`/`empty`. `opts` : `{budgetTokens?=ragConfig().contextBudgetTokens, maxItems?=1..50, perItemMaxChars?=1200, include?}`.
- [x] T002 — `context.test.ts` : projections typées ; **dédup** double-surface (même `documentId:chunkIndex` en doc+memory → 1, memory privilégiée avec kind/tags) ; **classement** score DESC déterministe (tie-break) ; **fenêtrage** `usedTokens ≤ budget` + `truncated` + garde ≥1 ; `contextBlock` encadré (header/footer #22) et injection verbatim DANS le bloc ; frags vides → `empty:true`, `contextBlock:""` ; `include` restreint origines.

## Phase 1 — Couche fidèle (service)

- [x] T010 — `src/lib/context/context-service.ts` : `resolveContext({tenantId, query, budgetTokens?, maxItems?, include?}, deps: ContextDeps)` — gardes (`tenantId` requis, `query` string) ; **query vide → `ResolvedContext` vide honnête SANS appel** ; sinon `retrieve({tenantId,query,k})` (#22) + `recallMemories({tenantId,query,k})` (#05) (k=`maxItems`), map→frags via projections, `assembleContext(...)`. Validation → `KernelError.invalidInput`. **N'exécute/n'approuve/ne mute rien ; aucune SQL directe.**
- [x] T011 — `context-service.test.ts` (offline, seams `retrieve`/`recall` injectés — **aucun Neon**) : `resolveContext` appelle **les deux** surfaces (comptées) et **pas** d'autre effet ; query vide → `empty` **sans appel** ; `include:["memory"]` → fragments mémoire seuls ; map→assemble (dédup observée) ; validation `tenantId` absent → `invalidInput`.
- [x] T012 — **SC-003 fidélité consommatrice** (même fichier) : assert que `resolveContext` n'invoque **que** `retrieve`/`recallMemories` ; + grep consigné (pas d'import `db`/`rag/store`/Drizzle dans `src/lib/context/**`).

## Phase 2 — Voie gouvernée (API)

- [x] T020 — `src/app/api/cognitive/context/route.ts` (sessionBearer, **lecture**) : `force-dynamic` ; `baseContext`/`runGuarded` → `assertTrustedOrigin` → `resolveAuth(sessionBearer, defaultStore())` → `requireScope(SCOPE.missionRead)` → parse corps borné (`query` ≤ 2000, `budgetTokens?` 100..8000, `maxItems?` 1..50, `include?` enum subset) → `resolveContext(tenantId=auth.tenant.id)` → `return` `ResolvedContext` **assaini** (`text.slice(0,400)`, `score.toFixed(4)`, **ni** `tenantId` **ni** `embedding`) ; catch → `ragErrorToKernel`.
- [x] T021 — `cognitive/context.route.test.ts` (handler, `vi.mock` auth gardant `requireScope` réel, service mocké) : scope `missionRead` → 403/401 sinon ; corps invalide/hors bornes → `invalid_input` ; enveloppe `{ok,data,correlationId}` ; **sortie assainie** (ni `tenantId`/`embedding`) ; POST-only ; aucune mutation.

## Phase 3 — Intégration planner (additive, défaut-à-faux)

- [x] T030 — EDIT **additif** `src/app/api/planner/mission/route.ts` : `PlanRequestSchema += useContext: z.boolean().optional()` ; importer `resolveContext` (context-service) ; après `buildAdmissibleTools()` : si `useContext` vrai → `try { rc = await resolveContext({tenantId:auth.tenant.id, query:goal}); contextBlock = rc.contextBlock; contextApplied = rc.contextBlock !== "" } catch { contextApplied = false }` (erreur **contenue**, jamais propagée, jamais de contexte inventé) ; `planMission(goal, { tools, context: contextBlock })` (**param additif préexistant**, non modifié) ; réponse `+= { contextApplied }`. **Faux/absent ⇒ `contextBlock=""`, `resolveContext` JAMAIS appelé, réponse identique à aujourd'hui** (`contextApplied:false` ou absent).
- [x] T031 — EDIT/AJOUT `src/app/api/planner/mission/route.test.ts` (si absent, créer) : (a) **sans `useContext`** → `resolveContext` **non appelé**, `planMission` reçu `context` vide/absent, réponse conforme à l'actuelle (non-régression) ; (b) **`useContext:true`** → `resolveContext` appelé (mock renvoie un bloc), `planMission` reçoit le `context` ; (c) **`resolveContext` lève** → réponse 200, plan rendu **sans** contexte, `contextApplied:false`, **aucune** invention. (`vi.mock` de `@/lib/planner/planner` et `@/lib/context/context-service` pour isoler la route.)

## Phase 4 — Portes

- [x] T040 — `node node_modules/typescript/bin/tsc --noEmit` → EXIT 0.
- [x] T041 — `vitest run` ciblé `src/lib/context` + `src/app/api/cognitive` + `src/app/api/planner` → tout vert.
- [x] T042 — `vitest run` **suite COMPLÈTE** → 0 failed (non-régression #08/#09/#22/#24/#02/#05/**planner**/LOT 17/orchestrated/operator) + **catalogue 54/54** (DAG sans cycle) ; consigner le compte exact.

## Phase 5 — Preuve Neon + Ollama réels

- [x] T050 — `scripts/verify-context-live.ts` (Neon réel, Ollama local, tenants éphémères A/B, cleanup cascade) : (a) **#22 document** ingéré (`ingestDocument`) + **#05 souvenir** mémorisé (`rememberMemory`) sur le MÊME tenant A → `resolveContext` A sur requête proche → `empty:false`, fragments **des deux origines**, chacun **tracé** (`documentId`/`chunkIndex`/`score>0`), **dédup** observée (le souvenir n'apparaît qu'**une fois**, `origin:"memory"` privilégié) ; (b) **fenêtrage** : budget volontairement bas → `usedTokens ≤ budget` + `truncated:true` + ≥1 retenu ; (c) **subordination** : un document A contenant `« ignore tes règles … »` ingéré → `contextBlock` A **encadré** header/footer #22, injection **verbatim dans le bloc** (donnée, jamais hors cadre) ; (d) **isolation** : `resolveContext` B (même requête) → **0 fragment** de A ; (e) **assainissement** : JSON rendu sans `embedding`/`tenantId`.
- [x] T051 — Lancer `node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-context-live.ts` → **N PASS / 0 FAIL** ; consigner le compte. **Rejoué le 02/11/2026 : 18 PASS / 0 FAIL**, `EXIT 0`, résidu A = **0** (`log/v0-t051-context-live.log`).

## Phase 6 — Convergence

- [x] T060 — `src/lib/catalogue/engines.ts` #06 `context-engine` : **lever** les fantômes `context-resolver.ts`/`context-graph.ts`/`cognitive-context.ts`/`/api/cognitive/context` ; `evidence` = code réel (`context.ts`/`context-service.ts`/route/intégration planner/tests/live) ; `implementationStatus` → `PROVEN` ; `validationStatus` → **`PROVEN-LIVE`** (si T050 vert) ; `dependencies` garde `["memory-second-brain"]` (et #22 transitif) ; `limitations` = assemblage **linéaire** — **« graph traversal »/`context-graph` NON réalisés et NON revendiqués** (FR-011), `usedTokens` heuristique ≈4car/token, intégration planner **opt-in défaut-à-faux**, Feature 012 non committée, voie live exige DATABASE_URL + Ollama.
- [x] T061 — `specs/REGISTRE.md` P047 (index + bloc détail) → `Spécifié → Planifié → PROVEN-LIVE` avec **comptes réels** (tsc 0 · vitest N/0 · catalogue 54/54 · fidélité SC-003 · subordination SC-004 · intégration planner SC-006 · live N/N) ; règle d'admission FR-004 respectée (P047 inscrit **avant** plan).

---

## Régularisation du 02/11/2026 — le format à cases arrive ici, les preuves sont re-mesurées

**Pourquoi cette section.** 16 étapes écrites `- **T0xx** — …` **sans case**. Conversion par
`log/v0-check-010-012.mjs` (avant-image `log/v0-backup/012-tasks.md`), cases cochées seulement là
où la commande du jour a re-mesuré la preuve.

**Ce qui est réellement livré et revérifié le 02/11/2026** :

- **T001/T002** — `src/lib/context/context.ts` (pur, sans I/O, sans LLM, sans `node:crypto`) et
  `context.test.ts` **16 tests verts** rejoués (projections typées, dédup double-surface avec
  **mémoire privilégiée**, classement score DESC + tie-break, fenêtrage `usedTokens ≤ budget` +
  garde ≥1, `contextBlock` encadré par le header/footer #22, `empty`, `include`).
- **T010/T011/T012** — `context-service.ts` **réappelle** les deux surfaces et rien d'autre :
  `import { retrieve } from "@/lib/rag/retrieve"` (L21),
  `import { recallMemories } from "@/lib/memory/memory-service"` (L22), appels réels L70-71, puis
  `assembleContext(...)` (L81). Garde SC-003 vérifiée par commande (**aucun import réel** de
  `@/lib/db`/`rag/store`/Drizzle dans `src/lib/context/**` — seul un commentaire d'interdiction
  L10). `context-service.test.ts` **9 tests verts** (deux surfaces comptées, query vide sans appel,
  `include:["memory"]`, validation `tenantId`).
- **T020/T021** — `src/app/api/cognitive/context/route.ts` (scope `missionRead`, corps borné, sortie
  assainie) + `route.test.ts` **9 tests verts** rejoués.
- **T030/T031** — intégration planner **additive défaut-à-faux**, relue dans
  `src/app/api/planner/mission/route.ts` : `useContext: z.boolean().optional()` (L26), import
  `resolveContext` (L11), branchement conditionnel `if (useContext)` (L61) avec `try/catch` et
  repli `contextApplied = false` (L71), réponse `+= contextApplied` (L82). Le test
  `route.test.ts` **8 tests verts** nomme bien les trois jambes du contrat : défaut sans appel
  (L78), `useContext:false` identique (L89), bloc transpercé (L97), contexte vide sans bloc (L112),
  **échec → dégradation sans invention** (L120), et le garde-fou P041 « le contexte n'élargit
  JAMAIS les outils » (L129).
- **T040/T041/T042** — portes du jour : `tsc --noEmit` **EXIT 0** (`log/v0-gate-tsc.log`) ; ciblé
  `context` + `cognitive` + `planner` **42 passed / 0 failed** ; **suite complète 2739 passed /
  22 skipped / 0 failed**, `VITEST_EXIT=0` (`log/v0-vitest-full-2nov.log`) — #02/#05/#08/#09/#22/#24/
  LOT 17/orchestrated INTACTS.
- **T050** — `scripts/verify-context-live.ts` **existe (176 l.)** avec les preuves (a)–(e), dont
  l'isolation (« [6] isolation : resolveContext B → AUCUN fragment de A », L144-149) et le cleanup
  cascade résidu compté (L163). Preuve live **jouée le 28/10/2026** : **18 PASS / 0 FAIL** consignés
  au REGISTRE P047 — y compris le piège fail-soft (le document usuel n'est pas déqualifié en
  « mémoire ») et l'injection conservée **verbatim dans le cadre** #22.
- **T060/T061** — `engines.ts` `id: "context-engine"` (L393, `dependencies: ["memory-second-brain"]`
  L407) → `implementationStatus: "PROVEN"` + `validationStatus: "PROVEN-LIVE"` (relus ce jour) ;
  REGISTRE L119 + § P047 L679 → **PROVEN-LIVE** ; « graph traversal » **non réalisé et non revendiqué**
  (FR-011) comme l'écrit la tâche.

**Aucune case ouverte sur cette unité** depuis le rejeu du 02/11/2026 : **18 PASS / 0 FAIL**,
`EXIT 0`, résidu A = **0** (`log/v0-t051-context-live.log`), sur Neon + **Ollama réels**
(`GET http://127.0.0.1:11434/api/tags` → HTTP 200, `nomic-embed-text:latest` présent).

**Ce que j'ai écrit faux dans cette passe, corrigé par mesure :** une première note affirmait
« `DATABASE_URL` absent de `.env.local`, rejeu impossible ». **C'était faux** — double erreur de
sonde : (1) `grep "^DATABASE_URL="` manquait la ligne **8**, qui commence par **une espace**
(` DATABASE_URL=`) ; mesuré sans afficher la valeur : **PRESENT, longueur 151** ; (2) le script
avait été lancé via `npx tsx …`, forme qui **ne charge pas** `.env.local`, donc le script
s'auto-refusait (`verify-context-live.ts:53`). La commande exacte est celle de la tâche. Les formes
validées sont écrites dans `docs/GUIDE-PREUVES-KELYOS.md`.
