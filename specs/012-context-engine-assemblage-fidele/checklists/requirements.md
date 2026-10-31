# Specification Quality Checklist: Context Engine — assemblage fidèle de contexte résolu (#06)

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-10-28
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details prescribed as HOW — la spec reste sur le QUOI/POURQUOI ; les choix techniques (module pur `context.ts` d'assemblage, service `context-service.ts` qui **réappelle** `retrieve` #22 + `recallMemories` #05, route `/api/cognitive/context`, opt-in `useContext` du planner) sont consignés en **Assumptions** et renvoyés au **plan**, pas imposés dans les FR
- [x] Focused on user value (résoudre un contexte **unifié, borné, tracé, subordonné** à partir des surfaces réellement prouvées #22 + #05 — pas une concaténation ad hoc, pas un graphe inventé)
- [x] Written for non-technical stakeholders (histoires centrées agent/opérateur ; valeur — « le contexte devient fiable car bâti sur le retrieval éprouvé et subordonné structurellement » — énoncée avant mécanique)
- [x] All mandatory sections completed (Why/terrain réel, User Scenarios, Edge Cases, Requirements, Key Entities, Success Criteria, Assumptions)

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain — périmètre **ratifié** par la directive « implémenter les moteurs déblocables dans l'ordre …→#05→#06 » ; la responsabilité catalogue « graph traversal » est **explicitement levée hors V1** (aucun graphe réel), tranché sans ambivalence
- [x] Requirements are testable and unambiguous (FR-001..FR-012 ; SC-001..SC-007 mesurables : deux origines rendues + dédup souvenir, fenêtre `usedTokens ≤ budget` + `truncated`, fidélité consommatrice (grep + seams), subordination (injection n'élargit pas les outils), isolation 2 tenants en vif, intégration planner défaut-à-faux identique + dégradation sans contexte, portes tsc/vitest/Neon)
- [x] Success criteria are measurable (fragments rendus/tracés/dédupliqués, budget respecté, 0 fuite inter-tenant, réponse planner inchangée sans opt-in, live N/N)
- [x] Success criteria are technology-agnostic (aucun framework dans les SC ; noms de fichiers relèvent du plan)
- [x] All acceptance scenarios are defined (US1/US2/US3 Given-When-Then)
- [x] Edge cases sont identifiés (query vide→empty honnête, sans hit→vide, souvenir double-surface→dédup, budget minimal→garde 1 + truncated, cerveau/base absents→unavailable + planner sans contexte, fragment autre tenant→impossible)
- [x] Scope is clearly bounded (V1 = assemblage **linéaire** fidèle (fusion/dédup/classement/fenêtrage) + subordination + API gouvernée + intégration planner opt-in ; **exclus** : graphe de contexte / graph traversal, inférence d'entités/liens, mémoire hiérarchique, toute modification de #22/#05/execution/LOT 16)
- [x] Dependencies and assumptions identified (`retrieve` #22 **PROVEN-LIVE**, `recallMemories` #05 **PROVEN-LIVE**, `approxTokens`/`CONTEXT_HEADER`/`CONTEXT_FOOTER`/`ragConfig`/`gateway` #22 **réutilisés**, `planMission` #3 param `context` **additif existant**, `resolveAuth`/`requireScope`/`runGuarded`, `SCOPE.missionRead`)

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria (FR↔SC tracés ; voir matrice P047)
- [x] User scenarios cover primary flows (résoudre unifié/borné/tracé, bloc subordonné sûr, voie gouvernée + intégration planner additive)
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification (architecture renvoyée à ADR-0001/ADR-0002/ADR-0004 + plan ; fidèle à #22/#05, additif, sans LLM, aucune table propre, **aucun graphe inventé**)

## Notes

- **Gouvernance croisée** : FR-001/SC-003 verrouillent la **fidélité consommatrice** (#06 réappelle #22/#05, ne réimplémente chunking/embedding/retrieval/tenant-filter/classement vectoriel → aucune dérive, aucune surface d'attaque nouvelle). FR-005/SC-004 verrouillent la **subordination structurelle** (réutilisation du cadre #22 ; l'injection n'élargit pas les outils — prolonge la non-régression P041). FR-010/SC-006 verrouillent la **non-régression absolue** du planner (opt-in défaut-à-faux, dégradation sans contexte). FR-009 sur le principe III (moindre privilège lecture). FR-008 sur le principe IV (échec typé fail-closed, assainissement). FR-002 sur ADR-0001 (module pur, sans LLM dans le noyau).
- **Honnêteté (échelle VII)** : aucune capacité n'est déclarée `PROVEN`/`PROVEN-LIVE` ici — la spec **spécifie**, elle ne prouve pas. Les **preuves fantômes actuelles du #6** (`context-resolver.ts`, `context-graph.ts`, `cognitive-context.ts`, `/api/cognitive/context` — confirmées absentes) seront **explicitement levées** à la convergence. La responsabilité catalogue « graph traversal » est **consignée hors V1** (rien d'inventé) ; l'assemblage V1 est **linéaire** et fondé sur #22/#05 RÉELS.
- **Antécédent** : #22 (P042) a fondé le retrieval vectoriel tenant-scopé PROVEN-LIVE ; #05 (P046) a fondé la mémoire sémantique typée (consommatrice de #22) PROVEN-LIVE ; #41/#3 (P041) a fondé `planMission` avec le param `context` **additif** et prouvé sa non-régression. #06 **assemble** ces surfaces et **branche** sûrement sur le planner. Feature 006 (provider embeddings Ollama) reste dans l'arbre de travail (non committée) — la voie live en dépend, comme #22/#05.
- Items incomplets : aucun. **Spec prête pour `/speckit.plan`**.
