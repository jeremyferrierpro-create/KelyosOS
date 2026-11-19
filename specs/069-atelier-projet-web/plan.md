# Implementation Plan: Atelier — usine à projet web

**Branch**: `069-atelier-projet-web` | **Date**: 18/11/2026 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/069-atelier-projet-web/spec.md`

## Summary

Reconstruire l'app `production` en **Atelier** : un pipeline de production
de projet client de bout en bout (brief → CDC → plan → code → docs → PDF →
ZIP → GitHub), chaque étape portée par le moteur de missions orchestrées
existant, chaque action sensible sous #09, chaque artefact en markdown
versionné, la voix exposant les intentions `atelier.*`.

Approche technique : **réutilisation maximale** — missions orchestrées
(pipeline + reprise), #09 (consentement), routes `/api/dev/*` (git, db,
files, envs, sandbox), mémoire 068 (faits projet), RAG #22 (contexte),
Ollama `converse` (génération). Le seul vrai neuf : le **domaine projet**
(modèle de données + générateurs + templates PDF + scaffolder).

## Technical Context

**Language/Version**: TypeScript strict (Next.js 16 App Router, Node 24)

**Primary Dependencies**: Drizzle ORM + Neon PostgreSQL, Ollama
(`createOllamaProvider`, `converse`), zod (bornes), missions orchestrées
`src/lib/kernel/orchestrated-*`, approvalstore #09, `catalog-voice` +
VoicePanel, pdfkit OU playwright-chromium pour PDF (décision research.md)

**Storage**: PostgreSQL Neon — nouvelles tables `prd_projects`,
`prd_project_steps`, `prd_project_docs`, `prd_project_files` (migration
0050+) ; artefacts markdown en base (jamais en fichier libre hors workspace
projet isolé)

**Testing**: Vitest (unit/pur), preuves live `scripts/check-atelier-*.ts`
(serveur :3777 + Neon + Ollama réels), Playwright pour l'écran

**Target Platform**: application web KelyOS (desktop OS shell + dock)

**Project Type**: web-service + UI (App Router + composant dock)

**Performance Goals**: génération d'un document < 60 s (LLM local) ;
étape pipeline jamais bloquante pour la voix ; PDF < 10 s/document

**Constraints**: isolation (tenant, principal) en SQL ; aucune relance
automatique d'étape incertaine (constitution II) ; #09 pour push GitHub,
envoi, toute écriture externe ; markdown = source de vérité, PDF = vue ;
code généré sans secret ; taille projet bornée

**Scale/Scope**: 1 app dock (15→16 apps stable), ~6 tables, ~10 routes
`/api/atelier/*`, 1 module de génération, 1 moteur PDF, ~30 intentions
vocales `atelier.*`

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principe | Verdict |
|---|---|
| I. Atomicité transitions | ✅ étapes projet = transitions atomiques conditionnelles sur `prd_project_steps.state` (même patron que missions) |
| II. Reprise conservatrice | ✅ étape `running` au redémarrage → `blocked` (`stale_step_at_restart`), jamais rejouée ; reprise = décision humaine #09 |
| III. Isolation tenant | ✅ toutes tables `prd_project_*` portent (tenant_id, principal_id), filtres en clause WHERE |
| IV. Exposition minimale | ✅ artefacts assainis (pas de secrets, chemins masqués) ; erreurs = code + message ≤300 car. |
| V. Test-First | ✅ vitest + preuves live obligatoires avant PASS ; SC-001..006 mesurés en live |

**Aucune violation → aucune justification requise.**

## Project Structure

### Documentation (this feature)

```text
specs/069-atelier-projet-web/
├── plan.md              # ce fichier
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/           # Phase 1
└── tasks.md             # Phase 2 (/speckit.tasks)
```

### Source Code (repository root)

```text
src/
├── lib/atelier/
│   ├── brief.ts              # validation zod du mini-CDC → spec projet
│   ├── pipeline.ts           # étapes + transitions atomiques (patron orchestrated)
│   ├── docs.ts               # générateurs markdown par document
│   ├── pdf.ts                # rendu markdown → PDF (template Kelyos)
│   ├── scaffold.ts           # génération arborescence code + schéma SQL
│   ├── deliver.ts            # bundle ZIP + push GitHub (#09)
│   ├── voice.ts              # intents atelier.* → actions gouvernées
│   └── store.ts              # accès données prd_project_*
├── app/api/atelier/
│   ├── projects/route.ts         # CRUD projets
│   ├── projects/[id]/route.ts
│   ├── projects/[id]/steps/route.ts   # lancer/avancer une étape
│   ├── projects/[id]/docs/route.ts    # lire/éditer/générer un doc
│   ├── projects/[id]/pdf/route.ts     # export PDF
│   ├── projects/[id]/deliver/route.ts # ZIP + push (#09)
│   └── voice/route.ts              # dispatch intents atelier.*
├── components/apps/
│   ├── Atelier.tsx            # refonte de Production.tsx (même id)
│   └── atelier/               # sous-vues : Brief, Pipeline, Docs, Code, Livraison
└── lib/db/schema.ts          # tables prd_project_* (migration 0050+)

drizzle/
└── 0050_atelier_projects.sql

scripts/
└── check-atelier-*.ts        # preuves live par phase
```

**Structure Decision**: un module domaine `src/lib/atelier/` + routes
`/api/atelier/*` + une app dock `Atelier` (id `production` conservé,
libellé « Atelier »). Les sous-vues Doc/Code/PDF sont des panneaux de
l'app, PAS de nouvelles apps dock (anti-dispersion, spec §4).

## Complexity Tracking

> Aucune violation de constitution → section vide.
