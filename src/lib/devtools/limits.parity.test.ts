/**
 * Feature 020 (P055) — T018 (volet bornes) : les bornes du shell sont bien CELLES du
 * schéma serveur (FR-009).
 *
 * La parité n'est pas déclarative : chaque borne est **éprouvée** en soumettant au
 * vrai schéma zod de l'outil la valeur limite, puis la valeur limite + 1. Si le
 * serveur bouge et que `limits.ts` ne bouge pas, ce test rougit — c'est le seul moyen
 * qu'a un client de ne pas mentir sur ce qu'il croit être permis.
 */
import { describe, expect, it } from "vitest";
import { buildDefaultRegistry, type ToolDefinition } from "@/lib/kernel/tools";
import { BOUNDS } from "./limits";

const registry = buildDefaultRegistry();

function schemaOf(id: string): ToolDefinition["inputSchema"] {
  const t = registry.get(id);
  if (!t) throw new Error(`outil absent du registre réel : ${id}`);
  return t.inputSchema;
}

const accepts = (id: string, args: Record<string, unknown>): boolean => schemaOf(id).safeParse(args).success;
const s = (n: number): string => "x".repeat(n);

describe("parité des bornes shell ↔ schémas serveur (FR-009)", () => {
  it("code.execute : longueur de code et timeout à la borne exacte", () => {
    const b = BOUNDS.codeExecute;
    expect(accepts("code.execute", { code: s(b.codeMax), language: "javascript" })).toBe(true);
    expect(accepts("code.execute", { code: s(b.codeMax + 1), language: "javascript" })).toBe(false);
    expect(accepts("code.execute", { code: s(b.codeMin - 1), language: "javascript" })).toBe(false);
    expect(accepts("code.execute", { code: "1", language: "javascript", timeoutMs: b.timeoutMs.min })).toBe(true);
    expect(accepts("code.execute", { code: "1", language: "javascript", timeoutMs: b.timeoutMs.min - 1 })).toBe(false);
    expect(accepts("code.execute", { code: "1", language: "javascript", timeoutMs: b.timeoutMs.max })).toBe(true);
    expect(accepts("code.execute", { code: "1", language: "javascript", timeoutMs: b.timeoutMs.max + 1 })).toBe(false);
  });

  it("code.execute ne connaît QUE javascript — aucune voie gouvernée Python (FR-010)", () => {
    expect(accepts("code.execute", { code: "print(1)", language: "python" })).toBe(false);
    // Le schéma est `.strict()` : le shell n'ajoute AUCUNE clé.
    expect(accepts("code.execute", { code: "1", language: "javascript", extra: 1 })).toBe(false);
  });

  it("test.run : cible, motif et timeout bornés comme le serveur", () => {
    const b = BOUNDS.testRun;
    expect(accepts("test.run", { path: s(b.pathMax) })).toBe(true);
    expect(accepts("test.run", { path: s(b.pathMax + 1) })).toBe(false);
    expect(accepts("test.run", { path: "", testNamePattern: s(b.patternMax) })).toBe(true);
    expect(accepts("test.run", { path: "", testNamePattern: s(b.patternMax + 1) })).toBe(false);
    expect(accepts("test.run", { path: "", timeoutMs: b.timeoutMs.min })).toBe(true);
    expect(accepts("test.run", { path: "", timeoutMs: b.timeoutMs.min - 1 })).toBe(false);
    expect(accepts("test.run", { path: "", timeoutMs: b.timeoutMs.max })).toBe(true);
    expect(accepts("test.run", { path: "", timeoutMs: b.timeoutMs.max + 1 })).toBe(false);
  });

  it("file.write : sous-chemin et contenu à la borne exacte", () => {
    const b = BOUNDS.fileWrite;
    expect(accepts("file.write", { subpath: s(b.subpathMax), content: "a", createOnly: true })).toBe(true);
    expect(accepts("file.write", { subpath: s(b.subpathMax + 1), content: "a", createOnly: true })).toBe(false);
    expect(accepts("file.write", { subpath: s(b.subpathMin - 1), content: "a", createOnly: true })).toBe(false);
    expect(accepts("file.write", { subpath: "notes/a.txt", content: s(b.contentMax), createOnly: false })).toBe(true);
    expect(accepts("file.write", { subpath: "notes/a.txt", content: s(b.contentMax + 1), createOnly: false })).toBe(false);
  });

  it("project.analyze : cible et maxEntries bornés comme le serveur", () => {
    const b = BOUNDS.projectAnalyze;
    expect(accepts("project.analyze", { subpath: s(b.subpathMax) })).toBe(true);
    expect(accepts("project.analyze", { subpath: s(b.subpathMax + 1) })).toBe(false);
    expect(accepts("project.analyze", { subpath: "", maxEntries: b.maxEntries.min })).toBe(true);
    expect(accepts("project.analyze", { subpath: "", maxEntries: b.maxEntries.min - 1 })).toBe(false);
    expect(accepts("project.analyze", { subpath: "", maxEntries: b.maxEntries.max })).toBe(true);
    expect(accepts("project.analyze", { subpath: "", maxEntries: b.maxEntries.max + 1 })).toBe(false);
  });

  it("code.analyze : cible et profondeur bornées comme le serveur", () => {
    const b = BOUNDS.codeAnalyze;
    expect(accepts("code.analyze", { subpath: s(b.subpathMin) })).toBe(true);
    expect(accepts("code.analyze", { subpath: s(b.subpathMin - 1) })).toBe(false);
    expect(accepts("code.analyze", { subpath: s(b.subpathMax) })).toBe(true);
    expect(accepts("code.analyze", { subpath: s(b.subpathMax + 1) })).toBe(false);
    expect(accepts("code.analyze", { subpath: "src", maxDepth: b.maxDepth.min })).toBe(true);
    expect(accepts("code.analyze", { subpath: "src", maxDepth: b.maxDepth.min - 1 })).toBe(false);
    expect(accepts("code.analyze", { subpath: "src", maxDepth: b.maxDepth.max })).toBe(true);
    expect(accepts("code.analyze", { subpath: "src", maxDepth: b.maxDepth.max + 1 })).toBe(false);
    expect(accepts("code.analyze", { subpath: "src", analysis: "mystère" })).toBe(false);
  });

  it("system.info n'accepte AUCUN argument — le shell envoie {} et rien d'autre", () => {
    expect(accepts("system.info", {})).toBe(true);
    expect(accepts("system.info", { all: true })).toBe(false);
  });
});
