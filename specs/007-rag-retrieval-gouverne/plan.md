# Plan : Feature 007 — RAG gouverné, persistance vectorielle tenant-scopée (PHASE MOTEUR 22)

> Conventions : `plan.md` compact (même style que Feature 006 ; le dépôt ne produit pas le jeu complet Phase-0/1 `research.md`/`data-model.md`/`contracts/`/`quickstart.md`). Décisions d'architecture formalisées en **ADR-0004**. Aucun template Spec Kit disponible (`.specify/templates/` absent) → artefact rédigé directement selon la convention réelle du dépôt.

## Approche

Le socle d'exécution gouvernée et le **cerveau local** existent déjà et sont prouvés : provider Ollama réel avec génération **et embeddings** (`src/lib/planner/providers/ollama.ts`, Feature 006, n°19), admission fail-closed par registre (`buildDefaultRegistry()`), machine gouvernée orchestrée (`runGovernedOrchestrated`, LOT 19/20), persistance Neon/Drizzle, auth/tenant/scope (`resolveAuth`/`requireScope`).

Le **manquant** du #22 est la **chaîne RAG elle-même** : à ce jour aucune ingestion vectorielle ni recherche par similarité n'existe (`doc.query` = filtrage mots-clés statique ; `dwwm_chunks` = 1536/512, **sans tenant**, corpus pédagogique ; `knowledge-*.ts` = preuves fantômes). On introduit une **brique de service `src/lib/rag/`** (hors noyau, ADR-0001) qui **ajoute** : ingestion texte brut → normalisation/chunking déterministe → embeddings **validés par dimension** via le provider 006 → persistance **durable** dans une **table dédiée `rag_chunks`** tenant-scopée → recherche par similarité **avec filtre tenant dans le SQL** → contexte **typé, borné, non fiable** injecté au planner **sans élargir l'admission**.

On procède **additivement** : `dwwm_chunks` et toutes les tables existantes **intactes** ; `runGovernedOrchestrated` **inchangé** ; l'admission du registre reste **la seule frontière** des outils. La migration est **strictement additive** (l'applicateur `scripts/apply-migrations.mjs` n'exécute ni `ALTER` ni `DROP`).

## Architecture de la brique (`src/lib/rag/`)

| Fichier | Rôle | Contrat |
|---|---|---|
| `config.ts` | Source de vérité : **dimension d'embedding appariée au modèle** (`EMBED_DIM`, candidat **768** pour `nomic-embed-text`, **à confirmer par mesure réelle** — gate d'implémentation), modèle embeddings (défaut = celui de 006), et **limites V1** : doc ≤ 200 Ko, fragment cible ~600 tokens, recouvrement ~10 %, top-k 5, budget contexte ≤ ~1 200 tokens. Surcharge `process.env` **typée/bornée**. | Aucune lecture/affichage de `.env` ; limites centralisées, configurables. |
| `chunking.ts` | **Normalisation** (blanc/unicode) puis **découpage déterministe et reproductible** (taille + recouvrement depuis `config`). Comptage = **approximation déclarée** (heuristique), documentée comme telle. | Même entrée → mêmes fragments (testable). |
| `store.ts` | Accès données `rag_chunks` via Drizzle + **SQL brut pour les opérations vectorielles** (`<=>`, insert `vector`). **Toute** requête porte `WHERE tenant_id = $bound` (filtre **dans** la requête, paramètres liés). Upsert idempotent sur `(tenant_id, document_id, chunk_index)`. | `server-only` ; tenant **jamais** fourni par le client ; ne devine aucun champ absent. |
| `ingest.ts` | Orchestration ingestion : validation (non vide, ≤ limite) → chunking → `provider.embed()` avec **validation `v.length === EMBED_DIM` par vecteur** (rejet typé sinon) → écriture durable (`embedding_model`, `embedding_dimension`, provenance, position). Échec = **aucune** étiquette « succès ». | Consomme provider 006 ; **pas de repli mock** ; idempotence (FR-006). |
| `retrieve.ts` | Recherche similarité réelle : embedding requête (**validation dimension + compatibilité `embedding_model`/`dimension`** avec les fragments → refus typé si incompatible, FR-009) → `ORDER BY embedding <=> $q LIMIT k` **tenant-filtré dans le SQL** → bornage volume → retour `{source, score, position, tenant}` ; **état « sans résultat » honnête**. | Fail-closed indisponibilité (base/Ollama) = erreur typée (FR-012) ; **jamais** de cross-tenant même si score supérieur (FR-008). |
| `context.ts` | Construit le **contexte injecté** au planner : passages bornés (top-k + budget), **encadrés/marqués donnée non fiable**, traçables. | Ne peut ajouter outil/scope/autorisation ; n'appelle pas l'exécution. |

## Intégration (additive)

1. **Routes** (gated `runGuarded` → `resolveAuth` → scope, Node runtime, `force-dynamic`, tenant du contexte serveur uniquement) :
   - `POST /api/rag/documents` — ingestion (scope écriture) : corps `{ source, text }` → `ingest(...)` → issue typée (succès persisté / refus typé / indispo).
   - `POST /api/rag/search` — retrieval (scope lecture) : corps `{ query }` → `retrieve(...)` → passages bornés du seul tenant.
2. **Planner (subordonné)** : `planMission(goal, registry)` peut **enrichir** son prompt avec `retrieve(goal)` rendu via `context.ts` **comme donnée non fiable**. **Aucun élargissement** : l'ensemble d'outils admissibles reste celui de `buildDefaultRegistry()` (SC-005). Si RAG indisponible → planification **sans contexte** (pas de repli fictif), voie gouvernée inchangée.
3. **Noyau intact** : `runGovernedOrchestrated` et la voie déterministe LOT 19/20 **non touchés** ; le RAG s'insère **en amont** de la planification, jamais dans la machine à états.

## Schéma & migration

- Nouvelle migration **additive** `drizzle/0013_rag_chunks.sql` (numéro = suite des fichiers existants ; à recalé si un autre lot a ajouté 0013 depuis) : `CREATE EXTENSION IF NOT EXISTS vector` (**SQL brut** — Drizzle ne le génère pas) ; `CREATE TABLE rag_chunks (id, tenant_id NOT NULL, document_id, source, chunk_index, text, embedding vector(<DIM>), embedding_model, embedding_dimension, created_at/updated_at)` ; `UNIQUE (tenant_id, document_id, chunk_index)` ; **index HNSW** `USING hnsw (embedding vector_cosine_ops)` (**SQL brut**, opclass non générée par Drizzle) ; index `tenant_id`. `--> statement-breakpoint` entre instructions ; **une statement par aller-retour** (contrainte Neon).
- **Enregistrer** la migration dans `scripts/apply-migrations.mjs` (liste `MIGRATIONS`) — l'applicateur l'exécute séquentiellement et consigne le hash dans `__drizzle_migrations`.
- **`dwwm_chunks` et données pédagogiques : aucune modification.**

## Décisions (rappel ADR-0004)

- **Table dédiée `rag_chunks`** (pas de retrofit `dwwm_chunks`, destructive + refusée par l'applicateur additif + sans tenant + dims incompatibles).
- **Dimension configurée + validée par vecteur** (`v.length === EMBED_DIM`), `vector(<DIM>)` = défense en profondeur, `embedding_model`/`dimension` stockés → **détection de changement de modèle**, pas de mélange de représentations.
- **Filtre tenant dans la requête** (paramètres liés), **pas de RLS par GUC de session** (modèle `neon-http` une-requête-un-aller-retour).
- **Indisponibilité = échec explicite et typé**, jamais `simEngine`/mock ni faux succès.
- **Intégration planner subordonnée & additive** : contexte = donnée non fiable bornée, admission du registre seule frontière.

## Gates & risques

- **Gate d'implémentation — dimension** : la valeur **768** est **candidate** ; elle DOIT être **confirmée par une mesure réelle** sur une réponse `/api/embed` d'Ollama **avant** que la config soit tenue pour confirmée et que la migration fixe `vector(<DIM>)`. Tant que non confirmée → statut `BLOCKED` sur ce point, pas d'insertion en aveugle.
- **Prérequis Feature 006** : le provider consommé vit dans l'**arbre de travail non committé** (choix utilisateur « sans commit »). Le RAG s'appuie sur lui dans l'arbre ; risque = absence de sauvegarde durable de 006 → **ne pas committer** reste le choix, mais le signaler à chaque porteur.
- **Régression voie prouvée** → additif strict ; suites planner (Feature 006) + `runGovernedOrchestrated` doivent rester vertes (test de non-régression dédié, SC-007).
- **Fuite inter-tenant / secrets** → filtre tenant en requête + paramètres liés + assainissement IV (pas de contenu brut d'autrui, pas de secret, messages ≤ 300 car., chemins masqués).
- **Injection de prompt** → document = **donnée** ; les instructions dedans ne gouvernent jamais l'exécution (FR-011, test dédié).
- **Déclaration honnête** : #22 `PROVEN`/`PROVEN-LIVE` **uniquement** sur tests d'intégration **base réelle + Ollama actif** (ingestion persistée observée, recherche vectorielle réelle, isolation 2-tenant). Les **mocks ne prouvent** ni persistance, ni retrieval, ni isolation.

## Portes de sortie (principe V)

`node node_modules/typescript/bin/tsc --noEmit` · `node node_modules/vitest/vitest.mjs run` · `node node_modules/@playwright/test/cli.js test` · `node scripts/race-atomicity.mjs` · `node node_modules/next/dist/bin/next build` (hors `dev :3777` actif). Unitaires ingestion/retrieval/chunking **sans réseau** (provider + store injectés/fake) ; **intégration réelle** (Neon + Ollama) pour les déclarations `PROVEN`/`PROVEN-LIVE` ; application de la migration `0013` vérifiée sur base de dev/test.

## Hors périmètre V1

Extraction PDF/DOCX/OCR, UI de gestion documentaire, reranking hybride, RLS, plateforme documentaire générale, agents additionnels, **toute modification de `runGovernedOrchestrated`**, tout commit/push (principe VII).
