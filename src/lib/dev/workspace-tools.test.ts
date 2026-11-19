import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveWithin, listDir, readTextFile, dbSchema, sandboxEval, composeFiles } from "./workspace-tools";

let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "kelyos-dev-"));
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "node_modules", "pkg"), { recursive: true });
  writeFileSync(join(root, "src", "a.sql"), "CREATE TABLE clients (id int, nom text);\nCREATE TABLE IF NOT EXISTS projets (id uuid);\n");
  writeFileSync(join(root, "README.md"), "# test");
  writeFileSync(join(root, "node_modules", "pkg", "x.js"), "x");
  writeFileSync(join(root, "compose.yml"), "services: {}\n");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("resolveWithin", () => {
  it("accepte les sous-chemins relatifs", () => {
    expect(resolveWithin(root, "src")).toBeTruthy();
    expect(resolveWithin(root, "")).toBeTruthy();
  });
  it("refuse traversées et absolus", () => {
    expect(resolveWithin(root, "../etc")).toBeNull();
    expect(resolveWithin(root, "a/../../b")).toBeNull();
    expect(resolveWithin(root, "C:\\Windows")).toBeNull();
  });
});

describe("listDir / readTextFile", () => {
  it("liste en excluant node_modules", () => {
    const d = listDir(root, "");
    expect(d.ok).toBe(true);
    expect(d.entries!.map((e) => e.name)).not.toContain("node_modules");
    expect(d.entries!.some((e) => e.name === "src")).toBe(true);
  });
  it("lit un fichier borné", () => {
    const f = readTextFile(root, "README.md");
    expect(f.ok).toBe(true);
    expect(f.content).toContain("# test");
  });
  it("refuse la traversée", () => {
    expect(readTextFile(root, "../secret").ok).toBe(false);
    expect(listDir(root, "..").ok).toBe(false);
  });
});

describe("dbSchema", () => {
  it("trouve les tables dans les .sql", () => {
    const s = dbSchema(root);
    expect(s.ok).toBe(true);
    const names = s.tables.map((t) => t.table);
    expect(names).toContain("clients");
    expect(names).toContain("projets");
  });
});

describe("composeFiles", () => {
  it("détecte compose.yml", () => {
    expect(composeFiles(root)).toContain("compose.yml");
  });
});

describe("sandboxEval", () => {
  it("évalue en vm sans fs", () => {
    const r = sandboxEval("console.log(6*7); 40+2");
    expect(r.ok).toBe(true);
    expect(r.output).toContain("42");
    expect(r.result).toBe("42");
  });
  it("refuse l'accès fs", () => {
    const r = sandboxEval("require('fs')");
    expect(r.ok).toBe(false);
  });
  it("timeout strict", () => {
    const r = sandboxEval("while(true){}", 200);
    expect(r.ok).toBe(false);
  });
});
