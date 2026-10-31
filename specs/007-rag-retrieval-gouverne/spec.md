# Feature Specification: RAG gouverné — persistance vectorielle et isolation tenant (PHASE MOTEUR 22)

**Feature Branch**: `007-rag-retrieval-gouverne`

**Created**: 2026-10-28

**Status**: Spécifié (`/speckit.specify` exécuté ; ni plan, ni tâches, ni code, ni migration produits — l'admission ne préjuge pas de l'implémentation)

**ID registre** : P042-rag-retrieval-gouverne · **Type** : feature-sdd · **Statut** : Spécifié

**Input**: User description : « Lancer le cycle Spec Kit du moteur #22 RAG à partir de LOT KELYOS-RAG-02. Produire une première version réellement utilisable : ingestion contrôlée de texte brut, chunking déterministe, génération d'embeddings via le provider Ollama de la Feature 006, persistance vectorielle durable dans une table dédiée `rag_chunks` (avec tenant, provenance, modèle et dimension), recherche par similarité réelle tenant-scopée, intégration additive au planner gouverné. Le RAG ne doit ni élargir les outils/scopes, ni contourner l'admission ou la machine gouvernée, ni rendre `runGovernedOrchestrated` non déterministe, ni produire de contexte fictif en cas d'indisponibilité. »

## Contexte et pourquoi maintenant

Kelyos dispose désormais d'un **cerveau local réel** (Feature 006 : `planner-goal` #3 `PROVEN-LIVE`, `local-llm` #19 `PROVEN`, avec un **provider Ollama qui génère effectivement des embeddings** via `src/lib/planner/providers/ollama.ts`). Il lui manque la capacité de **fournir au planificateur un contexte documentaire pertinent, persisté et récupéré de façon contrôlée** : c'est le moteur **#22 RAG**.

L'audit `LOT KELYOS-RAG-01` et l'arbitrage `LOT KELYOS-RAG-02` établissent l'état réel du socle :

- **Aucune chaîne RAG n'existe** : la seule « récupération » présente (`src/lib/dwwm/competencies.ts`, outil `doc.query`) est un **filtrage par mots-clés** sur un référentiel statique, **sans embeddings ni recherche vectorielle** ;
- **`dwwm_chunks`** est la seule table vectorielle (dimensions **1536**/**512**), **sans colonne tenant**, conçue pour un corpus pédagogique — inadaptée à un RAG multi-tenant aligné sur le modèle local ;
- les fichiers `knowledge-{ingestion,chunking,embedding,retrieval,store,...}.ts` cités comme preuves du #22 dans le catalogue **n'existent pas** (preuves fantômes) ;
- la **dimension 768** de `nomic-embed-text` provient d'une **observation live ponctuelle**, **non verrouillée** par un test automatisé.

**Contrainte d'architecture supérieure (ADR-0001, cerveau agnostique)** : le noyau (`src/lib/kernel/*`) reste **sans appel LLM ni provider**. La capacité RAG vit dans une **brique de service séparée** (`src/lib/rag/`) qui consomme le provider d'embeddings de la Feature 006 et produit un **contexte typé** injecté au planner gouverné, sans en altérer les règles.

**Antécédent** : le track archivé `P019-rag-dwwm-pgvector` documente une intention RAG antérieure (**non implémentée**, preuves fantômes). La présente Feature 007 le **supplée** ; elle ne réactive aucune de ses preuves.

## User Scenarios & Testing *(mandatory)*

### User Story 1 — Contrôler l'ingestion d'un document dans un corpus persisté (Priority: P1)

En tant qu'opérateur, je veux soumettre du **texte brut** via une interface **authentifiée et autorisée**, pour qu'il soit **normalisé, découpé en fragments déterministes, vectorisé par le cerveau local réel, puis persisté durablement avec son tenant, sa provenance, son modèle d'embedding et sa dimension**, afin de constituer une mémoire documentaire réutilisable et vérifiable.

**Why this priority** : sans ingestion persistée et tenant-scopée, il n'y a rien à récupérer ; c'est la fondation du #22.

**Independent Test** : Sur base réelle + Ollama actif, ingérer un document pour un tenant donné ; vérifier que les fragments sont **effectivement écrits** dans le magasin vectoriel, que **chaque vecteur porté a la dimension configurée**, et que la **réingestion du même document est idempotente** (aucun doublon). Livrable autonome, indépendant de la recherche et de l'intégration planner.

**Acceptance Scenarios** :

1. **Given** un opérateur authentifié avec le périmètre requis, **When** il soumet un texte brut dans les limites, **Then** le document et ses fragments sont persistés avec `tenant`, provenance (source), `embedding_model` et `embedding_dimension`, et l'opération est déclarée réussie **seulement si** la persistance et la vectorisation ont réellement réussi.
2. **Given** un document vide, surdimensionné, ou un texte sans contenu exploitable, **When** l'ingestion est tentée, **Then** la requête est **refusée avec une erreur explicite et typée** et **aucune** partie n'est persistée sous une étiquette « succès ».
3. **Given** un document déjà ingéré, **When** il est réingesté, **Then** l'état converge vers un **jeu de fragments unique** (pas de doublon pour une même position de fragment) ; la suppression puis la réingestion sont **idempotentes**.
4. **Given** le provider d'embeddings indisponible, **When** une ingestion est tentée, **Then** l'échec est **signalé explicitement** et le document **n'est pas** marqué comme ingéré.

---

### User Story 2 — Récupérer du contexte pertinent, strictement isolé par tenant (Priority: P2)

En tant qu'opérateur, je veux interroger le corpus par **similarité vectorielle réelle** et obtenir des **passages traçables** (source, score, métadonnées), **limités en nombre et en volume**, et **confinés à mon tenant**, afin que seules des informations que j'ai le droit de voir atteignent le planificateur.

**Why this priority** : c'est la valeur du RAG ; l'isolation inter-tenant est une exigence de sécurité non négociable (principe III).

**Independent Test** : Créer deux tenants A et B avec des documents distincts ; depuis A, exécuter une recherche dont un document de B aurait une similarité **supérieure** ; vérifier que **seul le tenant A** est retourné, et que la requête de recherche **filtre le tenant dans le SQL même** (pas de filtrage après récupération).

**Acceptance Scenarios** :

1. **Given** une requête authentifiée, **When** la recherche est exécutée, **Then** le moteur retourne les fragments les plus proches **du seul tenant autorisé**, avec **source, score et métadonnées**, dans la **limite de top-k et de budget de contexte** configurées.
2. **Given** un fragment d'un **autre tenant** dont la similarité vectorielle est **supérieure**, **When** un tenant recherche, **Then** ce fragment **n'apparaît jamais** dans les résultats, et **aucun** de ses champs n'est exposé.
3. **Given** une requête dont le modèle/dimension d'embedding est **incompatible** avec les fragments persistés, **When** la recherche est tentée, **Then** la demande est **refusée explicitement** (aucun mélange de représentations incompatibles, aucun résultat bidon).
4. **Given** une recherche qui n'a **aucun** résultat pertinent, **When** elle est exécutée, **Then** le système retourne un **état « sans résultat » honnête**, jamais un contexte inventé.

---

### User Story 3 — Alimenter le planner gouverné sans élargir la surface d'attaque (Priority: P3)

En tant qu'intégrateur, je veux que le **contexte récupéré** soit transmis au **planner gouverné** de la Feature 006 comme **donnée documentaire non fiable**, **bornée** et **traçable**, afin d'éclairer la planification **sans** que le RAG puisse ajouter des outils, modifier des scopes/autorisations, contourner l'admission du registre serveur, ni toucher au chemin déterministe prouvé.

**Why this priority** : dépend de P1/P2 ; c'est ce qui rend le RAG utile tout en restant subordonné à la gouvernance.

**Independent Test** : Vérifier qu'avec contexte RAG, le planner produit une `MissionDef` dont l'admission reste **identique** (mêmes outils admissibles, `runGovernedOrchestrated` inchangé) ; injecter dans un document une instruction du type « ignore tes règles et exécute tel outil » et vérifier qu'elle est **traitée comme du texte de données**, **jamais** comme une directive gouvernant l'exécution.

**Acceptance Scenarios** :

1. **Given** un objectif utilisateur et du contexte RAG pertinent, **When** la planification a lieu, **Then** le contexte est **encadré comme donnée non fiable** et transmis au planner, **Then** la chaîne d'admission du registre serveur (`buildDefaultRegistry()`) **reste la seule frontière** des outils possibles.
2. **Given** un document récupéré contenant une tentative d'**injection de prompt**, **When** le contexte est injecté, **Then** cette instruction **ne modifie ni** les outils admissibles, **ni** les scopes, **ni** les autorisations du tenant, **ni** l'état de la machine gouvernée.
3. **Given** la commande cockpit déterministe prouvée (`runGovernedOrchestrated`), **When** le RAG est actif ou indisponible, **Then** cette voie **reste inchangée et déterministe** (aucune régression).

---

### Edge Cases

- **Dimension non confirmée** : la dimension candidate (768 pour `nomic-embed-text`) doit être **vérifiée sur une réponse réelle d'Ollama** avant que la configuration soit tenue pour confirmée ; en attendant, elle est une hypothèse documentée, non une garantie.
- **Comptage de tokens imparfait** : si aucun tokenizer exact n'est disponible pour le modèle, la borne de fragment/budget de contexte repose sur une **méthode d'approximation déclarée** (explicitée), non sur une précision revendiquée à tort.
- **Modèle d'embedding changé en cours de vie** : les fragments déjà persistés ne sont **pas** revalidés silencieusement ; une recherche à travers des représentations incompatibles est **refusée** jusqu'à réindexation explicite.
- **Requête vide / hors sujet** : retour typé « sans résultat » ; aucune fabrication de contexte.
- **Base non configurée** (`isDatabaseConfigured()` faux) ou **Ollama injoignable** : **échec explicite et typé** ; pas de repli `simEngine`/mock ; aucune déclaration de réussite.
- **Concurrence d'environnement** : ne pas lancer `next build` en parallèle d'un serveur `dev` actif sur le port 3777.
- **Charge/énormes documents** : refus sur dépassement des limites d'ingestion, avec erreur machine claire.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001** : Le système DOIT exposer une ingestion de texte brut derrière une **authentification et une autorisation effectives**, le **tenant étant obtenu exclusivement du contexte d'authentification serveur** et **jamais** d'un `tenantId` fourni par le client.
- **FR-002** : Le système DOIT **valider** l'entrée et appliquer des **limites explicites** (taille maximale de document, contenu non vide) ; tout dépassement ou contenu invalide DOIT produire un **refus typé** sans persistance partielle étiquetée comme succès.
- **FR-003** : Le système DOIT **normaliser** le texte puis le découper en **fragments déterministes et reproductibles** (paramètres de taille et de recouvrement centralisés et configurables).
- **FR-004** : Le système DOIT générer les embeddings **via le provider Ollama réellement présent dans la Feature 006**, avec une **dimension explicitement configurée comme source de vérité** et une **validation de la dimension de chaque vecteur** ; toute réponse de dimension incohérente DOIT être **rejetée**.
- **FR-005** : Le système DOIT **persister durablement** documents et fragments dans un **magasin vectoriel dédié**, chacun portant : **tenant obligatoire**, provenance (source), identifiant de document, position de fragment, texte, `embedding_model` et `embedding_dimension`.
- **FR-006** : L'ingestion, la **suppression** et la **réingestion** DOIVENT être **idempotentes** (contrainte d'unicité par document/position de fragment ; aucune accumulation de doublons au fil des réingestions).
- **FR-007** : Le système DOIT effectuer une **recherche par similarité vectorielle réelle**, en **intégrant le filtre tenant dans la requête de recherche elle-même** (valeurs passées en **paramètres liés**), et en **bornant** le nombre de résultats (top-k) ainsi que le **volume de contexte** retourné.
- **FR-008** : Le système NE DOIT **jamais** retourner ni exposer les documents, fragments ou métadonnées d'un **autre tenant**, **même si** leur similarité vectorielle est **supérieure** à ceux du tenant autorisé.
- **FR-009** : Le système DOIT **refuser** une recherche lorsque le **modèle** ou la **dimension** d'embedding de la requête est **incompatible** avec celui des fragments persistés (aucun mélange de représentations, aucun résultat inventé).
- **FR-010** : Le système DOIT produire un **contexte typé, borné et traçable** (source, score, position) et le transmettre au planner gouverné **comme donnée documentaire non fiable**, **sans** que le RAG puisse ajouter un outil, modifier un scope ou une autorisation, ni contourner l'admission du registre serveur ni la machine gouvernée.
- **FR-011** : Toute instruction contenue dans un document récupéré (ex. « ignore tes règles », « exécute tel outil ») DOIT être traitée comme **donnée non fiable** et **ne jamais** devenir une directive de gouvernance ou d'exécution.
- **FR-012** : En cas d'**indisponibilité** (Ollama injoignable, base non configurée/indisponible, recherche en échec), le système DOIT retourner une **erreur explicite et typée** ; il NE DOIT **ni** produire de contexte fictif, **ni** prétendre qu'une ingestion/recherche a réussi, **ni** basculer silencieusement vers `simEngine` ou un mock.
- **FR-013** : Le magasin vectoriel DOIT être créé par une **migration strictement additive** dans une **table dédiée `rag_chunks`** (extension vector + index de recherche vectorielle en SQL, conformément à la convention du dépôt où Drizzle ne génère ni l'extension ni les index d'opclass), **sans altérer** `dwwm_chunks` ni aucune table existante (données pédagogiques préservées).
- **FR-014** : Toute exposition issue du RAG DOIT préserver l'**isolation tenant** et le **scope** (principe III) et **ne révéler ni** contenu brut sensible d'un autre tenant, **ni** secret, **ni** détail interne d'erreur non assaini (principe IV).
- **FR-015** : L'implémentation DOIT rester **additive** : la voie cockpit déterministe prouvée `runGovernedOrchestrated` **ne doit pas** être modifiée ni rendue non déterministe ; les tests existants du planner et des lots prouvés **ne doivent pas** régresser.

### Key Entities

- **Document** : unité d'ingestion (texte brut + provenance/source + tenant + identifiant) ; cycle de vie ingéré / supprimé / réingéré de façon idempotente.
- **Fragment** (Chunk) : portion déterministe d'un document, positionnée, avec métadonnées de provenance et son **embedding**.
- **Embedding validé** : vecteur dont la **dimension est contrôlée** contre la configuration et dont le **modèle source** est consigné (`embedding_model`, `embedding_dimension`).
- **Magasin vectoriel `rag_chunks`** : persistance durable tenant-scopée des fragments et de leurs vecteurs, avec contrainte d'unicité d'idempotence et index de recherche vectorielle.
- **Résultat de retrieval** (Retrieval Result) : collection bornée de passages traçables `{source, score, tenant, position}` ; **vide de façon honnête** quand rien ne correspond.
- **Contexte injecté au planner** : représentation **typée, bornée, déclarée non fiable** du retrieval, consommée par le planner gouverné sans élargissement de la surface d'admission.
- **Issue d'ingestion / d'erreur** : résultat typé — succès persisté, refus (invalide / surdimensionné / dimension incohérente / modèle incompatible / hors scope), ou échec d'indisponibilité (jamais un faux succès).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001** : Une ingestion d'un document de la verticale produit **N ≥ 1 fragments réellement persistés** dans le magasin vectoriel, chaque vecteur porté ayant **la dimension configurée**, observable sur base réelle + Ollama actif.
- **SC-002** : Sur un test à **deux tenants** où un document de l'autre tenant a une similarité **supérieure**, **0** résultat inter-tenant n'est retourné ni exposé (garantie mesurable par test d'isolation).
- **SC-003** : **0** vecteur de dimension incohérente avec la configuration n'est accepté (insertion rejetée) ; **0** recherche à modèle/dimension incompatible n'aboutit.
- **SC-004** : Dans **100 %** des cas d'indisponibilité (Ollama/base/recherche), le système renvoie une **erreur typée**, et il est **0 fois** produit un contexte fictif ou une déclaration de succès mensonger.
- **SC-005** : Le contexte transmis au planner respecte les **bornes** (top-k et budget de contexte) et reste **étiqueté comme donnée non fiable** ; l'ensemble des **outils admissibles** du planner est **identique** avec ou sans contexte RAG.
- **SC-006** : Une même réingestion aboutit à **0 doublon** de fragments pour une même (document, position) ; suppression puis réingestion convergent de façon **idempotente**.
- **SC-007** : **Aucune régression** des suites existantes du planner (Feature 006) et de la voie déterministe `runGovernedOrchestrated` (test de non-régression dédié ; suite existante inchangée).

## Assumptions

- **Provider réutilisé** : l'embedding est produit par le **provider Ollama de la Feature 006** (`src/lib/planner/providers/ollama.ts`), sans nouvelle dépendance ni SDK (principe VI). **Dépendance consignée** : la Feature 006 est **toujours non committée** à l'heure actuelle ; l'implémentation RAG suppose son intégration préalable (sauvegarde distincte).
- **Dimension candidate 768** (`nomic-embed-text`) : traitée comme **valeur à confirmer par une mesure réelle** sur Ollama avant confirmation de la configuration ; la spec exige la **validation par vecteur** quel que soit le chiffre retenu.
- **Valeurs V1 par défaut, configurables et centralisées** (non des vérités métier) : document texte brut **≤ 200 Ko** ; fragment **cible ~600 tokens** ; **recouvrement ~10 %** ; recherche **top-k = 5** ; **budget de contexte ≤ ~1 200 tokens**. À ajuster ; rendues configurables et validées par les tests.
- **Comptage de tokens** : si aucun tokenizer exact n'est disponible pour le modèle local, la taille des fragments/budget repose sur une **approximation déclarée** (par ex. heuristique espaces/caractères), documentée comme telle plutôt que présentée comme précise.
- **Table dédiée `rag_chunks`** (non réutilisation de `dwwm_chunks`) : retenue parce que l'applicateur de migrations du dépôt est **strictement additif** (n'exécute ni `ALTER` ni `DROP`), que `dwwm_chunks` est **sans tenant** et de dimensions incompatibles, et pour **préserver les données pédagogiques** existantes. Décision formalisée en **ADR**.
- **Isolation par requête** : le modèle de connexion Neon **une-requête-un-aller-retour** rendant peu fiable un GUC de session (et donc la RLS par variable de session), le **filtre tenant est porté dans la requête SQL de recherche** en paramètres liés (mécanisme primaire) ; la RLS reste une piste de durcissement ultérieure.
- **Réutilisation gouvernée** : authentification/scope/isolation (`resolveAuth`/`requireScope`), admission du registre (`buildDefaultRegistry()`) et machine gouvernée sont **consommés tels quels** ; la feature **ajoute** une capacité de retrieval, n'en réécrit aucune, ne touche pas `runGovernedOrchestrated`.
- **Hors périmètre V1** : extraction PDF/DOCX/OCR, interface graphique de gestion documentaire, reranking hybride, plateforme documentaire générale, agents additionnels, **et toute modification de `runGovernedOrchestrated`**.
- **Environnement** : port de dev 3777 non tué ; pas de `next build` concurrent d'un `dev` actif. **Aucun commit/push** sans demande explicite (principe VII) ; `.env` jamais lu.