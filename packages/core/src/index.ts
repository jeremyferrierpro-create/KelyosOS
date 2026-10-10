// @kelyos/core — deterministic tools (FOUNDATION-01).
// L0/L1 execution only. No model, no network. clock / calc / data-stub /
// navigation / health. Real DB wiring is a later phase; the data tool is an
// explicit tenant-scoped stub (never presented as a live query).

import type { RouteDecision } from "@kelyos/router";

// FOUNDATION-19: deterministic Document Engine extractor (bytes → DocumentIR).
// Pure local CPU (node:zlib + node:crypto). NOT wired to any AI runtime path.
export * from "./document.js";

export interface DeterministicResult {
  tool: string;
  status: "OK" | "DENIED" | "SKIPPED";
  output: string;
  outputRef: string;
}

export function clockTool(now: Date = new Date()): DeterministicResult {
  const output = `Il est ${now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} (${now.toISOString()}).`;
  return { tool: "clock_tool", status: "OK", output, outputRef: "tool:clock" };
}

/** Safe arithmetic evaluator (token parser — never eval). Returns null when not arithmetic. */
export function calcTool(expression: string): DeterministicResult | null {
  const cleaned = expression.replace(/,/g, ".").replace(/[^0-9+\-*/().%\s]/g, "").trim();
  if (!cleaned || !/\d/.test(cleaned) || !/^[\d+\-*/().%\s.]+$/.test(cleaned)) return null;
  try {
    const tokens = cleaned.match(/(\d+(?:\.\d+)?|[+\-*/()%])/g);
    if (!tokens) return null;
    const rpn = toRpn(tokens);
    const value = evalRpn(rpn);
    if (!Number.isFinite(value)) return null;
    return { tool: "calc_tool", status: "OK", output: `Résultat : ${value}.`, outputRef: "tool:calc" };
  } catch {
    return null;
  }
}

function precedence(op: string): number {
  if (op === "+" || op === "-") return 1;
  if (op === "*" || op === "/" || op === "%") return 2;
  return 0;
}

function toRpn(tokens: string[]): string[] {
  const out: string[] = [];
  const ops: string[] = [];
  for (const t of tokens) {
    if (/^\d/.test(t)) out.push(t);
    else if (t === "(") ops.push(t);
    else if (t === ")") {
      while (ops.length && ops[ops.length - 1] !== "(") out.push(ops.pop() as string);
      ops.pop();
    } else {
      while (ops.length && precedence(ops[ops.length - 1] as string) >= precedence(t)) out.push(ops.pop() as string);
      ops.push(t);
    }
  }
  while (ops.length) out.push(ops.pop() as string);
  return out;
}

function evalRpn(rpn: string[]): number {
  const stack: number[] = [];
  for (const t of rpn) {
    if (/^\d/.test(t)) stack.push(Number(t));
    else {
      const b = stack.pop();
      const a = stack.pop();
      if (a === undefined || b === undefined) throw new Error("ARITH");
      if (t === "+") stack.push(a + b);
      else if (t === "-") stack.push(a - b);
      else if (t === "*") stack.push(a * b);
      else if (t === "/") stack.push(a / b);
      else if (t === "%") stack.push(a % b);
    }
  }
  if (stack.length !== 1) throw new Error("ARITH");
  return stack[0] as number;
}

export interface DataStubRow {
  id: string;
  label: string;
  tenantId: string;
}

/** Explicit stub: deterministic shape, tenant-scoped, no DB claim. */
export function dataToolStub(query: string, tenantId: string): DeterministicResult {
  const rows: DataStubRow[] = [
    { id: "stub-001", label: `Exemple (stub) pour « ${query.slice(0, 60)} »`, tenantId },
  ];
  return {
    tool: "crm_read",
    status: "OK",
    output: `Requête déterministe (stub, tenant ${tenantId}) : 1 ligne. Branchement DB réel = phase ultérieure.`,
    outputRef: `stub:data:${tenantId}`,
  };
}

export function executeDeterministic(
  decision: RouteDecision,
  input: string,
  tenantId: string,
): DeterministicResult {
  if (decision.taskClass === "L0_DIRECT") {
    const calc = calcTool(decision.normalized);
    if (calc) return calc;
    if (/heure|date|jour|bonjour|bonsoir|salut|statut|etat|sante|aide|help|ping|tableau/.test(decision.normalized)) {
      if (/statut|etat|sante|ping/.test(decision.normalized)) {
        return { tool: "health_tool", status: "OK", output: "Système nominal (noyau déterministe, aucun modèle chargé).", outputRef: "tool:health" };
      }
      if (/aide|help|liste les outils/.test(decision.normalized)) {
        return { tool: "nav_tool", status: "OK", output: "Outils : clock_tool, calc_tool, crm_read (stub).", outputRef: "tool:nav" };
      }
      return clockTool();
    }
    return clockTool();
  }
  if (decision.taskClass === "L0_DATA") {
    return dataToolStub(input, tenantId);
  }
  if (decision.taskClass === "L1_LOCAL") {
    return { tool: "local_logic", status: "OK", output: `Règle locale appliquée (${decision.reason}). Aucun modèle requis.`, outputRef: "tool:local" };
  }
  if (decision.taskClass === "L4_HUMAN_APPROVAL") {
    return { tool: "approval_queue", status: "SKIPPED", output: "Action sensible : approbation humaine requise avant toute exécution.", outputRef: "approval:pending" };
  }
  return { tool: "none", status: "SKIPPED", output: "Aucun outil déterministe applicable.", outputRef: "tool:none" };
}
