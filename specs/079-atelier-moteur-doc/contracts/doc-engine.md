# Contracts — 079 Moteur documentaire

## 1. `src/lib/atelier/doc-sections.ts` (NOUVEAU, pur)

```ts
export interface DocSectionSpec { key: string; title: string; brief: string; minChars: number; maxChars: number }
export interface DocPlan { docPath: string; docTitle: string; skeleton: DocSectionSpec[]; coherenceChecks: string[] }
export const CDC_PLAN: DocPlan;                 // ~15 sections ordonnées
export const MAX_SECTIONS = 24;
export function planForDoc(docPath: string): DocPlan | null;   // null → mono-passe
```

## 2. `src/lib/atelier/doc-budget.ts` (NOUVEAU, pur)

```ts
export interface DocBudget { maxChars: number; numPredict: number; timeoutMs: number; maxSections: number; maxCalls: number }
export const DOC_BUDGETS: Record<DocBudgetKind, DocBudget>;
export function budgetFor(kind: DocBudgetKind): DocBudget;
```

## 3. `src/lib/atelier/skills-catalog.ts` (NOUVEAU, pur)

```ts
export interface DocSkill { id: string; family: "redaction"|"gabarit"|"metier"|"ui-ux"; title: string; body: string; appliesTo: string[] }
export const DOC_SKILLS: readonly DocSkill[];   // zod-validé au module load
export function skillsForDoc(docPath: string): DocSkill[];
export function skillsPromptBlock(docPath: string): string;   // bloc <skills> borné ≤4000 car.
```

## 4. `src/lib/atelier/doc-engine.ts` (NOUVEAU)

```ts
export interface DocEngineDeps extends GenerateDocDeps {
  sectionProvider?: typeof callConverse-like;   // injectable (tests sans Ollama)
}

export interface EngineRunReport {
  docPath: string;
  sections: { key: string; chars: number; model: string; ok: boolean }[];
  calls: number;
  coherence: { checks: number; gaps: { check: string; detail: string }[] } | null;
  assembledChars: number;
}

export async function generateDocEngine(
  plan: DocPlan,
  project: ProjectLike,
  scope: Scope,
  deps?: DocEngineDeps,
): Promise<{ ref: GeneratedDocRef; report: EngineRunReport }>;

export async function coherenceReview(
  plan: DocPlan,
  assembled: string,
  project: ProjectLike,
  deps?: DocEngineDeps,
): Promise<{ gaps: { check: string; detail: string }[]; model: string }>;
```

Invariants :
- chaque section : `markdownOutputSchema` + `findSecretLike` + budget —
  échec → `KernelError.unprocessable` (reason `outputRejected`/`budget`)
- `assembledChars ≤ MAX_DOC_CHARS` sinon `blocked` (jamais tronqué)
- `calls ≤ budget.maxCalls`, `skeleton.length ≤ MAX_SECTIONS` sinon
  `blocked` AVANT le premier appel
- provenance persistée sur le doc final (data-model §DocProvenance)

## 5. `docs.ts` — modifications chirurgicales

```ts
// generateCdc : délègue au moteur quand planForDoc(CDC_DOC_PATH)
export async function generateCdc(...): Promise<GeneratedDocRef & { body: string }> {
  const plan = planForDoc(CDC_DOC_PATH);
  if (plan) { /* moteur */ } else { /* chemin mono-passe existant conservé */ }
}
// generateVerificationReport : expected = CANONICAL_DOCS (11) +
//   section « écarts moteur » lue depuis docs/.engine/*/coherence
// llmDocPrompt : + skillsPromptBlock(spec.title→path) injecté <skills>
// persistLlmDoc : provenance enrichie (engine, sections, calls, skills)
```

## 6. `planner/config.ts`

```ts
// rôle "doc" ajouté à ModelRole (défaut converse si non configuré) —
// modelForRole("doc") utilisé par le moteur ; indisponible → erreur nommée.
```

## 7. `scripts/check-atelier-doc-engine.ts` (NOUVEAU — sonde live)

```text
- planForDoc("docs/cdc.md") → 15 sections, budgets respectés
- skillsForDoc borné, zod valide
- budgetFor dépassement → erreur nommée
- live : POST run step specify sur projet jetable → docs/cdc.md produit
  avec provenance engine=doc-engine, sections>1 ; verification.md liste
  les 11 docs attendus (présents ou absents nommés)
```

## 8. Hors contrat (reporté)

- UI de visualisation des passes (PipelinePanel existant suffit :
  `blocked_reason`/`artifact_ref` déjà affichés)
- Multi-passe pour planning/architecture/tasks (mono-passe + skills
  suffit pour cette spec — le CDC est le seul exigé multi-sections)
