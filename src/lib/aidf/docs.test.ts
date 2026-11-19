import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  applyAidfDocWrite,
  composeAidfDoc,
  isAidfDocName,
  listAidfDocs,
  readAidfDoc,
  setFrontmatterField,
  splitAidfFrontmatter,
  type AidfFsPaths,
} from "./docs";

const DOC = `---
doc: TESTDOC
status: DRAFT
version: 0.1.0
updated: 2026-01-01
---

# Corps de test

Ancienne ligne.
`;

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), "aidf-docs-"));
  const docsDir = path.join(root, "docs");
  const logsDir = path.join(root, "logs");
  mkdirSync(docsDir, { recursive: true });
  mkdirSync(logsDir, { recursive: true });
  writeFileSync(path.join(docsDir, "TESTDOC.md"), DOC, "utf8");
  writeFileSync(path.join(docsDir, "OTHER.md"), "---\ndoc: OTHER\nstatus: VALIDATED\n---\n\n# Autre\n", "utf8");
  const configPath = path.join(root, "config.json");
  writeFileSync(configPath, JSON.stringify({
    documents: {
      TESTDOC: { status: "DRAFT", validatedBy: null, validatedAt: null, note: "" },
      OTHER: { status: "VALIDATED", validatedBy: "jerem", validatedAt: "2026-01-01T00:00:00Z", note: "" },
    },
  }, null, 2), "utf8");
  const paths: AidfFsPaths = { docsDir, configPath, logPath: path.join(logsDir, "writes.jsonl") };
  return { root, paths };
}

const cleanups: string[] = [];
afterEach(() => { while (cleanups.length) rmSync(cleanups.pop()!, { recursive: true, force: true }); });

describe("front-matter AIDF (sous-ensemble YAML plat)", () => {
  it("split préserve corps et champs dans l'ordre", () => {
    const { fm, body } = splitAidfFrontmatter(DOC);
    expect(fm?.fields.map((f) => f.key)).toEqual(["doc", "status", "version", "updated"]);
    expect(body).toContain("Ancienne ligne.");
  });

  it("setFrontmatterField remplace et insère", () => {
    const { fm } = splitAidfFrontmatter(DOC);
    const next = setFrontmatterField(fm!, "status", "VALIDATED");
    const again = setFrontmatterField(next, "validated_by", "jerem");
    const { fm: reparsed } = splitAidfFrontmatter(composeAidfDoc(again, "corps"));
    expect(reparsed?.fields.find((f) => f.key === "status")?.value).toBe("VALIDATED");
    expect(reparsed?.fields.find((f) => f.key === "validated_by")?.value).toBe("jerem");
  });
});

describe("isAidfDocName / lecture bornée", () => {
  it("accepte les documents enregistrés, refuse le reste", () => {
    const { root, paths } = fixture(); cleanups.push(root);
    expect(isAidfDocName("TESTDOC", paths.configPath)).toBe(true);
    expect(isAidfDocName("testdoc", paths.configPath)).toBe(false); // clé sensible à la casse
    expect(isAidfDocName("../etc", paths.configPath)).toBe(false);
    expect(isAidfDocName("INEXISTANT", paths.configPath)).toBe(false);
  });

  it("readAidfDoc lit le contenu, listAidfDocs énumère le registre", () => {
    const { root, paths } = fixture(); cleanups.push(root);
    const doc = readAidfDoc("TESTDOC", paths);
    expect(doc?.status).toBe("DRAFT");
    expect(doc?.content).toContain("Ancienne ligne.");
    const list = listAidfDocs(paths);
    expect(list.map((d) => d.doc).sort()).toEqual(["OTHER", "TESTDOC"]);
  });
});

describe("applyAidfDocWrite — écriture gouvernée (mécanique)", () => {
  it("remplace le corps en préservant le front-matter", () => {
    const { root, paths } = fixture(); cleanups.push(root);
    const r = applyAidfDocWrite({ doc: "TESTDOC", body: "# Nouveau corps\n" }, paths);
    expect(r.ok).toBe(true);
    const after = readFileSync(path.join(paths.docsDir, "TESTDOC.md"), "utf8");
    expect(after).toContain("status: DRAFT");
    expect(after).toContain("# Nouveau corps");
    expect(after).not.toContain("Ancienne ligne.");
    // audit JSONL
    const log = readFileSync(paths.logPath, "utf8");
    expect(log).toContain('"kind":"aidf_doc_write"');
    expect(log).toContain('"doc":"TESTDOC"');
  });

  it("transition de statut : front-matter + config.json miroir", () => {
    const { root, paths } = fixture(); cleanups.push(root);
    const r = applyAidfDocWrite({ doc: "TESTDOC", body: "corps", status: "VALIDATED", validatedBy: "jerem", note: "relu" }, paths);
    expect(r.ok).toBe(true);
    const after = readFileSync(path.join(paths.docsDir, "TESTDOC.md"), "utf8");
    expect(after).toContain("status: VALIDATED");
    expect(after).toContain("validated_by: jerem");
    const config = JSON.parse(readFileSync(paths.configPath, "utf8"));
    expect(config.documents.TESTDOC.status).toBe("VALIDATED");
    expect(config.documents.TESTDOC.validatedBy).toBe("jerem");
    expect(config.documents.TESTDOC.note).toBe("relu");
    expect(config.documents.OTHER.status).toBe("VALIDATED"); // inchangé
  });

  it("VALIDATED sans validatedBy → refus (comptabilité humaine)", () => {
    const { root, paths } = fixture(); cleanups.push(root);
    const r = applyAidfDocWrite({ doc: "TESTDOC", body: "corps", status: "VALIDATED" }, paths);
    expect(r.ok).toBe(false);
    expect(readFileSync(path.join(paths.docsDir, "TESTDOC.md"), "utf8")).toContain("Ancienne ligne.");
  });

  it("refus : doc inconnu, corps vide, fichier sans front-matter", () => {
    const { root, paths } = fixture(); cleanups.push(root);
    expect(applyAidfDocWrite({ doc: "NOPE", body: "x" }, paths).ok).toBe(false);
    expect(applyAidfDocWrite({ doc: "TESTDOC", body: "   " }, paths).ok).toBe(false);
    writeFileSync(path.join(paths.docsDir, "OTHER.md"), "# pas de front-matter\n", "utf8");
    const r = applyAidfDocWrite({ doc: "OTHER", body: "corps" }, paths);
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.reason).toContain("front-matter");
  });
});
