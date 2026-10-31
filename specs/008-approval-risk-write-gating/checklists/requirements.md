# Specification Quality Checklist: Approbation humaine et garde d'écriture par palier de risque (#09)

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-10-28
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs) — la spec reste sur le QUOI/POURQUOI ; les choix techniques (table `kernel_mission_approvals`, `args_hash` SHA-256, migration `0014`, ajout à `MissionState`) sont consignés en **Assumptions** et renvoyés à une **ADR**, pas prescrits comme HOW dans les FR
- [x] Focused on user value and business needs (consentement humain vérifiable avant écriture sensible, non-régression des paliers bas, refus fail-closed, traçabilité de décision)
- [x] Written for non-technical stakeholders (histoires centrées opérateur/humain-autorisé/intégrateur ; valeur énoncée avant mécanique)
- [x] All mandatory sections completed (User Scenarios, Edge Cases, Requirements, Key Entities, Success Criteria, Assumptions)

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain — les valeurs V1 (expiration 15 min, empreinte SHA-256 bornée) sont des **défauts configurables documentés**, non des blocants ; la **posture** (palier de risque) et la **machine** (état + reprise manuelle) sont **ratifiées** par le propriétaire, donc verrouillées, pas ambiguës
- [x] Requirements are testable and unambiguous (FR-001..FR-014 ; SC-001/003/004/005/006 mesurables par tests de portail, d'exécution unique, d'isolation, d'expiration, de non-élargissement)
- [x] Success criteria are measurable (0 écriture sans approbation, exécution unique après approbation, 0 exécution après refus/expiration, 0 fuite/reprise inter-tenant, 0 reprise automatique, 0 élargissement de scope, non-régression)
- [x] Success criteria are technology-agnostic (aucun framework dans les SC ; `kernel_mission_approvals`/`args_hash` relèvent des FR/entités/ADR)
- [x] All acceptance scenarios are defined (US1/US2/US3 Given-When-Then)
- [x] Edge cases sont identifiés (pas de redémarrage auto, args non sérialisables, concurrence de décision, mission déjà terminale, empreinte divergente, base non configurée, unicité de la demande en attente)
- [x] Scope is clearly bounded (V1 = classification + portail sur `executeMission` + décision humaine + persistance + expiration + isolation ; UI de file, multi-signataires, seuils dynamiques par contenu, rôles distincts demandeur/approbateur **exclus**)
- [x] Dependencies and assumptions identified (registre `buildDefaultRegistry()` + `ToolDefinition.risk`, `resolveAuth`/`requireScope`, `defaultMissionStore`, Neon ; voie `executeMission` indépendante du planner ; #02 hors périmètre ; ADR à créer)

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria (FR↔SC tracés ; voir matrice P043)
- [x] User scenarios cover primary flows (portail high-risk, décision humaine + reprise, liaison d'empreinte sans élargissement)
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification (architecture renvoyée à ADR-0001/ADR-0002 + ADR #09 à venir et aux principes I–VII, pas prescrite en HOW)

## Notes

- **Gouvernance croisée** : FR-003/FR-012 verrouillent l'**additivité et la non-régression** (`MissionState` étendu sans modifier les transitions existantes ; `OrchMissionState`/`runGovernedOrchestrated` intacts) — aligné ADR-0002 (effets réels en voie gouvernée) et principe VI. FR-006/FR-008 alignent sur le principe III (isolation tenant, moindre privilège, aucun élargissement de scope) ; FR-009/FR-011/FR-014 sur le principe IV (expiration fail-closed, erreurs assainies, aucun faux succès). FR-005 interdit toute reprise **automatique** (déterminisme + consentement humain).
- **Honnêteté (échelle VII)** : aucune capacité n'est déclarée `PROVEN`/`PROVEN-LIVE` ici — la spec **spécifie**, elle ne prouve pas. Les **preuves fantômes actuelles du #09** (`governor/admission.ts`, `contracts/execution-authorization.ts`, `data/approvals.ts`) sont **explicitement levées** ; migration/écriture en base **reportées à l'implémentation**.
- **Décisions verrouillées (verbatim)** : posture « **par palier de risque** » (low/medium auto, high → approbation humaine) ; machine « **oui, état + reprise manuelle** » (`awaiting_approval` + reprise **humaine uniquement**).
- **Antécédent** : aucune feature Spec Kit n'a fondé le #09 ; la 008 le crée réellement.
- Items incomplets : aucun. **Spec prête pour `/speckit.plan`**.
