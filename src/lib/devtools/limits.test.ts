/**
 * Feature 020 (P055) — T015 : tests des bornes du shell (module PUR).
 *
 * Chaque assertion est lue en face du schéma serveur correspondant ; la parité
 * elle-même est verrouillée séparément (`limits.parity.test.ts`, T018).
 */
import { describe, expect, it } from "vitest";
import { BOUNDS, checkInt, checkRelativePath, checkText } from "./limits";

describe("devtools/limits — chemins", () => {
  it("accepte un chemin relatif simple", () => {
    expect(checkRelativePath("src/lib/devtools", { label: "t", max: 200 })).toEqual({
      ok: true,
      value: "src/lib/devtools",
    });
  });

  it("refuse un chemin absolu POSIX, Windows et UNC", () => {
    for (const p of ["/etc/passwd", "C:\\Windows\\system32", "D:/ALL_JARVIS", "\\\\serveur\\partage"]) {
      const r = checkRelativePath(p, { label: "t", min: 1, max: 200 });
      expect(r.ok, p).toBe(false);
      expect((r as { reason: string }).reason, p).toBe("absolu");
    }
  });

  it("refuse une remontée hors périmètre (« .. »), y compris en milieu de chemin", () => {
    for (const p of ["../secret", "src/../../secret", "a/b/../../../x"]) {
      const r = checkRelativePath(p, { label: "t", min: 1, max: 200 });
      expect(r.ok, p).toBe(false);
      expect((r as { reason: string }).reason, p).toBe("hors_perimetre");
    }
  });

  it("refuse au-delà de la borne de longueur, avec la borne énoncée dans le motif", () => {
    const long = "a".repeat(BOUNDS.fileWrite.subpathMax + 1);
    const r = checkRelativePath(long, { label: "write", min: 1, max: BOUNDS.fileWrite.subpathMax });
    expect(r.ok).toBe(false);
    expect((r as { message: string }).message).toContain(`borne serveur ${BOUNDS.fileWrite.subpathMax}`);
  });

  it("une cible vide est licite quand le serveur a un .default(\"\") (test.run) et refusée sinon (file.write)", () => {
    expect(checkRelativePath("  ", { label: "test", max: 200 })).toEqual({ ok: true, value: "" });
    const r = checkRelativePath("", { label: "write", min: 1, max: 200 });
    expect(r.ok).toBe(false);
    expect((r as { reason: string }).reason).toBe("vide");
  });
});

describe("devtools/limits — textes et entiers", () => {
  it("borne le code à la fenêtre serveur de code.execute", () => {
    expect(checkText("x", { label: "js", min: 1, max: BOUNDS.codeExecute.codeMax }).ok).toBe(true);
    const tooBig = checkText("x".repeat(BOUNDS.codeExecute.codeMax + 1), {
      label: "js",
      min: 1,
      max: BOUNDS.codeExecute.codeMax,
    });
    expect(tooBig.ok).toBe(false);
    expect((tooBig as { reason: string }).reason).toBe("trop_long");
  });

  it("refuse un non-entier plutôt que de le arrondir silencieusement", () => {
    for (const bad of ["12.5", "abc", "", "  ", "1e3"]) {
      const r = checkInt(bad, { label: "--depth", bound: BOUNDS.codeAnalyze.maxDepth });
      expect(r.ok, bad).toBe(false);
      expect((r as { reason: string }).reason, bad).toBe("nombre_hors_borne");
    }
  });

  it("refuse hors fenêtre et accepte les bornes exactes", () => {
    const b = BOUNDS.codeAnalyze.maxDepth;
    expect(checkInt(String(b.min), { label: "d", bound: b }).ok).toBe(true);
    expect(checkInt(String(b.max), { label: "d", bound: b }).ok).toBe(true);
    expect(checkInt(String(b.max + 1), { label: "d", bound: b }).ok).toBe(false);
    expect(checkInt("0", { label: "d", bound: b }).ok).toBe(false);
    expect(checkInt("-1", { label: "d", bound: b }).ok).toBe(false);
  });
});
