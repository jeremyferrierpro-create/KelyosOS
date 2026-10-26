# Workflow: Aria (AI Operating System)

## Development Methodology & Build Cycle
Le cycle de développement suit rigoureusement le **Build Cycle** en 5 phases majeures, garantissant la qualité, la traçabilité et la conformité légale.

### 1. Phase 0 — Cadrage & Conductor
- Analyse des besoins et modélisation du brief.
- Découpage en pistes de travail via `conductor-new-track`.
- Identification des exigences d'accessibilité (RGAA / article 47).

### 2. Phase 1 — Conception
- Architecture système et services (`backend-architect`).
- Schéma relationnel Neon et requêtes SQL optimisées (`database-architect`, `postgresql`).
- Validation du design system (`design-system-selector`).
- **PAUSE : Validation humaine obligatoire de l'architecture avant d'écrire le code.**

### 3. Phase 2 — Planification
- Découpage de la spécification en tâches phasées vérifiables.
- Suivi d'avancement transparent (`conductor-status`).

### 4. Phase 3 — Implémentation & TDD
- Chaque tâche est implémentée en suivant un cycle TDD (`conductor-implement`).
- Génération de tests unitaires avec `unit-testing-test-generate` pour chaque composant et fonction non triviale.
- Tests E2E avec `e2e-testing-patterns` pour les parcours critiques du bureau et du copilote.
- Sécurité au fil de l'eau (`backend-security-coder`, `frontend-security-coder`).
- Chaque tâche terminée fait l'objet d'un commit atomique au format **Conventional Commits** (`feat:`, `fix:`, `refactor:`, `test:`, `chore:`).
- **Aucun merge en Phase 3.**

### 5. Phase 4 — Scans de Conformité Bloquants (dans cet ordre)
1. **Scan RGAA (4.1)** : Audit d'accessibilité sur les 106 critères (`rgaa-accessibility`, `wcag-audit-patterns`).
   - ⏸️ **PAUSE : Validation humaine obligatoire.**
2. **Scan Sécurité (4.2)** : Audit OWASP Top 10:2025, SAST et dépendances (`security-owasp`, `security-auditor`).
   - ⏸️ **PAUSE : Validation humaine obligatoire.**
3. **Scan RGPD (4.3)** : Audit de conformité des traitements de données (`rgpd-cnil-audit`).
   - ⏸️ **PAUSE : Validation humaine obligatoire.**

### 6. Phase 5 — Livraison & Clés en main
- Merge conditionné à l'approbation explicite des 3 pauses de conformité.
- Génération de la documentation technique finale (`docs-architect`).
- Aucun déploiement ni commit automatique sans confirmation humaine explicite.
