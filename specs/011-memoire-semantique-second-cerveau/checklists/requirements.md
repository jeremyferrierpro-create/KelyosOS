# Specification Quality Checklist: Memory / Second Brain — mémoire sémantique fidèle (#05)

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-10-28
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details prescribed as HOW — la spec reste sur le QUOI/POURQUOI ; les choix techniques (module pur `memory.ts` de codage/décodage, service `memory-service.ts` qui **réappelle** `ingestDocument`/`retrieve` #22, routes `/api/memory{,/recall}`, rendu additif dans Notes) sont consignés en **Assumptions** et renvoyés au **plan**, pas imposés dans les FR
- [x] Focused on user value (mémoriser durablement et rappeler sémantiquement des souvenirs typés/taggués, isolés par tenant, en s'appuyant sur le RAG réellement prouvé — pas une table maison parallèle)
- [x] Written for non-technical stakeholders (histoires centrées opérateur/agent ; valeur — « le second cerveau devient réel et fiable car bâti sur le retrieval vectoriel éprouvé » — énoncée avant mécanique)
- [x] All mandatory sections completed (Why/terrain réel, User Scenarios, Edge Cases, Requirements, Key Entities, Success Criteria, Assumptions)

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain — périmètre **ratifié** par la directive « implémenter les 5 moteurs déblocables dans l'ordre #09→#24→#02→#05→#06 »
- [x] Requirements are testable and unambiguous (FR-001..FR-012 ; SC-001..SC-007 mesurables : persistance réelle > 0 fragments, non-duplication idempotente, rappel avec kind/tags restaurés, fidélité consommatrice, déterminisme d'empreinte, isolation 2 tenants en vif, moindre privilège, portes tsc/vitest/Neon)
- [x] Success criteria are measurable (compte de fragments après remember, stabilité après re-remember, recall retrouve la mémoire + restaures métadonnées, 0 hit inter-tenant, empreinte déterministe/sensible, 403/401 hors scopes, tsc 0 + suite verte + live N/N)
- [x] Success criteria are technology-agnostic (aucun framework dans les SC ; noms de fichiers relèvent du plan)
- [x] All acceptance scenarios are defined (US1/US2/US3 Given-When-Then)
- [x] Edge cases sont identifiés (contenu vide→refus, trop volumineux→too_large, source non-mémoire→note/tags vides, cerveau absent→unavailable, base absente→fail-closed, recall sans hit→empty honnête)
- [x] Scope is clearly bounded (V1 = remember/recall fidèles sur #22 + idempotence + projection typée + API gouvernée + rendu additif ; **exclus** : consolidation LLM, hiérarchie de mémoire, import/export massif, mémoire épisodique horodatée avancée, toute modification de #22/execution/LOT 16)
- [x] Dependencies and assumptions identified (`ingestDocument`/`retrieve`/`stableDocumentId` #22 **PROVEN-LIVE**, `ragConfig`/`gateway` #22, `resolveAuth`/`requireScope`/`runGuarded`, `SCOPE.missionWrite`/`toolExecute`/`missionRead`, `node:crypto` pour l'empreinte)

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria (FR↔SC tracés ; voir matrice P046)
- [x] User scenarios cover primary flows (enregistrer durablement, rappeler sémantiquement, voie gouvernée + rendu sobre)
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification (architecture renvoyée à ADR-0001/ADR-0002/ADR-0004 + plan ; fidèle à #22, additif, sans LLM, aucune table propre)

## Notes

- **Gouvernance croisée** : FR-001/SC-003 verrouillent la **fidélité consommatrice** (#05 réappelle #22, ne réimplémente chunking/embedding/retrieval/tenant-filter → aucune dérive, aucune surface d'attaque nouvelle). FR-004/FR-010 verrouillent **zéro migration** et la **non-régression absolue** (`ingest.ts`/`retrieve.ts`/`store.ts`/`gateway.ts` + `execution.ts`/`approval.ts`/`resolveForExecution`/`runGovernedOrchestrated`/`state-machine.ts`/LOT 16 intacts). FR-009 sur le principe III (moindre privilège : écriture vs lecture). FR-008 sur le principe IV (échec typé fail-closed, assainissement, jamais de faux succès). FR-002 sur ADR-0001 (module pur, sans LLM dans le noyau).
- **Honnêteté (échelle VII)** : aucune capacité n'est déclarée `PROVEN`/`PROVEN-LIVE` ici — la spec **spécifie**, elle ne prouve pas. Les **preuves fantômes actuelles du #5** (`memory-vertical.ts`, `cognitive-context.ts`, `/api/memory` — confirmées absentes) seront **explicitement levées** à la convergence ; la capacité est **fondée sur le RAG #22 RÉEL** déjà PROVEN-LIVE (P042). La « consolidation » est délibérément **non-LLM** et consignée comme limite.
- **Antécédent** : #22 (P042) a rendu le stockage vectoriel + retrieval tenant-scopé PROVEN-LIVE ; #05 **consomme** cette capacité sans la dupliquer. Feature 006 (provider embeddings Ollama) reste dans l'arbre de travail (non committée) — la voie live mémoire en dépend comme #22.
- Items incomplets : aucun. **Spec prête pour `/speckit.plan`**.
