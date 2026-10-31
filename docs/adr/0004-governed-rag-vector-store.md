# ADR 0004 — Governed RAG: dedicated tenant-scoped vector store, validated embedding dimension, in-query tenant filter, fail-closed unavailability

**Status:** Accepted

**Date:** 2026-10-28

**Relates to:** ADR-0001 (brain-agnostic runtime) · Feature 007 (`specs/007-rag-retrieval-gouverne`) · moteur #22 RAG · remplace l'intention du track archivé `P019-rag-dwwm-pgvector`

## Context

Kelyos doit fournir au planificateur gouverné (Feature 006) un **contexte documentaire réel, persisté et récupéré de façon contrôlée** (moteur #22 RAG). L'audit `LOT KELYOS-RAG-01` et l'arbitrage `LOT KELYOS-RAG-02` établissent l'état réel du socle :

- **Aucune chaîne RAG n'existe.** La seule récupération présente (`src/lib/dwwm/competencies.ts`, outil `doc.query`) est un **filtrage par mots-clés** sur un référentiel statique — sans embeddings ni recherche vectorielle. Les fichiers `knowledge-*.ts` cités comme preuves du #22 dans le catalogue sont **fantômes**.
- **`dwwm_chunks`** est la seule table vectorielle : dimensions **1536** (OpenAI cloud supposé) et **512**, **sans colonne tenant**, indexée par `(source_path, chunk_index)` pour un **corpus pédagogique**. Elle est inadaptée à un RAG aligné sur le modèle local (`nomic-embed-text`, dimension candidate **768**) et à l'isolation multi-tenant.
- Le provider d'embeddings réel (`src/lib/planner/providers/ollama.ts`, Feature 006) **ne valide pas la dimension** de chaque vecteur ; le « 768 » provient d'une **observation live ponctuelle**, non verrouillée par test.
- La **couche de connexion** est `drizzle(neon-http)` : chaque appel est **une requête = un aller-retour HTTP**, donc un **GUC de session** (et par extension la **RLS pilotée par variable de session**) n'est **pas fiable** d'une requête à l'autre.
- L'**applicateur de migrations** (`scripts/apply-migrations.mjs`) est **strictement additif** : il n'exécute que `CREATE TABLE`/`ADD CONSTRAINT`/`CREATE INDEX` et **jamais** `ALTER`/`DROP`. De plus, Drizzle **ne génère ni** l'extension `vector` **ni** les index d'opclass HNSW — ceux-ci vivent en SQL brut.
- Le RAG ne doit **pas** élargir la surface d'attaque : le planner gouverné et son admission par registre serveur (`buildDefaultRegistry()`) restent la seule frontière des outils ; `runGovernedOrchestrated` (voie déterministe prouvée LOT 19/20) ne doit pas devenir non déterministe.

## Decision

1. **Magasin vectoriel dédié `rag_chunks`, création strictement additive.** Le RAG persiste dans **une nouvelle table** (`rag_chunks`), et **non** en évoluant `dwwm_chunks`. La table porte : `tenant_id NOT NULL`, `document_id`, provenance/source, `chunk_index`, texte, `embedding vector(<DIM>)`, `embedding_model`, `embedding_dimension`, horodatages ; une **contrainte d'unicité** `(tenant_id, document_id, chunk_index)` (idempotence de réingestion) ; un **index de recherche vectorielle** (HNSW cosine) et un **index tenant**. L'extension `vector` et l'index d'opclass sont écrits en **SQL brut** dans la migration (`drizzle/NNNN_rag_*.sql`), appliquée par le script additif. `dwwm_chunks` et les données pédagogiques **restent inchangées**.

2. **Dimension explicitement configurée et vérifiée à l'exécution.** Une constante de configuration **appariée au modèle** est la **source de vérité**. Chaque vecteur produit DOIT être validé (`v.length === DIM`) avant usage ; toute réponse de dimension incohérente DOIT être **rejetée** (erreur typée). La colonne `vector(<DIM>)` fournit une **défense en profondeur** au niveau Postgres. Le `embedding_model`/`embedding_dimension` étant stockés par fragment, un **changement de modèle** se **détecte** et interdit le mélange de représentations. La valeur **768** est **candidate** et **à confirmer par une mesure réelle** sur Ollama avant que la configuration soit dite confirmée ; les fragments déjà persistés ne sont **jamais** revalidés silencieusement (réindexation explicite seule).

3. **Isolation tenant portée dans la requête.** Le `tenant_id` provient **exclusivement** du contexte d'authentification serveur (`resolveAuth`), **jamais** d'un `tenantId` client. Le **filtre tenant est intégré à la requête SQL de recherche** (`WHERE tenant_id = <valeur-serveur>` avec la similarité `ORDER BY embedding <=> $query` et `LIMIT k` dans la **même requête**, valeurs en **paramètres liés**). La RLS n'est **pas** retenue comme mécanisme primaire, compte tenu du modèle de connexion mono-requête ; elle reste une piste de durcissement si la topologie de connexion change.

4. **Politique d'indisponibilité : échec explicite et typé.** Si Ollama, la base (`isDatabaseConfigured()` faux) ou la recherche est indisponible/en échec, le système retourne une **erreur machine typée**, **sans** contexte fictif, **sans** déclaration de succès mensongère, et **sans** repli silencieux vers `simEngine` ou un mock.

5. **Intégration additive et subordonnée au planner.** Le retrieval produit un **contexte typé, borné et traçable**, explicitement marqué comme **donnée documentaire non fiable**, transmis au planner gouverné. Le RAG **ne peut** ni ajouter d'outil, ni modifier scopes/autorisations, ni contourner l'admission du registre ni la machine gouvernée, ni toucher `runGovernedOrchestrated`. Les instructions contenues dans les documents sont traitées comme de la **donnée**, jamais comme des directives.

## Consequences

- **Positif :** le RAG est **aligné sur le modèle local réel** (dimension validée) et **strictement isolé par tenant** dès la requête ; les **données pédagogiques** et lots prouvés sont **préservés** (aucune altération de schéma existant) ; la **gouvernance reste l'autorité** (admission inchangée, voie déterministe intacte) — conforme ADR-0001 et au principe VI (additif, non-régression).
- **Positif :** la détection de dimension/modèle empêche la **dérive silencieuse** si le modèle d'embedding évolue ; l'idempotence évite l'accumulation de doublons.
- **Trade-off :** une table dédiée ajoute un objet de schéma et une migration (non destructifs) plutôt que de réutiliser l'existant ; choisi parce que la retrofit de `dwwm_chunks` serait **destructive** et refusée par l'applicateur additif.
- **Trade-off :** le filtrage tenant **applicatif-en-requête** (et non RLS) est dicté par le modèle de connexion `neon-http` ; la protection repose sur l'obligation de **porter `WHERE tenant_id` dans chaque requête vectorielle**, ce que les tests d'isolation doivent couvrir explicitement.
- **Règle :** les **mocks ne prouvent** ni persistance, ni recherche vectorielle réelle, ni isolation ; seuls des tests d'intégration sur base réelle + Ollama actif autorisent des statuts `PROVEN`/`PROVEN-LIVE`. La présente ADR **n'implique aucune implémentation ni migration exécutée** ; elle encadre la conception de la Feature 007.
