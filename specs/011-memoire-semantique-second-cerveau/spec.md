# Feature 011 — PHASE MOTEUR 05 : Memory / Second Brain — mémoire sémantique fidèle, consommatrice du RAG (#22)

**Branch (admission FR-004)** : `speckit/011-memoire-semantique-second-cerveau`
**Moteur canonique** : `memory-second-brain` (#5) · **consomme** `rag-knowledge` (#22, **PROVEN-LIVE**) pour le stockage vectoriel et le rappel sémantique
**Ordre d'admission** : né comme feature Spec Kit (`/speckit.specify`) puis inscrit dans `specs/REGISTRE.md` (P046) **avant** `/speckit.plan`.

## Pourquoi (terrain réel vérifié)

Le catalogue déclarait #5 `IMPLEMENTED / CONTRACT-PROVEN` sur des **preuves fantômes** :
`memory-vertical.ts`, `cognitive-context.ts` et la route `/api/memory (GET/POST)` **n'existent pas**
(confirmé par recherche : aucun fichier, aucune route `src/app/api/memory/**`). La seule capacité
RÉELLEMENT prouvée de stockage vectoriel + rappel sémantique tenant-scopé est le moteur **#22 RAG**
(`src/lib/rag/` — ingest → chunking → embeddings Ollama → `rag_chunks` pgvector → retrieve),
**PROVEN-LIVE** (P042). La limitation catalogue du #5 le dit elle-même : « Rappel sémantique dépend
du moteur RAG (#22) ».

**Ce qui manque** (la finalité #05) : il n'existe **aucune abstraction « mémoire »** au-dessus du RAG.
Le RAG stocke/retrie des *documents* ; le « second cerveau » doit stocker/rappeler des **souvenirs**
(entry = contenu + type + étiquettes + locuteur-tenant), avec :
- **persistance durable** d'un souvenir (réversible, idempotente : revérifier le même souvenir ne le duplique pas) ;
- **rappel sémantique** par similarité (le RAG le fait déjà, mais ne projette pas en « entrées de mémoire » typées/tagguées) ;
- **consolidation honnête** (le modèle V1 = collection append/merge par empreinte de contenu ; aucune « fusion » LLM inventée).

## User Stories

### US1 (P1) — Enregistrer un souvenir durablement (sémantiquement indexé)
L'opérateur (ou un agent gouverné) **mémorise** un contenu : `{ content, kind?, tags? }`. Le souvenir est
vectorisé et persisté **en réutilisant intégralement le pipeline #22** (`ingestDocument`) — chunking
déterministe, embeddings Ollama **réels**, persistance `rag_chunks` **tenant-scopée**. Le `tenantId` vient
**uniquement** du contexte d'authentification serveur, jamais du client. Succès signalé **seulement si** la
vectorisation ET la persistance ont réellement réussi (sinon refus typé, rien d'écrit). La ré-mémorisation
d'un contenu **identique** converge vers la **même** entrée (idempotence, pas de duplication).

**Why P1** : sans écriture durable réellement indexée, « mémoire persistante à long terme » est une promesse vide.

### US2 (P2) — Rappeler les souvenirs pertinents sémantiquement
L'opérateur pose une requête en langage naturel ; le moteur renvoie les **entrées de mémoire** les plus
proches (type + étiquettes + contenu + score), **en réappelant `retrieve` #22** (similarité cosinus, filtre
tenant **porté dans la SQL**). État « sans résultat » rendu **honnêtement** (aucun souvenir inventé). Sortie
**bornée** (top-k + budget). Aucun souvenir d'un autre tenant ne peut être exposé, même plus proche.

**Why P2** : le rappel contextuel est la finalité mémorielle ; il doit être sémantique et isolé, pas un simple `LIKE`.

### US3 (P3) — Voie gouvernée + rendu sobre dans le cockpit
`POST /api/memory` (écriture gouvernée : `resolveAuth` fail-closed, scopes d'écriture `missionWrite`+`toolExecute`)
et `POST /api/memory/recall` (lecture : scope `missionRead`). Un rendu **additif** « dedans, pas autour » expose
le rappel sémantique en **lecture seule** dans l'app Notes, sans toucher au store local ni à aucune garde.

**Why P3** : la mémoire doit être utilisable par un humain dans le produit, bornée et gouvernée.

## Functional Requirements

- **FR-001** — L'abstraction mémoire est une **couche FIDÈLE consommatrice de #22** : elle **réappelle** `ingestDocument` et `retrieve` (`src/lib/rag/`) ; elle **ne réimplémente** ni chunking, ni embedding, ni requête vectorielle, ni filtre tenant.
- **FR-002** — Le **codage/décodage** d'un souvenir (type + étiquettes + empreinte de contenu ↔ champ `source` RAG) vit dans un module **pur, déterministe, sans I/O ni LLM** (`src/lib/memory/memory.ts`), conforme ADR-0001 (sauf `node:crypto` pour l'empreinte de contenu).
- **FR-003** — Une **empreinte de contenu** (`deriveMemoryRef`) stable et déterministe sert de **clé d'idempotence** : deux contenus normalisés identiques → même `ref` → même `source` → même `documentId` RAG (#22 `stableDocumentId`) → **aucune duplication**.
- **FR-004** — La persistance et le rappel passent **exclusivement** par le magasin vectoriel tenant-scopé #22 ; **aucune nouvelle table, aucune migration**. Le `tenantId` vient du serveur (FR-001 #22), jamais du client.
- **FR-005** — **Isolation tenant stricte héritée de #22** : le rappel ne filtre jamais après coup ; un souvenir d'un autre tenant ne peut être exposé même de similarité supérieure (c'est la garantie `store.buildSearchQuery`, déjà PRUVÉE en vif P042).
- **FR-006** — Le **rappel projette** les hits #22 en `MemoryEntry` typée : `{ ref, kind, tags[], text, score, documentId, chunkIndex }`. Un `source` RAG qui n'est **pas** une mémoire (document classique) est **ignoré** (ou rendu `kind: "note"`, tags vides) — jamais de réinvention de métadonnée.
- **FR-007** — **Bornage honnête** : taille de `content` bornée à l'écriture (délègue à la limite `maxDocBytes` #22 + garde explicite) ; `kind` dans un ensemble fermé ; `tags` compte et longueur bornés ; rappel borné (top-k + budget #22).
- **FR-008** — **Erreurs typées et assainies** : indisponibilité base/cerveau → échec fail-closed (codes noyau `unavailable`/`invalid_input`/`conflict` via la passerelle #22) ; **jamais** de corps brut, de secret, ni de contenu d'un autre tenant.
- **FR-009** — **Moindre privilège** : écriture = scopes d'écriture (`missionWrite`, `toolExecute`) ; rappel = scope de lecture (`missionRead`). Aucune route mémoire n'exécute une mission, n'approuve quoi que ce soit, n'élargit aucun scope.
- **FR-010** — **Non-régression stricte** : #05 **n'altère** ni #22 (`ingest.ts`/`retrieve.ts`/`store.ts`/`gateway.ts` intacts), ni `execution.ts`/`catalogue-bridge.ts`/`approval.ts`/`resolveForExecution`, ni `runGovernedOrchestrated`/`state-machine.ts`, ni le LOT 16 (journal). Cognition séparée de l'exécution (ADR-0001).
- **FR-011** — **Consolidation V1 = modèle collection append/merge par empreinte**, explicitement **non-LLM** : « fusion » = revérifier le même contenu converge (idempotence) ; aucune synthèse/suppression automatique inventée (honnêteté échelle VII).
- **FR-012** — Le rendu frontend est **additif et lecture seule** ; le parseur client (`memoryClient.ts`) **normalise fail-fermé** (structure inattendue → erreur typée, jamais de valeurs inventées) et ne réintroduit aucun champ interne.

## Success Criteria

- **SC-001** — Enregistrer `{content, kind, tags}` persiste RÉELLEMENT des fragments vectoriels dans `rag_chunks` (compteur > 0, modèle `nomic-embed-text`, dimension 768), via #22 ; un second appel avec le **même contenu** ne **duplique** pas (même `documentId`, compte stable).
- **SC-002** — Rappeler par requête sémantiquement proche renvoie l'entrée mémorisée avec son `kind` et ses `tags` **restaurés** depuis `source`, un `score` cohérent, et **rien d'un autre tenant**.
- **SC-003** — **Fidélité consommatrice** : #05 ne déclenche **aucune** écriture/lecture vectorielle autre que celles de #22 (aucune SQL, aucun embedding maison) — prouvé par tests injectant des seams `ingest`/`retrieve` et par absence d'import `db`/`store` hors `src/lib/rag/`.
- **SC-004** — **Idempotence & déterminisme** de l'empreinte de contenu : mêmes signaux normalisés → même `ref` ; contenu altéré → `ref` différent.
- **SC-005** — **Isolation tenant prouvée en vif** : mémoire du tenant A **non rappelable** par le tenant B (recall B → 0 hit sur le contenu de A), et **non écrasée** par A↔B (documentIds distincts).
- **SC-006** — Aucune route mémoire n'exécute de mission ni n'approuve ; écriture exige les scopes d'écriture, rappel le scope de lecture (403/401 sinon).
- **SC-007** — `tsc --noEmit` EXIT 0 ; suite complète verte (non-régression #08/#09/#22/#24/#02/LOT 17) ; **preuve Neon réelle** `verify-memory-live.ts` : remember→recall fidèle, idempotence, isolation 2 tenants, assainissement.

## Edge cases

- Contenu vide/whitespace après normalisation → refus `invalid_input`, rien d'écrit (délègue la garde `empty` #22).
- Contenu trop volumineux → `too_large` (#22) ; la route mémoire le traduite en refus typé, jamais un faux succès.
- `source` RAG rappelé qui n'est pas une mémoire (document usuel #22) → projeté `kind: "note"`, `tags: []` (aucune invention).
- Cerveau local indisponible à l'enregistrement → `embedding_unavailable` (#22) → `unavailable` noyau ; rien d'écrit.
- Base non configurée → `store_unavailable` → refus fail-closed ; aucune promesse de mémorisation.
- Rappel sans aucun hit → `{ entries: [], empty: true }` (honnête, aucun souvenir fabriqué).

## Entities

- **MemoryKind** : ensemble fermé `"note" | "fact" | "preference" | "episode"`.
- **MemoryEntry** (rappel) : `{ ref, kind, tags: string[], text, score, documentId, chunkIndex }`.
- **RememberInput** : `{ content, kind?, tags? }`.
- **RememberResult** : `{ memoryId, ref, kind, tags[], chunksPersisted, embeddingModel, embeddingDimension }`.
- **MemorySource** (encodage `source` RAG) : structure déterministe encodant `kind`, `ref`, `tags` dans la chaîne `source` (≤ borne #22 300), réversible par `decodeMemorySource`.

## Assumptions

- La source de vérité du stockage vectoriel et du rappel sémantique reste **#22** (`src/lib/rag/`) ; #05 **aborde/projette** des souvenirs au-dessus, **ne réécrit** aucune capacité de #22 et **n'introduit** aucune table propre.
- Un souvenir est stocké comme **document RAG** dont le `source` porte la sémantique mémoire (type/ref/étiquettes) ; le texte du souvenir est le contenu vectorisé.
- L'empreinte de contenu (`ref`) est une **clé d'idempotence déterministe** (SHA-256 borné), **pas** une signature à clé ni un identifiant globally-unique fourni par le client.
- « Consolidation » V1 = collection + convergence par empreinte (append/merge) ; **aucune** consolidation LLM (synthèse/fusion sémantique) n'est déclarée prouvée — consignée hors V1 (ADR-0001 : pas de LLM dans le noyau).
- V1 couvre la persistance/rappel de souvenirs sur la voie gouvernée serveur (Neon + Ollama réels) ; l'import/export massif, la hiérarchie de mémoire et la mémoire épisodique horodatée avancée restent hors périmètre.
