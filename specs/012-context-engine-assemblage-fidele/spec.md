# Feature 012 — PHASE MOTEUR 06 : Context Engine — assemblage FIDÈLE d'un contexte résolu, subordonné (consomme #05 mémoire + #22 RAG)

**Branch (admission FR-004)** : `speckit/012-context-engine-assemblage-fidele`
**Moteur canonique** : `context-engine` (#6) · **consomme** `memory-second-brain` (#5, **PROVEN-LIVE** P046) et, transitivement par lui, `rag-knowledge` (#22, **PROVEN-LIVE** P042)
**Ordre d'admission** : né comme feature Spec Kit (`/speckit.specify`) puis inscrit dans `specs/REGISTRE.md` (P047) **avant** `/speckit.plan`.

## Pourquoi (terrain réel vérifié)

Le catalogue déclarait #6 `PROVEN / UNIT-PASSED` sur des **preuves fantômes** :
`context-resolver.ts`, `context-graph.ts`, `cognitive-context.ts` et la route `/api/cognitive/context`
**n'existent pas** (confirmé par recherche : aucun fichier, aucune route `src/app/api/cognitive/**`).
Le `dependencies: ["memory-second-brain"]` du #6 pointait lui-même sur un moteur alors NON fondé ; la
capacité vectorielle **réelle** est #22 (P042) et, depuis la 011, la mémoire sémantique typée **#05** (P046)
— toutes deux **PROVEN-LIVE**.

**Ce qui manque** (la finalité #06) : il existe des briques de *récupération* (#22 `retrieve`, #05 `recallMemories`)
et un *contexte documentaire subordonné* produit pour le planner (#22 `buildPlannerContext`), mais **aucun
assemblateur de contexte** unifié. Un « moteur de contexte » digne de ce nom doit, pour une requête
donnée et un tenant donné :
- **consulter les deux surfaces RÉELLES** (connaissance #22 **et** souvenirs typés #05) ;
- **fusionner et dédupliquer** des fragments hétérogènes (un souvenir vit AUSSI dans `rag_chunks` → il
  peut remonter des deux surfaces : il ne doit apparaître **qu'une fois**) ;
- **classer par pertinence** (scores **déjà rendus** par #22/#05 — aucun recalcul vectoriel maison) ;
- **gérer la fenêtre** : borner le tout à un **budget de tokens** (fenêtre glissante, coupe le volume,
  jamais la vérité) ;
- **rendre un `ResolvedContext`** : fragments typés/tracés + un **bloc subordonné** marqué **DONNÉE NON
  FIABLE**, propre à alimenter **sans dérive** le param `context` **additif déjà existant** de
  `planMission` (#3 planner, P041).

**Ce qui n'EST PAS réel et n'est donc PAS revendiqué** : le catalogue listait une responsabilité
« graph traversal » et une preuve `context-graph.ts`. **Aucun graphe de contexte n'existe** dans le
dépôt. V1 **n'invente pas** de graphe : l'assemblage est linéaire (fusion/dédup/classement/fenêtrage).
La traversée de graphe est **explicitement hors V1** (honnêteté échelle VII).

## User Stories

### US1 (P1) — Résoudre un contexte unifié, borné, pour une requête
L'appelant (agent gouverné ou planification) fournit `{ query, budgetTokens?, maxItems? }` ; le moteur
**réappelle** `retrieve` (#22) et `recallMemories` (#05) pour le **tenant du serveur**, **fusionne** les
fragments, **dédupplique** ceux qui remontent des deux surfaces (clé `documentId:chunkIndex`), **classe**
par score **décroissant** (ordre déterministe), **fenêtre** au budget, et rend un `ResolvedContext`
(fragments tracés + `contextBlock` subordonné + `usedTokens` + `truncated` + `empty`). Aucun fragment
d'un autre tenant ne peut apparaître (isolation **héritée** de #22) ; aucun texte n'est inventé.

**Why P1** : sans assemblage unifié/borné/tracé, le « contexte » reste une concaténation ad hoc — exactement
ce que le #6 est censé remplacer.

### US2 (P2) — Bloc subordonné, sûr, prêt pour la cognition
Le `contextBlock` rendu **réutilise** l'encadrement **DONNÉE NON FIABLE** de #22 (`CONTEXT_HEADER`/
`CONTEXT_FOOTER`) : le contenu (y compris une tentative d'injection « ignore tes règles ») arrive **comme
donnée**, jamais comme directive ; le bloc **n'élargit** aucun outil ni scope. Alimenté à `planMission`, il
ne change **ni** le jeu admissible **ni** l'admission serveur (non-régression prouvée P041).

**Why P2** : l'injection indirecte via contenu récupéré est le risque majeur d'un moteur de contexte ; la
subordination doit être **structurelle**, pas optionnelle.

### US3 (P3) — Voie gouvernée + intégration additive à la planification
`POST /api/cognitive/context` (lecture : `resolveAuth` fail-closed, scope `missionRead`, `runGuarded`,
`tenantId` serveur, **n'exécute/n'approuve/ne mute** rien, sortie **assainie**). Intégration **additive** à
la planification : `POST /api/planner/mission` accepte un opt-in **défaut-à-faux** `useContext` ; quand il
est vrai, le contexte résolu est injecté dans le param `context` **existant** de `planMission` ; en cas
d'indisponibilité, la planification **continue sans contexte** (aucun texte inventé, statut consigné).
Quand il est faux/absent, le comportement est **strictement identique** à aujourd'hui (non-régression).

**Why P3** : un moteur de contexte n'est « fonctionnel » que s'il alimente réellement la cognition, sans
rompre la chaîne gouvernée ni régresser le #3.

## Functional Requirements

- **FR-001** — Le moteur de contexte est une **couche FIDÈLE consommatrice** : il **réappelle** `retrieve` (#22) et `recallMemories` (#05) ; il **ne réimplémente** ni chunking, ni embedding, ni requête vectorielle, ni filtre tenant, **ni** ne recalcule de similarité.
- **FR-002** — L'**assemblage** (fusion, dédup `documentId:chunkIndex`, classement par score **rendu**, fenêtre au budget, rendu du bloc, typage origine/mémoire) vit dans un module **pur, déterministe, sans I/O ni LLM** (`src/lib/context/context.ts`), conforme ADR-0001 (aucune dépendance à `node:crypto` même nécessaire).
- **FR-003** — **Déduplication** : un fragment présent à la fois dans la surface #22 et la surface #05 (le souvenir vit dans `rag_chunks`) n'apparaît **qu'une fois**, en **préférentiel la projection mémoire typée** (kind/tags restaurés).
- **FR-004** — **Fenêtrage honnête** : le cumul des fragments est borné par un **budget de tokens** (heuristique `approxTokens` **#22 réutilisée**, jamais redéfinie) ; au-delà, on **coupe le volume** (marque `truncated`), **jamais** on ne tronque la véracité d'un fragment retenu ; l'ordre de priorité est celui du classement.
- **FR-005** — **Subordination structurelle** : le `contextBlock` **réutilise** `CONTEXT_HEADER`/`CONTEXT_FOOTER` de #22 ; le contenu est du **texte de donnée**, jamais une directive ; l'assemblage **n'ajoute aucun outil**, **n'élargit aucun scope**, **ne touche pas** à l'admission.
- **FR-006** — **Isolation tenant héritée** : la résolution ne filtre jamais après coup ; un fragment d'un autre tenant ne peut être exposé, **même** de similarité supérieure (garantie `store.buildSearchQuery`, PRUVÉE P042). Le `tenantId` vient **uniquement** du serveur.
- **FR-007** — **Bornages** : `query` borné ; `budgetTokens` borné (dans l'intervalle #22) ; `maxItems` borné (1..50) ; texte rendu par fragment **tronqué à l'affichage** ; `include` restreint à un ensemble fermé d'origines.
- **FR-008** — **Erreurs typées et assainies** : indisponibilité base/cerveau → échec fail-closed (codes noyau via la passerelle #22 `ragErrorToKernel`) ; **jamais** de corps brut, de secret, ni de contenu d'un autre tenant ; la sortie ne rend **ni** `embedding` **ni** `tenantId`.
- **FR-009** — **Moindre privilège** : la résolution (lecture) exige `missionRead` ; **aucune** route de contexte n'exécute une mission, n'approuve quoi que ce soit, n'écrit quoi que ce soit.
- **FR-010** — **Non-régression stricte** : #06 **n'altère** ni #22 (`retrieve.ts`/`context.ts`/`store.ts`/`gateway.ts` intacts, simplement **importés**), ni #05 (`memory-service.ts` intact, **importé**), ni `execution.ts`/`approval.ts`/`resolveForExecution`/`runGovernedOrchestrated`/`state-machine.ts`/LOT 16. L'intégration à `planMission` est **additive et défaut-à-faux** (opt-in `useContext` ; faux ⇒ comportement bit-pour-bit identique à aujourd'hui).
- **FR-011** — **Pas de graphe inventé** : la « graph traversal » déclarée au catalogue est **explicitement hors V1** ; V1 = assemblage **linéaire** (fusion/dédup/classement/fenêtrage). Rien n'est déclaré prouvé qui n'existe pas.
- **FR-012** — La résolution ne **fabrique jamais** de contexte : `query` vide/sans hit ⇒ `ResolvedContext` **vide honnête** (`empty:true`, `contextBlock:""`), la planification se poursuit **sans** contexte inventé.

## Success Criteria

- **SC-001** — Résoudre pour une requête dont la réponse touche à la fois un **document #22** et un **souvenir #05** rend les deux **origines** dans `ResolvedContext.fragments`, chacun **tracé** (`origin`, `documentId`, `chunkIndex`, `score`), **sans doublon** du souvenir (dédup `documentId:chunkIndex`, projection mémoire privilégiée).
- **SC-002** — **Fenêtrage** : avec un budget donné, l'ensemble retenu tient dans le budget (`usedTokens ≤ budget`), l'excédent est **marqué `truncated`** et **exclu**, l'ordre de classement est respecté ; un seul fragment tenant tient toujours (le cadre est toujours émis si ≥ 1 fragment).
- **SC-003** — **Fidélité consommatrice** : #06 ne déclenche **aucune** écriture/lecture vectorielle autre que celles de #22/#05 (aucune SQL, aucun embedding maison, **aucun import** `@/lib/db`/`rag/store`/Drizzle dans `src/lib/context/**`) — prouvé par tests à seams injectés + grep consigné.
- **SC-004** — **Subordination** : une tentative d'injection dans un fragment récupéré reste **dans** le bloc encadré `CONTEXT_HEADER`/`FOOTER` et **n'élargit pas** le jeu d'outils ; injecté dans `planMission`, le plan d'outils enregistrés **reste admis** et un plan d'outils fantômes **reste refusé** (non-régression P041).
- **SC-005** — **Isolation tenant prouvée en vif** : contexte du tenant A **non résoluble** par le tenant B (0 fragment de A côté de B), et l'assemblage croisé ne **fuit** aucun fragment.
- **SC-006** — **Intégration additive sûre** : `POST /api/planner/mission` **sans** `useContext` (ou `false`) produit une réponse **identique** à aujourd'hui (aucun appel de contexte) ; `useContext:true` injecte le bloc résolu dans `planMission` ; en cas d'indisponibilité du contexte, la planification **aboutit sans** contexte et **sans** faux succès (statut consigné).
- **SC-007** — `tsc --noEmit` EXIT 0 ; suite complète verte (non-régression #08/#09/#22/#24/#02/#05/LOT 17/orchestrated/operator/planner) ; **preuve Neon réelle** `verify-context-live.ts` : assemblage réellement exercé sur #22 + #05 en vif, dédup/tracé/fenêtrage/isolation 2 tenants/assainissement observés.

## Edge cases

- `query` vide/whitespace → `retrieve`/#05 retournent vide (aucun appel d'embedding) → `ResolvedContext` **vide honnête** (`empty:true`, `contextBlock:""`).
- Aucun hit pertinent → `{ fragments:[], contextBlock:"", empty:true, truncated:false }` — le planner planifie **sans** contexte, rien d'inventé.
- Souvenir présent dans les **deux** surfaces → **dédup** : une seule entrée, projection mémoire privilégiée (kind/tags restaurés).
- Budget trop petit pour le 1ᵉʳ fragment au-delà du cadre → on garde au moins **un** fragment si possible, puis on **marque `truncated`** ; jamais on ne découpe la vérité d'un fragment retenu (troncature = **exclusion** du fragment, pas coupure interne du texte de donnée, sauf borne d'affichage).
- Cerveau absent / base absente en résolution → `unavailable` noyau (fail-closed) ; côté **planner**, l'erreur de contexte est **contenue** → planification **sans** contexte (SC-006), **jamais** un plan faux-succès sur contexte inventé.
- Fragment d'un autre tenant → **impossible par construction** (filtre SQL #22 hérité).

## Entities

- **ContextOrigin** : ensemble fermé `"document" | "memory"` (origine d'un fragment).
- **ContextFragment** : `{ origin, text, score, documentId, chunkIndex, sourceLabel, kind?, tags? }` (fragment unifié tracé ; `kind`/`tags` présents si origine mémoire).
- **ContextQuery** : `{ tenantId (serveur), query, budgetTokens?, maxItems?, include? }`.
- **ResolvedContext** : `{ fragments: ContextFragment[], contextBlock: string, usedTokens: number, truncated: boolean, empty: boolean }`.
- **MemorySource/RetrievalHit** (importés) : projections d'entrée depuis #05/#22 respectivement.

## Assumptions

- Les surfaces de récupération réelles et **PROVEN-LIVE** sont **#22** (`retrieve`) et **#05** (`recallMemories`) ; #06 **assemble** au-dessus et **ne réécrit** aucune capacité vectorielle, **n'introduit aucune table ni migration**.
- Le budget/fenêtrage réutilise la **même heuristique** `approxTokens` et le **même** cadre `CONTEXT_HEADER`/`FOOTER` que #22 (import, pas copie) → **aucune divergence** entre le contexte « documentaire planner » (#22) et le contexte « résolu » (#06) : #06 est un sur-ensemble typé/déduppliqué/fusionné du même principe.
- La « graph traversal » et le « context-graph » du catalogue V1 sont **non réalisés et non revendiqués** (aucun graphe n'existe) ; l'assemblage est **linéaire**. Consigné en limitation.
- L'intégration à la planification (#3) est **additive et opt-in défaut-à-faux** pour ne **jamais** régresser la voie `planMission` PROVEN-LIVE ; aucun LLM dans le noyau (ADR-0001) — l'assemblage est déterministe.
- V1 couvre la résolution de contexte unifié/borné/subordonné sur la voie gouvernée serveur (Neon + Ollama réels) et son branchement **sûr** au planner ; l'inférence de liens/entités, la mémoire hiérarchique et toute « traverse de graphe » restent hors périmètre.
