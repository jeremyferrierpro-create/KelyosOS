/**
 * `specs/032` T014 — les bornes sont **lues à la source** et vérifiées **avant dispatch**.
 *
 * La preuve la plus importante de ce fichier est l'**identité** des bornes : le module ne recopie pas 200 / 500 000,
 * il lit `BOUNDS.fileWrite` de `src/lib/devtools/limits.ts`. Si la source bouge, ce test suit — et s'il ne suivait
 * pas, il serait rouge.
 */
import { describe, expect, it } from "vitest";

import { BOUNDS } from "@/lib/devtools/limits";

import { FILE_WRITE_BOUNDS, FORBIDDEN_PREFIXES, checkExportBounds, confinementWarning } from "./bounds";

describe("032 T014 — bornes lues de devtools/limits.ts, vérifiées avant dispatch", () => {
  it("les bornes sont IDENTIQUES à la source (aucune recopie, aucune seconde vérité)", () => {
    expect(FILE_WRITE_BOUNDS.subpathMax).toBe(BOUNDS.fileWrite.subpathMax);
    expect(FILE_WRITE_BOUNDS.subpathMin).toBe(BOUNDS.fileWrite.subpathMin);
    expect(FILE_WRITE_BOUNDS.contentMax).toBe(BOUNDS.fileWrite.contentMax);
    expect(FILE_WRITE_BOUNDS.subpathMax).toBe(200);
    expect(FILE_WRITE_BOUNDS.contentMax).toBe(500_000);
  });

  it("accepte une demande dans les bornes", () => {
    expect(checkExportBounds({ subpath: "src/app/maquette/page.tsx", content: "export default function A(){}" })).toEqual({
      ok: true,
    });
  });

  it("refuse un sous-chemin vide, en nommant l'objet et l'attendu", () => {
    const r = checkExportBounds({ subpath: "", content: "x" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.subject).toBe("subpath");
    expect(r.message).toContain("vide");
  });

  it("refuse un sous-chemin hors borne, avec la MESURE dans le message", () => {
    const r = checkExportBounds({ subpath: "a".repeat(201), content: "x" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.message).toContain("201");
    expect(r.message).toContain("200");
  });

  it("refuse un contenu vide : l'outil refuse un contenu vide, la borne basse est 1", () => {
    const r = checkExportBounds({ subpath: "a.tsx", content: "" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.subject).toBe("content");
    expect(r.message).toContain("vide");
  });

  it("refuse un contenu hors borne, avec la MESURE dans le message", () => {
    const r = checkExportBounds({ subpath: "a.tsx", content: "x".repeat(500_001) });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.message).toContain("500001");
    expect(r.message).toContain("500000");
  });

  it("refuse un chemin absolu, une remontée, node_modules et .git — sans appeler l'outil", () => {
    const cas = ["/etc/passwd", "../secret.tsx", "node_modules/x/index.ts", ".git/config"];
    for (const subpath of cas) {
      const r = checkExportBounds({ subpath, content: "x" });
      expect(r.ok, subpath).toBe(false);
      if (r.ok) continue;
      expect(r.message, subpath).toContain("refusé");
    }
    expect(FORBIDDEN_PREFIXES).toHaveLength(4);
  });

  it("le confinement est DIT avant l'appel : la même règle, en une phrase lisible", () => {
    expect(confinementWarning("src/page.tsx")).toBeNull();
    expect(confinementWarning("/abs.tsx")).toContain("absolu");
    expect(confinementWarning("../x.tsx")).toContain("remontée");
    expect(confinementWarning("node_modules/x")).toContain("node_modules/");
    expect(confinementWarning(".git/config")).toContain(".git/");
  });

  it("un sous-chemin exactement à la borne est accepté (borne inclusive, comme le schéma serveur)", () => {
    expect(checkExportBounds({ subpath: "a".repeat(200), content: "x" }).ok).toBe(true);
    expect(checkExportBounds({ subpath: "a.tsx", content: "x".repeat(500_000) }).ok).toBe(true);
  });
});
