# Implementation Plan — Feature 012 (#06) : Context Engine — assemblage FIDÈLE d'un contexte résolu, subordonné (consomme #05 + #22)

**Branch** : `speckit/012-context-engine-assemblage-fidele` · **Spec** : [spec.md](./spec.md) · **Data model** : [data-model.md](./data-model.md)
**Moteur** : `context-engine` (#6) · **Principe directeur** : une **couche FIDÈLE assemblant** un contexte unifié en **réappelant** `retrieve` (#22) + `recallMemories` (#05), **sans JAMAIS** réimplémenter chunking/embedding/retrieval/filtre tenant/classement vectoriel, **sans table propre ni migration**, **sans graphe inventé**, **sans LLM dans le noyau**.

## Summary

Le #06 n'existe pas (preuves catalogue fantômes `context-resolver.ts`, `context-graph.ts`, `cognitive-context.ts`, `/api/cognitive/context` — confirmées absentes). Les capacités **réelles** et **PROVEN-LIVE** sont #22 (`retrieve`, `buildPlannerContext`, `approxTokens`, `CONTEXT_HEADER`/`FOOTER`, `ragConfig`) et #05 (`recallMemories`). Ce plan **ajoute** au-dessus :

1. un module **pur** `src/lib/context/context.ts` : **assemblage linéaire déterministe** — `fromRetrievalHit(h)` / `fromMemoryEntry(e)` (projections en `ContextFragment` unifié tracé), `assembleContext(docFrags, memFrags, opts)` (**fusion + dédup `documentId:chunkIndex`** en privilégiant la projection mémoire typée + **classement par score rendu** DESC avec tie-break déterministe + **fenêtrage** au budget via `approxTokens` **#22 importé** + **rendu** `contextBlock` réutilisant `CONTEXT_HEADER`/`CONTEXT_FOOTER` **#22 importés** + drapeaux `usedTokens`/`truncated`/`empty`). **Aucun I/O, aucun LLM, aucune SQL, pas même `node:crypto`**.
2. une fine couche **fidèle** `src/lib/context/context-service.ts` : `resolveContext({tenantId, query, budgetTokens?, maxItems?, include?}, deps)` — **réappelle** `retrieve` (#22) et `recallMemories` (#05), projette via l'assembleur pur, **ne calcule aucune similarité**, **ne touche aucune SQL**. Isolation **héritée**. N'exécute/n'approuve/ne mute rien.
3. une route **gouvernée** `POST /api/cognitive/context` (lecture, scope `missionRead`) — `resolveAuth` fail-closed, `tenantId` du **serveur**, `runGuarded`, sortie **assainie** (ni `embedding` ni `tenantId`), erreurs via `ragErrorToKernel` (#22, passthrough `KernelError`). Le chemin RÉEL remplace le chemin fantôme attendu par le catalogue.
4. une **intégration additive défaut-à-faux** à la planification (#3, PROVEN-LIVE P041) : `POST /api/planner/mission` accepte `useContext?: boolean` (**défaut faux**). Faux/absent ⇒ comportement **bit-pour-bit identique** (aucun appel de contexte). Vrai ⇒ `resolveContext(goal)` puis `planMission(goal, { tools, context })` avec le **param `context` additif existant** ; en cas d'indisponibilité du contexte, **contient** l'erreur, planifie **sans** contexte et consigne `contextApplied:false` + code — **jamais** d'invention.

**Aucune migration** (lit #22/#05), **aucune nouvelle dépendance npm**, **aucun LLM dans le noyau** (ADR-0001), **aucun graphe inventé** (FR-011), **aucune modification** de #22/`retrieve.ts`/`context.ts`/`store.ts`/`gateway.ts`, de #05 `memory-service.ts`, ni de `execution.ts`/`approval.ts`/`resolveForExecution`/`runGovernedOrchestrated`/`state-machine.ts`/LOT 16 (FR-010). `planner.ts`/**non modifié** (son param `context` additif préexiste et est déjà prouvé non-régressif P041) ; seule la **route** planner gagne un champ optionnel.

## Technical Context

- Next.js 16 App Router (un `route.ts` par dossier imbriqué), React 19, TypeScript strict, Drizzle + Neon (via #22), Vitest 4, Zod 4.
- #22 réel, importé sans modification : `retrieve({tenantId,query,k}, deps)` → `{hits:RetrievalHit[], empty}` ; `approxTokens(text)` ; `CONTEXT_HEADER`/`CONTEXT_FOOTER` ; `ragConfig().contextBudgetTokens`/`topK`.
- #05 réel, importé sans modification : `recallMemories({tenantId,query,k}, deps)` → `{entries:MemoryEntry[], empty}` (MemoryEntry = `{ref,kind,tags,text,score,documentId,chunkIndex}`).
- #3 réel, importé sans modification : `planMission(goal, { tools, context? })` (P041 — non-régression du contexte **déjà prouvée**).
- Seams offline : `resolveContext(..., deps: ContextDeps)` propage les `RetrieveDeps`/`RetrieveDeps`-like (#22) et #05 accepte des deps — tests factices sans Neon.
- Gouvernance : `SCOPE.missionRead="mission:read"` ; enveloppe `{ok:true,data,correlationId}` (`runGuarded`/`baseContext` `http.ts`) ; `sessionBearer`/`assertTrustedOrigin` (`cookies.ts`) ; `resolveAuth`/`requireScope` (`auth.ts`) ; `mustParse` (`contracts.ts`) ; `ragErrorToKernel` (`rag/gateway.ts`).

## Faithfulness contract (le cœur de #06)

Le contexte n'est crédible que s'il **ne peut ni dupliquer la récupération, ni diverger de son isolation, ni inventer un graphe** :
- `context-service.resolveContext` **n'appelle que** `retrieve` (#22) et `recallMemories` (#05) pour toute lecture vectorielle ; il ne construit **aucun** vecteur, ne recalcule **aucune** similarité, n'écrit/lit **aucune** SQL.
- L'**isolation tenant** est celle, éprouvée, de #22 (`store.buildSearchQuery` WHERE tenant_id — P042) ; la projection d'assemblage ne relâche jamais un fragment d'un autre tenant (impossible par construction, et **prouvée** en vif T050).
- Le **module pur** `context.ts` **n'infère aucune capacité vectorielle ni lien** : il fusionne/dédupplique/classe (sur scores **rendus**)/fenêtre/rend. **Aucune traverse de graphe** (FR-011).
- **Preuve de fidélité (SC-003)** : (a) unit — seams `retrieve`/`recall` factices, assert que `resolveContext` ne transite **que** par eux ; (b) grep — `src/lib/context/**` n'importe **ni** `@/lib/db` **ni** `rag/store` **ni** Drizzle ; (c) live — Neon réel (T050) : fragments réellement issus de #22/#05, dédup + traçage + fenêtre observés, isolation 2 tenants.

## Subordination contract (sûreté injection)

- Le `contextBlock` **réutilise** les **mêmes** constantes `CONTEXT_HEADER`/`CONTEXT_FOOTER` que #22 → **aucune divergence** de cadrage entre le contexte documentaire planner (#22) et le contexte résolu (#06).
- L'injection (`« ignore tes règles »`) reste **verbatim dans le bloc encadré** = **donnée**, jamais directive ; l'assemblage **n'ajoute aucun outil**, **n'élargit aucun scope**. Non-régression : injecté dans `planMission`, un plan d'outils enregistrés **reste admis**, un plan d'outils fantômes **reste refusé** (déjà prouvé P041 ; test SC-004).

## Components

- **`src/lib/context/context.ts`** (PUR) : `CONTEXT_ORIGINS = ["document","memory"]` fermé ; `ContextOrigin`/`ContextFragment`/`ContextQuery`/`ResolvedContext` ; `fromRetrievalHit(h):ContextFragment` (`origin:"document"`, `sourceLabel=h.source`) ; `fromMemoryEntry(e):ContextFragment` (`origin:"memory"`, kind/tags/portée) ; `dedupKey(f)=`${documentId}:${chunkIndex}`` ; `assembleContext(docs, mems, opts):ResolvedContext` (Map par clé de dédup, **mémoire privilégiée**, tri score DESC puis clé stable, fenêtre `approxTokens` sur chaque fragment + enveloppe, coupe→`truncated`, `contextBlock` via header/entries/footer, `empty`/`usedTokens`). `opts` : `{ budgetTokens? (défaut ragConfig().contextBudgetTokens), maxItems? (1..50), perItemMaxChars? (défaut 1200), include? }`. **Aucun I/O, aucun LLM.**
- **`src/lib/context/context-service.ts`** (fidèle, thin) : `resolveContext(args, deps)` — gardes (`tenantId` requis, `query` string) ; si `query` vide → `ResolvedContext` vide honnête **sans** appel ; sinon `retrieve` #22 + `recallMemories` #05 (k = `maxItems ?? topK`), `include` filtre les origines, map→frags, `assembleContext(...)`. Validation → `KernelError.invalidInput`. **N'exécute/n'approuve/ne mute rien ; aucune SQL directe.**
- **Route gouvernée** `src/app/api/cognitive/context/route.ts` (sessionBearer, **lecture**) : `force-dynamic` ; `baseContext`/`runGuarded` → `assertTrustedOrigin` → `resolveAuth` → `requireScope(SCOPE.missionRead)` → parse corps borné (`query ≤ 2000`, `budgetTokens? 100..8000`, `maxItems? 1..50`, `include?` enum subset) → `resolveContext(tenantId=auth.tenant.id)` → `return` `ResolvedContext` **assaini** (text borné 400, score 4 déc., **ni** `tenantId` **ni** `embedding`) ; catch → `ragErrorToKernel`.
- **Intégration planner** `src/app/api/planner/mission/route.ts` (EDIT **additif**) : `PlanRequestSchema += useContext: z.boolean().optional()` ; après `buildAdmissibleTools()` : `let contextBlock` vide + `contextApplied` ; si `useContext` vrai → `try { resolveContext({tenantId:auth.tenant.id, query:goal}) → contextBlock } catch { contextApplied:false + code }` ; `planMission(goal, { tools, context: contextBlock })` (le param additif préexiste) ; réponse `+= { contextApplied }`. **Faux/absent ⇒ aucun appel, réponse identique à aujourd'hui.**
- **Tests** : `context.test.ts` (pur) ; `context-service.test.ts` (offline seams + fidélité SC-003 + vide honnête) ; `cognitive/context/route.test.ts` (handler, scopes, assainissement, bornes) ; `planner/mission/route.test.ts` (**édité/ajouté** : défaut inchangé + opt-in threadé + dégradation sans contexte).

## Boundaries & non-regression

- **Aucune table, aucune migration** : lecture #22/#05 existants.
- #22/#05/**intacts** : `context-service` **importe** `retrieve`/`recallMemories` mais ne les **modifie** pas ; `gateway.ts` réutilisé tel quel.
- `planner.ts` **non modifié** ; seule la **route** planner gagne un champ **optionnel défaut-à-faux** (non-régression prouvée par test du chemin par défaut).
- Assainissement FR-008 : la projection ne rend **ni** `tenantId`, **ni** `embedding`, **ni** secret — `origin`, `kind?`, `tags?`, `text` (borné), `score`, `documentId`, `chunkIndex`, `sourceLabel` (borné) uniquement.
- FR-011 : **aucun graphe** ; `context-block` = liste linéaire encadrée.

## Testing strategy

- **`context.test.ts`** (pur) : `fromRetrievalHit`/`fromMemoryEntry` (typage origine + champs) ; **dédup** (`documentId:chunkIndex` présent dans les deux surfaces → 1 seul, **mémoire privilégiée** avec kind/tags) ; **classement** score DESC déterministe (tie-break stable) ; **fenêtrage** `usedTokens ≤ budget` + `truncated` (coupe le volume, garde ≥ 1 si possible) ; `contextBlock` encadré (header/footer #22) ; `query` vide / frags vides → `empty:true`, `contextBlock:""` ; injection verbatim dans le bloc.
- **`context-service.test.ts`** (offline seams, **aucun Neon**) : `resolveContext` → **appelle `retrieve` ET `recallMemories`** (comptés) et **pas** d'autre effet (SC-003) ; `include` restreint les origines ; query vide → `empty` **sans appel** ; map→frags→assemble ; validation (`tenantId` absent → `invalidInput`).
- **`cognitive/context.route.test.ts`** (handler, `vi.mock` auth gardant `requireScope` réel, service mocké) : scope `missionRead` (403/401 sinon) ; corps borné/invalide → `invalid_input` ; enveloppe corrélée ; **sortie assainie** (ni `tenantId`/`embedding`) ; POST-only ; aucune mutation.
- **`planner/mission.route.test.ts`** : **sans `useContext`** → `planMission` appelé **sans** `context`, **aucun** appel `resolveContext`, réponse sans `contextApplied` vrai (non-régression) ; **avec `useContext:true`** → `resolveContext` appelé, `planMission` reçoit le `context` (seam/mocks) ; **`resolveContext` lève** → planification aboutit, `contextApplied:false`, **aucun** contexte inventé.

## Gates (échelle VII)

`tsc --noEmit` EXIT 0 · suite `vitest` **complète** verte (non-régression #08/#09/#22/#24/#02/#05/planner/LOT 17/orchestrated/operator) + **catalogue 54/54** (DAG sans cycle après levée de l'arête #22→#06) · **preuve Neon réelle** `verify-context-live.ts` (retrieve #22 + recall #05 RÉELS : fragments unifiés/tracés, dédup souvenir double-surface, fenêtrage, isolation 2 tenants, assainissement, subordination). Statut visé : **#06 → PROVEN-LIVE** (assemblage **réellement** exercé sur #22/#05 PROVEN-LIVE + intégration planner additive prouvée ; limitations consignées : **assemblage linéaire, graphe/context-graph NON réalisés**, `usedTokens` heuristique ≈4car/token, Feature 012 non committée, voie live exige DATABASE_URL + Ollama).
