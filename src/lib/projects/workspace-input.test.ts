/**
 * Feature 039 (C-118) — T009 : tests du module PUR de validation d'entrée d'atelier.
 * Aucune I/O, aucun disque, aucun `process.cwd()` : la règle est vérifiée sur ses refus nommés.
 */
import { describe, it, expect } from "vitest";
import {
  validateWorkspaceFolderName,
  parseProvisionBody,
  WorkspaceProvisionInputSchema,
  WORKSPACE_FOLDER_MAX,
} from "./workspace-input";

describe("validateWorkspaceFolderName — nominal", () => {
  it("accepte un segment unique et en retire les espaces de bord", () => {
    expect(validateWorkspaceFolderName("  projet-alpha  ")).toEqual({ ok: true, folderName: "projet-alpha" });
    expect(validateWorkspaceFolderName("mon atelier 2026")).toEqual({ ok: true, folderName: "mon atelier 2026" });
  });
  it("accepte un nom en point caché non réservé (.config) — ce n'est pas une traversée", () => {
    expect(validateWorkspaceFolderName(".config").ok).toBe(true);
  });
});

describe("validateWorkspaceFolderName — refus nommés (un par un, FR-005)", () => {
  it("non-string / vide / espaces seuls → folder_name_missing", () => {
    expect(validateWorkspaceFolderName(undefined)).toEqual({ ok: false, refusal: "folder_name_missing" });
    expect(validateWorkspaceFolderName(null)).toEqual({ ok: false, refusal: "folder_name_missing" });
    expect(validateWorkspaceFolderName(12345)).toEqual({ ok: false, refusal: "folder_name_missing" });
    expect(validateWorkspaceFolderName({})).toEqual({ ok: false, refusal: "folder_name_missing" });
    expect(validateWorkspaceFolderName("")).toEqual({ ok: false, refusal: "folder_name_missing" });
    expect(validateWorkspaceFolderName("   ")).toEqual({ ok: false, refusal: "folder_name_missing" });
  });
  it("chemin absolu (Windows ou POSIX) → folder_name_absolute", () => {
    expect(validateWorkspaceFolderName("C:\\atelier\\x")).toEqual({ ok: false, refusal: "folder_name_absolute" });
    expect(validateWorkspaceFolderName("/srv/atelier")).toEqual({ ok: false, refusal: "folder_name_absolute" });
  });
  it("séparateur ou `.`/`..` → folder_name_traversal", () => {
    expect(validateWorkspaceFolderName("a/b")).toEqual({ ok: false, refusal: "folder_name_traversal" });
    expect(validateWorkspaceFolderName("a\\b")).toEqual({ ok: false, refusal: "folder_name_traversal" });
    expect(validateWorkspaceFolderName(".")).toEqual({ ok: false, refusal: "folder_name_traversal" });
    expect(validateWorkspaceFolderName("..")).toEqual({ ok: false, refusal: "folder_name_traversal" });
  });
  it("segment réservé (node_modules, .git), insensible à la casse → folder_name_reserved", () => {
    expect(validateWorkspaceFolderName("node_modules")).toEqual({ ok: false, refusal: "folder_name_reserved" });
    expect(validateWorkspaceFolderName("NODE_MODULES")).toEqual({ ok: false, refusal: "folder_name_reserved" });
    expect(validateWorkspaceFolderName(".git")).toEqual({ ok: false, refusal: "folder_name_reserved" });
  });
  it("caractère illégal ou trop long → folder_name_invalid", () => {
    expect(validateWorkspaceFolderName('a:b')).toEqual({ ok: false, refusal: "folder_name_invalid" });
    expect(validateWorkspaceFolderName("a*b")).toEqual({ ok: false, refusal: "folder_name_invalid" });
    expect(validateWorkspaceFolderName("a\u0000b")).toEqual({ ok: false, refusal: "folder_name_invalid" });
    expect(validateWorkspaceFolderName("x".repeat(WORKSPACE_FOLDER_MAX + 1))).toEqual({
      ok: false,
      refusal: "folder_name_invalid",
    });
  });
});

describe("parseProvisionBody — extraction fail-fermée du corps", () => {
  it("corps non-objet / table / null → folder_name_missing", () => {
    expect(parseProvisionBody(null)).toEqual({ ok: false, refusal: "folder_name_missing" });
    expect(parseProvisionBody([])).toEqual({ ok: false, refusal: "folder_name_missing" });
    expect(parseProvisionBody("chaine")).toEqual({ ok: false, refusal: "folder_name_missing" });
  });
  it("lit `folderName` et délègue à la règle pure", () => {
    expect(parseProvisionBody({ folderName: "  bon  " })).toEqual({ ok: true, folderName: "bon" });
    expect(parseProvisionBody({ folderName: "../sortie" })).toEqual({ ok: false, refusal: "folder_name_traversal" });
    expect(parseProvisionBody({})).toEqual({ ok: false, refusal: "folder_name_missing" });
  });
});

describe("WorkspaceProvisionInputSchema — garde zod alignée sur la règle pure", () => {
  it("refuse un dossier invalide, accepte un dossier valide", () => {
    expect(WorkspaceProvisionInputSchema.safeParse({ folderName: "node_modules" }).success).toBe(false);
    expect(WorkspaceProvisionInputSchema.safeParse({ folderName: "atelier-client" }).success).toBe(true);
  });
});
