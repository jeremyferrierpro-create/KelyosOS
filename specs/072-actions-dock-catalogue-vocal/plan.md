# Implementation Plan: 072 — Catalogue d'actions exécutables & couverture du dock à la voix

**Branch**: `072-actions-dock-catalogue-vocal` | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/072-actions-dock-catalogue-vocal/spec.md`

## Summary

Unifier les deux catalogues d'actions vocales (`APP_ACTIONS` + intents `atelier.*` codés en dur), combler la couverture des apps du dock sans action vocale (notes, files, code, terminal, workspaces, diagrammes, maquettes), produire un audit canonique **généré depuis le code**, et rendre la résolution d'ambiguïté conversationnelle (« coab » → choix réels). Toutes les actions write passent par la chaîne #09 existante — aucun contournement.

## Technical Context

**Language/Version**: TypeScript 5 / Next.js 16.4.6 (webpack build — Turbopack OOM sous RAM)

**Primary Dependencies**: Registre `src/lib/apps/actions.ts` (`APP_ACTIONS`, 20 actions, `read`/`write`, route+params+summary) ; `src/lib/voice/catalog-voice.ts` (248 lignes, dérive les intents + intents transverses en dur dont `atelier.*`) ; exécuteur existant côté client VoicePanel (post #09 → apply) ; routes API existantes : `/api/storage`, `/api/projects`, `/api/notes`? → **à vérifier** ; `/api/atelier/*` pour atelier.*.

**Storage**: Neon Postgres (tenants) + stores existants ; aucune table nouvelle prévue.

**Testing**: vitest (unitaires des modules purs), `scripts/check-*.ts` sondes live, `e2e/*.spec.ts` Playwright, test de garde existant catalogue↔registre (à étendre : apps ↔ actions ↔ audit).

**Target Platform**: Web app local (Next.js dev :3777), services loopback.

**Project Type**: web-service + module client vocal.

**Performance Goals**: classification <50 ms ; audit script <10 s ; aucune régression latence pipeline 071.

**Constraints**: write → #09 obligatoire ; scope `*:read` pour les reads ; paramètres validés avant appel ; zéro action inventée (catalogue = source unique) ; pas de route API nouvelle sans besoin justifié — les apps sans backend → `NOT_APPLICABLE` motivé ou route bornée minimale sous gouvernance existante.

**Scale/Scope**: 15 apps du dock, ~30-45 actions cibles, 1 audit généré, 1 script de garde.

## Constitution Check

*GATE: Must pass before Phase 0 research.*

- **Source unique** : `APP_ACTIONS` devient la source unique — `atelier.*` migré dedans ou référencé (FR-004). ✅ conforme Article source-de-vérité.
- **Gouvernance** : write sous #09, audit des reads — réutilise la chaîne existante, aucun bypass. ✅
- **Honesty/honest-state** : audit généré par script (jamais écrit à la main), `NOT_APPLICABLE` motivé, feedback d'erreur nommé. ✅
- **Tenant isolation** : routes existantes déjà session+portées ; les nouvelles routes bornées suivent le même pattern. ✅
- **Zéro action fantôme** : FR-007 catalogue consultable dérivé du registre réel. ✅

**Écarts identifiés (à justifier)** :

| Écart | Justification |
|---|---|
| Nouvelles routes API bornées pour notes/files si absentes | FR-002 exige ≥1 read par app ; alternative `NOT_APPLICABLE` réservée aux apps réellement sans backend (code/terminal/maquettes = front-only probable) — tranché en research R-3 |

## Project Structure

### Documentation (this feature)

```text
specs/072-actions-dock-catalogue-vocal/
├── spec.md              # requirements (existante)
├── plan.md              # this file
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/           # Phase 1 output
└── tasks.md             # Phase 2 output (/speckit.tasks)
```

### Source Code (repository root)

```text
src/lib/apps/actions.ts            # APP_ACTIONS — source unique (étendu : notes/files/workspaces/diagrammes… + atelier.* migré)
src/lib/voice/catalog-voice.ts     # dérive du registre ; intents transverses conservés
src/lib/voice/catalog-audit.ts     # NOUVEAU — audit canonique généré (FR-001) + helpers « que puis-je faire » (FR-007)
src/lib/voice/ambiguity.ts         # NOUVEAU — clarification conversationnelle (FR-005)
scripts/check-voice-catalog.ts     # NOUVEAU — sonde live catalogue/audit
src/app/api/<app>/…                # routes bornées manquantes seulement si justifiées (research R-3)
src/components/os/VoicePanel.ts    # intégration : clarification, accusés honnêtes (FR-006)
tests : src/lib/apps/actions.test.ts, catalog-audit.test.ts, ambiguity.test.ts, garde étendue
```

**Structure Decision**: un seul projet Next.js existant — modules purs côté `src/lib` (testables), intégration minimale dans VoicePanel, routes API bornées uniquement là où le backend existe déjà ou est trivialement ajoutable sous le pattern session+scopes.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| (aucune à ce stade) | | |
