/**
 * specs/081 — budgets par famille de sous-étape code.
 * Module PUR : table déclarative, gardes contre les bornes absolues
 * MAX_PROJECT_FILES / MAX_FILE_CHARS (erreurs.ts).
 */
import { MAX_FILE_CHARS, MAX_PROJECT_FILES } from "./errors";

export type CodeStageKey = "squelette" | "donnees" | "metier" | "interface" | "tests" | "readme";

export interface CodeBudget {
  maxFiles: number;
  maxFileChars: number;
  maxLlmCalls: number;
  timeoutMs: number;
}

const HARD_TIMEOUT = 240_000;

export const CODE_BUDGETS: Readonly<Record<CodeStageKey, CodeBudget>> = {
  squelette: { maxFiles: 20, maxFileChars: MAX_FILE_CHARS, maxLlmCalls: 0, timeoutMs: 30_000 },
  // donnees : 2 docs LLM (mcd-mld + schema-sql) avant dérivation DDL.
  donnees: { maxFiles: 8, maxFileChars: MAX_FILE_CHARS, maxLlmCalls: 2, timeoutMs: 120_000 },
  // metier : 1 appel (contenu JSON zod).
  metier: { maxFiles: 10, maxFileChars: MAX_FILE_CHARS, maxLlmCalls: 1, timeoutMs: 120_000 },
  // interface : 1 appel max (repli LLM design ; catalogue/brief = 0).
  interface: { maxFiles: 40, maxFileChars: MAX_FILE_CHARS, maxLlmCalls: 1, timeoutMs: 120_000 },
  tests: { maxFiles: 8, maxFileChars: MAX_FILE_CHARS, maxLlmCalls: 0, timeoutMs: 30_000 },
  readme: { maxFiles: 4, maxFileChars: MAX_FILE_CHARS, maxLlmCalls: 0, timeoutMs: 15_000 },
};

export function budgetForStage(k: CodeStageKey): CodeBudget {
  const b = CODE_BUDGETS[k];
  if (!b) throw new Error(`Budget de sous-étape inconnu : ${String(k)}`);
  return b;
}

/** Garde : la famille ne peut pas dépasser les bornes absolues du domaine. */
export function budgetViolations(k: CodeStageKey): string[] {
  const b = CODE_BUDGETS[k];
  const out: string[] = [];
  if (b.maxFiles > MAX_PROJECT_FILES) out.push(`maxFiles ${b.maxFiles} > ${MAX_PROJECT_FILES}`);
  if (b.maxFileChars > MAX_FILE_CHARS) out.push(`maxFileChars ${b.maxFileChars} > ${MAX_FILE_CHARS}`);
  if (b.timeoutMs > HARD_TIMEOUT) out.push(`timeoutMs ${b.timeoutMs} > ${HARD_TIMEOUT}`);
  return out;
}
