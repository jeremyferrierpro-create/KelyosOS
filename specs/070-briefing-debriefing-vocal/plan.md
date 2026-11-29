# Implementation Plan: Briefing & débriefing vocaux de direction

**Branch**: `070-briefing-debriefing-vocal` | **Date**: 2026-11-20 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/070-briefing-debriefing-vocal/spec.md`

## Summary

Remplacer le briefing actuel (un appel `composeBriefingText` à 3 sources,
déclenché à chaque montage de `VoicePanel`, jamais affiché, jamais persisté)
par un **moteur de briefing/débriefing dédié** : agrégation de toutes les
sources gouvernées → synthèse multi-appels par famille → artefact persisté
(table `voice_briefings`) → deux sorties (énonciation `speakLocal` + fenêtre
overlay avec historique et export PDF). Déclenchement : premier lancement du
jour (dédup serveur par tenant+principal+kind+date) et à la demande ;
débriefing au premier lancement après une heure de coupure configurable.

## Technical Context

**Language/Version**: TypeScript strict, Next.js 16 App Router, React 19,
Node.js (runtime `nodejs` pour les routes)

**Primary Dependencies**: Drizzle ORM + Neon PostgreSQL, Ollama provider
(`createOllamaProvider`, rôle `converse`), Playwright Chromium (PDF, patron
`src/lib/atelier/pdf.ts`), Zustand (store overlay), `runGuarded`/`resolveAuth`/
`requireScope` (gardes existantes)

**Storage**: PostgreSQL Neon — nouvelle table `voice_briefings` (migration
`0051`), pas de stockage blob (PDF généré à la demande, cache mémoire borné
comme `atelier/pdf.ts`)

**Testing**: vitest (unitaires purs + service mocké), playwright (E2E overlay),
sondes live `scripts/check-briefing-*.ts` sur Neon réel, `race-atomicity.mjs`

**Target Platform**: Windows, app locale `127.0.0.1:3777`

**Project Type**: web-app (Next.js full-stack + bureau OS React)

**Performance Goals**: briefing complet < 30 s de bout en bout (sources
bornées + 3-4 appels LLM courts) ; overlay < 1 s à l'ouverture (données déjà
persistées)

**Constraints**: aucune écriture hors table `voice_briefings` ; toutes les
lectures métier via routes gouvernées (session mintée, jamais de SQL direct) ;
aucun souvenir #05/#68 injecté dans les prompts de briefing ; bornes de taille
sur faits et texte ; secrets jamais dans le PDF

**Scale/Scope**: 1 tenant réel aujourd'hui, quelques briefings/jour ;
~10 sources ; fenêtre overlay unique

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principe | Verdict | Motif |
|---|---|---|
| I — Atomicité | PASS | Pas de machine à états ; insert unique par (tenant,principal,kind,date,trigger=auto) avec contrainte d'unicité → pas de doublon même en course. |
| II — Reprise conservatrice | PASS | Aucune étape `running` à réconcilier ; une génération interrompue laisse au pire une ligne `status='failed'` visible, jamais de rejeu auto. |
| III — Isolation tenant | PASS | Table paramétrée `tenantId`+`principalId` ; routes sous `runGuarded`/`requireScope` ; lectures sources via `callGovernedRoute` minté (mêmes gardes que la voix). |
| IV — Erreurs exposées | PASS | Erreurs sources = codes bornés (`source_unavailable`, message ≤300 car.) ; PDF/overlay n'exposent que les champs du contrat. |
| V — Test-First | PASS | Plan inclut unitaires (compose/store/dédup), E2E overlay, sonde live ; cinq portes listées dans quickstart. |
| VI — Additif | PASS | `composeBriefingText` réimplémenté **en déléguant** au nouveau moteur (runner.ts inchangé dans son contrat) ; `GET /api/voice/briefing` conservé en wrapper ; aucune migration destructive. |
| VII — Git/Reporting | PASS | Aucun commit/push ; statuts PROVEN/... uniquement. |

**Post-design** : aucun assouplissement — la contrainte « 1 auto/kind/jour »
est portée par une contrainte SQL, pas par un `if` applicatif (principes I+III).

## Project Structure

### Documentation (this feature)

```text
specs/070-briefing-debriefing-vocal/
├── plan.md              # ce fichier
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/           # Phase 1
│   └── voice-briefings.md
└── tasks.md             # /speckit.tasks (non créé ici)
```

### Source Code (repository root)

```text
src/lib/briefing/
├── types.ts             # BriefingKind, BriefingRecord, SourceReport, Section
├── sources.ts           # collecte des faits via routes gouvernées (mail, agenda,
│                        #   CRM, ERP, atelier, notifications, runs du jour)
├── compose.ts           # synthèse multi-appels bornée (sections puis assemblage)
├── store.ts             # CRUD Drizzle voice_briefings + dédup auto
├── service.ts           # getOrCreateBriefing / forceBriefing / history / today
└── pdf.ts               # markdown → PDF A4 (patron atelier/pdf.ts)

src/app/api/voice/briefings/
├── route.ts             # GET (historique ?from&to) + POST {kind, force?}
src/app/api/voice/briefings/today/route.ts   # GET ?kind= → dernier du jour
src/app/api/voice/briefings/[id]/route.ts    # GET détail complet
src/app/api/voice/briefings/[id]/pdf/route.ts# GET → application/pdf

src/app/api/voice/briefing/route.ts          # CONSERVÉ — wrapper → service
                                              # (compat VoicePanel existant)

src/lib/routines/runner.ts                   # composeBriefingText délègue au
                                              # service (SC-007)
src/lib/kernel/governed-route.ts             # callGovernedRoute/governedFetch
                                              # extraits de runner.ts (partagé)

src/components/os/BriefingOverlay.tsx        # fenêtre overlay (sections,
                                              #   historique, export PDF)
src/store/useBriefing.ts                     # zustand : open, currentId
src/components/os/Desktop.tsx (ou shell)     # montage overlay
src/components/os/VoicePanel.tsx             # déclenchement 1er-lancement +
                                              # intents briefing/débriefing
src/lib/apps/actions.ts + catalog-voice.ts   # intents briefing.read /
                                              # briefing.generate (governed)

drizzle/0051_voice_briefings.sql + meta      # migration additive
src/lib/db/schema.ts                         # table voiceBriefings
```

**Structure Decision** : nouveau module `src/lib/briefing/` (même patron que
`src/lib/atelier/` et `src/lib/voice/`) ; routes sous `/api/voice/briefings/`
ressource REST ; overlay = composant OS monté hors dock (décision clarify Q1) ;
aucune nouvelle `AppId` (pas de perturbation du dock).

## Phase 0 — research.md

Voir [research.md](research.md) — décisions R-1…R-8.

## Phase 1 — data-model.md, contracts/, quickstart.md

Voir [data-model.md](data-model.md), [contracts/voice-briefings.md](contracts/voice-briefings.md),
[quickstart.md](quickstart.md).

## Complexity Tracking

> Aucun écart à la constitution — section sans objet.
