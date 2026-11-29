# Data Model — 079 Moteur documentaire

Aucune table nouvelle. Types TypeScript + chemins d'artefacts.

## `DocSectionPlan` (`src/lib/atelier/doc-sections.ts` — déclaratif)

```ts
export interface DocSectionSpec {
  key: string;            // "vision" | "perimetre" | "fonctionnalites"…
  title: string;          // « Vision »
  brief: string;          // consigne de section injectée dans le prompt (≤500 car.)
  minChars: number;       // borne basse attendue (relecture)
  maxChars: number;       // budget de sortie de la section
}

export interface DocPlan {
  docPath: string;                 // "docs/cdc.md"
  docTitle: string;
  skeleton: DocSectionSpec[];      // sections ordonnées (≤ MAX_SECTIONS=24)
  coherenceChecks: string[];       // questions de relecture (« le périmètre
                                   //  est-il cohérent avec les fonctionnalités ? »)
}
```

`CDC_PLAN` = plan déclaratif du CDC (~15 sections). Les autres docs
restent mono-passe mais gagnent `catalogSkillsFor(path)` + vérif 11.

## `DocBudget` (`src/lib/atelier/doc-budget.ts`)

```ts
export interface DocBudget {
  maxChars: number;      // sortie max du provider (≤ MAX_DOC_CHARS)
  numPredict: number;    // tokens max
  timeoutMs: number;     // ≤ 240_000
  maxSections: number;   // garde plan (24)
  maxCalls: number;      // squelette+sections+relecture (34)
}

export const DOC_BUDGETS: Record<"cdc-skeleton"|"cdc-section"|"cdc-assemble"|"doc-standard"|"coherence", DocBudget>;
```

## `DocSkill` (`src/lib/atelier/skills-catalog.ts` — catalogue déclaratif)

```ts
export interface DocSkill {
  id: string;                 // "redaction.regles-claires"
  family: "redaction" | "gabarit" | "metier" | "ui-ux";
  title: string;
  body: string;               // règles injectées (≤2000 car., zod borné)
  appliesTo: string[];        // docPaths ("docs/cdc.md", "*" = tous)
}

export const DOC_SKILLS: readonly DocSkill[];   // validées zod au chargement
export function skillsForDoc(docPath: string): DocSkill[];
```

## Artefacts intermédiaires (prd_docs, paths réservés)

```text
docs/.engine/<doc>/run.json          # journal : sections, tailles, modèles, appels
docs/.engine/cdc/sec-01-vision.md   # sortie d'une section (versionnée)
docs/.engine/cdc/assembled.md       # assemblage avant relecture
```

Convention : préfixe `.engine/` = interne — exclu du ZIP (082) et des
listings UI (filtre à ajouter dans la route liste docs si nécessaire).

## `DocProvenance` (enrichi — `upsertDoc` existant)

```ts
provenance: {
  engine: "doc-engine" | "mono-pass";
  model: string;
  stage: string;
  at: string;
  sections?: number;          // CDC : nb de sections produites
  calls?: number;             // appels LLM consommés
  skills?: string[];          // ids du catalogue injectés
  coherence?: { checks: number; gaps: number };  // relecture
}
```

## `CanonicalDocCheck` (verify — remplace `expected` codé en dur)

```ts
export const CANONICAL_DOCS = Object.keys(REGENERABLE_DOCS); // 11, source unique
// generateVerificationReport : expected = CANONICAL_DOCS.map(path→label)
// + section « écarts relecture » lue depuis docs/.engine/*/coherence.json
```

## Flux `generateCdc` (nouveau)

```text
brief → CDC_PLAN.skeleton (déclaratif, 0 LLM)
     → pour chaque section : callConverse borné (budget cdc-section)
        → upsertDoc docs/.engine/cdc/sec-NN.md + journal run.json
     → assembleDoc → docs/.engine/cdc/assembled.md
     → coherenceReview(plan, assembled) → écarts[] →
        persistence écarts (verification.md les lira)
     → upsertDoc docs/cdc.md (body = assemblé + note de provenance)
        generatedBy: "llm:doc-engine", provenance complète
```

Échec section → `KernelError(outputRejected|budget)` → étape `failed`
avec `blocked_reason` — jamais de CDC partiel présenté comme complet.
