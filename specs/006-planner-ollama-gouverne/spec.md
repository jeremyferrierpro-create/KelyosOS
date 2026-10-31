# Feature Specification: Planificateur gouverné — cerveau local (PHASE MOTEUR 03 + 19)

**Feature Branch**: `006-planner-ollama-gouverne`

**Created**: 2026-10-28

**Status**: Delivered (implémentée + Portées V vertes ; #3 PROVEN-LIVE, #19 PROVEN — e2e réel 2026-10-28)

**ID registre** : P041-phase-moteur-03-19-planificateur · **Type** : feature-sdd · **Statut** : PORTÉE / PROVEN-LIVE

**Input**: User description: « Reprendre l'implémentation des moteurs à 100 %. Phase moteur retenue (choix utilisateur 2026-10-28) : 03+19 — Cerveau. Le planificateur (`planner-goal` #3) et l'inférence locale (`local-llm` #19) étaient `BLOCKED` faute de décision D6 ; D6 est ratifiée (Ollama local `qwen3:1.7b` + `nomic-embed-text`, vérifié en service le 28/10/2026). Il faut transformer un objectif utilisateur en une `MissionDef` gouvernée valide, produite par un LLM réel, puis l'exécuter par l'orchestration déjà PROVEN-LIVE. Première verticale : production de site web. »

## Contexte et pourquoi maintenant

Le produit possède un système nerveux d'exécution gouvernée **réel et prouvé** (LOT 7–20 : orchestration DAG multi-étapes, journal d'étapes, verdicts LOT 17, persistance Neon, `tool-registry` fail-closed) mais **pas de cerveau** : `planner-goal` (#3) joue un plan de démonstration codé en dur (`system.info` → `system.info`), et `local-llm` (#19) est `BLOCKED`/`SCAFFOLDED` — sa preuve `governor/providers/ollama.ts` n'existe pas dans le dépôt. La décision D6 étant ratifiée et le service Ollama vérifié fonctionnel, ces deux moteurs deviennent déblocables **sans dépendance externe payante** : ils ne demandent qu'une brique de service qui parle à Ollama en local.

**Contrainte d'architecture supérieure (ADR-0001, cerveau agnostique)** : le noyau (`src/lib/kernel/*`) reste **sans appel LLM**. La cognition vit dans une **brique de service séparée** (`src/lib/planner/`) qui produit une `MissionDef` consommée par le chemin gouverné existant, inchangé.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Un objectif devient un plan gouverné exécuté (Priority: P1)

En tant qu'opérateur de l'agence, je veux taper un objectif de production de site (ex. « prépare une page de vente pour le client Delta ») et obtenir un **plan multi-étapes réel** — chaque étape pointant vers un outil **effectivement enregistré** — qui est **exécuté par le noyau gouverné** et **journalisé**, afin que ce que je vois soit une exécution authentique pilotée par une décision, pas un script de démonstration.

**Why this priority**: C'est le déblocage du cœur cognitif (#3) et la raison pour laquelle le reste du produit devient utilisable ; sans slice P1, le produit garde un « plan codé en dur ».

**Independent Test**: Sur serveur réel + Ollama local actif, soumettre un objectif de la verticale ; vérifier qu'une `MissionDef` est produite, que **chaque** `tool` de la plan est présent dans le registre serveur (`buildDefaultRegistry()`), que la mission s'exécute et que son journal d'étapes est rendu. Livrable autonome : un plan réel exécuté, même si les stories P2/P3 n'existent pas encore.

**Acceptance Scenarios**:

1. **Given** Ollama local actif avec le modèle de génération ratifié, **When** l'opérateur soumet un objectif de production de site, **Then** le planificateur renvoie une `MissionDef` dont les étapes enchaînées (`dependsOn`) utilisent **uniquement** des outils du registre serveur, **Then** la mission est dispatchée par l'orchestration gouvernée existante et son journal d'étapes est rendu honnêtement.
2. **Given** un objectif, **When** le LLM propose une étape référençant un outil **inexistant** (ex. `web_search`, `image_gen`), **Then** le pont catalogue **rejette** cette étape (fail-closed) et n'expédie **aucune** mission contenant un outil inconnu.
3. **Given** un objectif, **When** le LLM renvoie une sortie qui ne se conforme **pas** au contrat `MissionDef` (JSON invalide/ hors schéma), **Then** la planif est refusée sans dispatch et l'origine du refus est rendue comme échec réel (jamais masquée par un succès simulé).

---

### User Story 2 - Repli gouverné déterministe quand le cerveau local est indisponible (Priority: P2)

En tant qu'opérateur, je veux que si le service local est indisponible (Ollama éteint/injoignable), le système **continue de fonctionner** via un **plan déterministe gouverné** explicitement **étiqueté comme repli**, afin qu'aucune voie pilotée ne mento-claim une décision LLM qu'elle n'a pas prise.

**Why this priority**: Le principe d'honnêteté (VII) et ADR-0001 exigent qu'un repli licite existe et soit signalé ; c'est la garantie que le produit ne se bloque pas quand le modèle est absent.

**Independent Test**: Couper/rendre injoignable Ollama, soumettre un objectif, vérifier que le plan produit est le repli déterministe, **étiqueté** comme tel dans l'UI, exécuté par le même chemin gouverné, et jamais présenté comme « décidé par le cerveau local ».

**Acceptance Scenarios**:

1. **Given** Ollama injoignable, **When** un objectif est soumis, **Then** le planificateur retombe sur un plan déterministe **composé d'outils réellement enregistrés**, **Then** ce plan est rendu avec une origine explicite « repli déterministe (cerveau local indisponible) ».
2. **Given** Ollama injoignable, **When** l'opérateur consulte l'exécution, **Then** l'interface ne revendique **jamais** que le plan provient d'une inférence LLM.

---

### User Story 3 - Fournisseur local réel pour `local-llm` (#19) avec embeddings (Priority: P3)

En tant qu'intégrateur, je veux que la brique de service expose un **fournisseur Ollama vérifiable** — génération **et** embeddings (`nomic-embed-text`) — afin que `local-llm` (#19) passe de `BLOCKED`/preuve-fantôme à capacité réellement démontrée dans le dépôt, et que le RAG (#22) dispose d'un chemin d'embedding actif (la consommation RAG effective restant une phase ultérieure).

**Why this priority**: Dépend de P1 mais valide la seconde moitié de la phase (#19) et pose le socle embeddings ; livrable séparément.

**Independent Test**: Exécuter le fournisseur contre Ollama réel : vérifier une génération JSON exploitable et un vecteur d'embedding de dimension attendue (768 pour `nomic-embed-text`), avec l'adresse/le modèle configurables en local.

**Acceptance Scenarios**:

1. **Given** Ollama actif, **When** le fournisseur est appelé en génération, **Then** il renvoie une sortie structurée exploitable par le planificateur.
2. **Given** Ollama actif, **When** le fournisseur est appelé en embedding, **Then** il renvoie un vecteur de la dimension du modèle d'embedding ratifié.

---

### Edge Cases

- Objectif trop vague / hors verticale → le planificateur doit produire un plan minimal **valide** ou un refus explicite, jamais un plan vide expédié.
- Le LLM propose plus d'étapes que le plafond autorisé → le plan est borné (plafond d'étapes et de budget de temps/tokens explicite), pas tronqué silencieusement en succès.
- Une étape du plan touche un outil à **effet d'écriture** (`file.write`, `code.execute`) → la classification de risque/admission existante (`decision-engine` #2, PROVEN) s'applique ; la **file d'approbation humaine bloquante** (#9 complet) est **explicitement hors périmètre** de cette feature (consignée comme dépendance amont de la Phase 4).
- Ollama répond lentement (froid) → timeout de planification borné ; dépassement → repli déterministe étiqueté (US2), pas d'attente infinie.
- Concurrence avec le serveur de développement (port 3777) → ne pas lancer `next build` en parallèle d'un `dev` actif.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Le système DOIT accepter un objectif en langage naturel (verticalisée production de site) et le traduire en une `MissionDef` candidate conforme au contrat d'orchestration gouverné existant (identifiants d'étapes, `dependsOn`, outil, arguments).
- **FR-002**: Chaque outil référencé par une étape du plan DOIT exister dans le registre serveur (`buildDefaultRegistry()`) **avant** dispatch ; un plan contenant un outil inconnu DOIT être rejeté (fail-closed), sans expédition.
- **FR-003**: La production de plan DOIT valider la sortie du LLM contre le contrat `MissionDef` ; une sortie non conforme DOIT entraîner un refus rendu comme échec réel, jamais comme succès simulé.
- **FR-004**: L'appel au modèle (génération) DOIT vivre dans une **brique de service distincte** du noyau (`src/lib/planner/`), préservant le noyau **brain-agnostic** (ADR-0001) ; le noyau ne doit contenir **aucune** dépendance à un fournisseur LLM.
- **FR-005**: Quand le cerveau local est indisponible ou hors délai, le système DOIT fournir un **plan déterministe gouverné** de repli, composé d'outils réellement enregistrés, **étiqueté** avec son origine ; le simulateur existant ne doit plus être atteignable depuis une voie pilotée en lieu et place d'un plan gouverné.
- **FR-006**: La brique DOIT exposer un fournisseur local **vérifiable** couvrant la génération **et** les embeddings, avec hôte/modèles configurables (valeurs par défaut = ceux ratifiés par D6), consommable par #3 et #19.
- **FR-007**: Le plan et son exécution DOivent être **journalisés** par le chemin d'orchestration/étapes déjà PROVEN-LIVE (aucune nouvelle machine à états, aucune relance automatique — principes I/II).
- **FR-008**: Le planificateur DOIT respecter des bornes explicites : plafond d'étapes par plan, timeout de planification, et budget de génération ; tout dépassement se traduit par un repli ou un refus rendus honnêtement.
- **FR-009**: Aucune action à effet d'écriture proposée par le plan ne doit contourner l'admission/classification de risque en vigueur ; la feature ne crée **pas** de file d'approbation humaine (hors périmètre, renvoyée à la phase dédiée #9/Phase 4).
- **FR-010**: L'exécution d'une mission planifiée DOIT rester **isolée par tenant** et soumise au scope adéquat (principe III), sans exposition de données brutes d'étapes ni secrets dans les réponses (principe IV).

### Key Entities

- **Objectif** (Objective) : énoncé utilisateur + contexte de verticale (client, type de livrable site), entrées du planificateur.
- **Plan candidat** (Candidate Plan) : représentation d'une `MissionDef` — ensemble d'étapes (id, outil, arguments, dépendances), plus l'**origine** de la décision (`llm-local` | `deterministic-fallback`) et une justification bornée.
- **Instantané du catalogue d'outils** (Tool Catalogue Snapshot) : liste filtrée des outils **réellement enregistrés** et autorisés pour le tenant/scope, servant de contrainte d'admission au plan.
- **Issue de planification** (Planning Outcome) : résultat typé — plan valide accepté, refus (avec code machine : outil inconnu / hors schéma / plafond), ou repli étiqueté.
- **Fournisseur local** (Local Provider) : adaptation d'un service d'inférence sur bouclage local offrant génération + embeddings derrière une interface unique (capacité #19).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Un objectif de la verticale produit un plan **d'au moins 2 étapes enchaînées**, exécuté et journalisé par le chemin gouverné, observable de bout en bout en une seule démonstration (sert à prouver le passage de `BLOCKED`/démo à `PROVEN`).
- **SC-002**: **0** mission expédiée par la voie pilotée ne référence un outil absent du registre serveur (garantie fail-closed mesurable par test).
- **SC-003**: Avec le cerveau local indisponible, le système sert **100 %** des objectifs via un repli gouverné **étiqueté**, et **0** cas où un repli est présenté comme une décision LLM.
- **SC-004**: Une décision de plan locale (cerveau chaud) est rendue dans une borne de temps explicite ; tout dépassement donne lieu à un repli ou refus honnête, sans blocage.
- **SC-005**: Les deux portes de la phase sont levées : `local-llm` (#19) présente une preuve **exécutée** dans le dépôt (fournisseur réel, plus de référence fantôme), et `planner-goal` (#3) n'est plus satisfait par un plan codé en dur.

## Assumptions

- **D6 ratifiée** : inférence **locale** via Ollama (`qwen3:1.7b` génération, `nomic-embed-text` embeddings), service sur bouclage local, vérifié fonctionnel le 28/10/2026. Repli BYO-clé cloud hors périmètre de cette phase.
- **Réutilisation sans refonte** : l'orchestration gouvernée (#1), la boucle d'observation (#4), la reprise persistée (#7) et le registre d'outils (#21) sont **déjà PROVEN-LIVE** et consommés **tels quels** ; la feature ajoute une capacité de **production de plan**, n'en réécrit aucune.
- **Pas de nouvelle dépendance npm** : appel d'Ollama par HTTP via `fetch` natif (Node 18+/Next 16) ; aucune SDK ajoutée (principe VI).
- **Pas de migration DDL** : le schéma existant (journal d'étapes, `executor_id`, `conversation_id`) suffit ; toute évolution de schéma relèverait d'une feature séparée.
- **Brique `src/lib/planner/`** : le fournisseur Ollama y réside (résout la référence fantôme #19 `.../ollama.ts`) ; le noyau reste inchangé sur le plan de la cognition.
- **Verticale = production de site web** en premier lieu ; les verticales CRM/ERP/Production (D2, re-homing) et la voix FR (Phase 5) sont hors périmètre.
- **Périmètre d'écriture** : le plan peut proposer des outils réels à effet (`file.write`, `code.execute`) pour produire des artefacts de site, **sous réserve** de l'admission/risque en vigueur ; la **gouvernance d'approbation humaine bloquante** reste une phase ultérieure (#9/Phase 4) — cette feature ne prétend pas la livrer.
- **Environnement** : le serveur de développement reste sur le port 3777 (ne pas tuer) ; `npx`/`next build` non lancé en parallèle d'un `dev` actif.
- **Aucun commit/push** sans demande explicite (principe VII).
