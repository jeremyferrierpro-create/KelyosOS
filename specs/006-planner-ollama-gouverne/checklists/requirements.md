# Specification Quality Checklist: Planificateur gouverné — cerveau local (03 + 19)

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-10-28
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs) — la spec reste sur le QUOI/POURQUOI ; les choix techniques (brique `src/lib/planner/`, `fetch`, absence de SDK/migration) sont consignés en **Assumptions**, pas comme exigences
- [x] Focused on user value and business needs (objectif → plan gouverné exécuté ; repli honnête ; fournisseur local prouvé)
- [x] Written for non-technical stakeholders (histoires centrées opérateur/intégrateur)
- [x] All mandatory sections completed (User Scenarios, Requirements, Success Criteria, Assumptions, Edge Cases, Key Entities)

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain — les forks potentiels sont tranchés par décisions acquises (D6 ratifiée, verticale = production de site, approbation humaine #9 hors périmètre) et documentés en Assumptions
- [x] Requirements are testable and unambiguous (FR-001..FR-010 ; FR-002/003 mesurables par test fail-closed)
- [x] Success criteria are measurable (SC-001..SC-005 : compte d'étapes, taux 0 plan hors registre, 100 % repli étiqueté)
- [x] Success criteria are technology-agnostic (aucun nom de framework dans les SC ; fournisseur/hôte relèvent des FR/entités)
- [x] All acceptance scenarios are defined (US1/US2/US3 Given-When-Then)
- [x] Edge cases are identified (vague, plafond, outil d'écriture, cold/timeout, concurrence dev/build)
- [x] Scope is clearly bounded (adds planning only; orchestration/journal/observability reused; #9 approval + RAG consumption + voix FR excluded)
- [x] Dependencies and assumptions identified (dépend #1/#4/#7/#21 PROVEN-LIVE + Ollama local actif)

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows (plan LLM, repli, fournisseur/embeddings)
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification (contraintes d'architecture renvoyées à ADR-0001/principes, pas prescrites en HOW)

## Notes

- **Gouvernance croisée** : FR-004 (brique séparée) aligne la spec sur ADR-0001 ; FR-007/FR-009 alignent sur principes I/II (pas de nouvelle machine à états, pas de relance auto) et sur la borne #9 (approbation humaine = phase ultérieure, déclarée hors périmètre pour ne pas sur-annoncer).
- **Intégrité (échelle VII)** : SC-005 exige une preuve **exécutée** (Ollama réel) pour lever `local-llm` #19 de sa référence fantôme ; aucune déclaration PROVEN avant exécution réelle.
- Items incomplets : aucun. Spec prête pour `/speckit.plan`.
