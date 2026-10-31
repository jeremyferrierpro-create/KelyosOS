# Specification Quality Checklist: RAG gouverné — persistance vectorielle et isolation tenant (#22)

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-10-28
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs) — la spec reste sur le QUOI/POURQUOI ; les choix techniques (table `rag_chunks`, provider Ollama de la 006, filtrage SQL en requête, migration additive) sont consignés en **Assumptions** et renvoyés à une **ADR**, pas prescrits comme HOW dans les FR
- [x] Focused on user value and business needs (mémoire documentaire persistée, retrieval pertinent et isolé, alimentation sûre du planner)
- [x] Written for non-technical stakeholders (histoires centrées opérateur/intégrateur ; valeur énoncée avant mécanique)
- [x] All mandatory sections completed (User Scenarios, Edge Cases, Requirements, Key Entities, Success Criteria, Assumptions)

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain — les bornes V1 (200 Ko / ~600 tokens / 10 % / top-5 / ~1 200 tokens) sont des **défauts configurables documentés**, non des blocants ; la dimension 768 est marquée **à confirmer par mesure réelle** (jalonnement de plan, pas une ambiguïté de scope)
- [x] Requirements are testable and unambiguous (FR-001..FR-015 ; SC-002/003/004 mesurables par tests d'isolation, de dimension et d'indisponibilité)
- [x] Success criteria are measurable (SC-001..SC-007 : nombre de fragments persistés, 0 fuite inter-tenant, 0 vecteur hors dimension, 100 % erreurs typées, 0 doublon, non-régression)
- [x] Success criteria are technology-agnostic (aucun framework dans les SC ; `rag_chunks`/Ollama relèvent des FR/entités/ADR)
- [x] All acceptance scenarios are defined (US1/US2/US3 Given-When-Then)
- [x] Edge cases are identified (dimension non confirmée, comptage de tokens imparfait, changement de modèle, recherche vide, base/Ollama indisponibles, concurrence dev/build, documents surdimensionnés)
- [x] Scope is clearly bounded (V1 = ingestion + chunking + embedding validé + persistance tenant-scopée + retrieval borné + intégration planner additive ; PDF/OCR/UI/reranking/plateforme/agents/extraction **exclus**)
- [x] Dependencies and assumptions identified (dépend Feature 006 — **non committée** —, provider embeddings, `resolveAuth`/`requireScope`, registre/admission, Neon+pgvector ; ADR à créer)

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria (FR↔SC tracés ; voir matrice P042)
- [x] User scenarios cover primary flows (ingestion persistée, retrieval isolé, alimentation planner non-élargissante)
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification (architecture renvoyée à ADR-0001 + ADR RAG à venir et aux principes I–VII, pas prescrite en HOW)

## Notes

- **Gouvernance croisée** : FR-010/FR-011/FR-015 verrouillent la **subordination du RAG à la gouvernance** (admission `buildDefaultRegistry()` inchangée, injection = donnée non fiable, `runGovernedOrchestrated` intact) — aligné ADR-0001 et principe VI (additif, non-régression). FR-001/FR-008/FR-014 alignent sur le principe III (isolation tenant à moindre privilège) ; FR-012/FR-014 sur le principe IV (erreurs assainies, aucun faux succès). FR-012 interdit tout repli silencieux (`simEngine`/mock) : la chaîne n'est licite qu'en échec **typé et observable**.
- **Honnêteté (échelle VII)** : la dimension **768** est une **hypothèse à confirmer** par une mesure réelle sur Ollama, explicitement **non garantie** par la seule observation ponctuelle ; aucune capacité n'est déclarée `PROVEN`/`PROVEN-LIVE` ici — la spec **spécifie**, elle ne prouve pas. Les migrations/écritures en base sont **reportées à l'implémentation** (aucune exécutée en phase specify).
- **Dépendance bloquante consignée** : le provider d'embeddings ciblé (**Feature 006**) reste **non committé** ; l'implémentation #22 suppose son intégration préalable. Ce n'est pas un blocage de la **spécification**, mais un **prérequis d'exécution** pour `/speckit.plan` → `/speckit.implement`.
- **Antécédent supersédé** : `P019-rag-dwwm-pgvector` (track archivé, preuves `knowledge-*.ts` fantômes) est **remplacé** par la 007 sans réactivation de ses preuves.
- Items incomplets : aucun. **Spec prête pour `/speckit.plan`** (sous réserve de la dépendance Feature 006 ci-dessus, à traiter comme prérequis d'implémentation, non comme bloqueur de planification).
