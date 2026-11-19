/**
 * Spec 060 / T050 — garde-fou de l'ordre des calques du bureau (FR-022).
 *
 * Le wallpaper ne doit JAMAIS disparaître sous les autres calques :
 *  - `Wallpaper` est le PREMIER calque plein écran de `Desktop` ;
 *  - sa racine porte `-z-10` (sous tout le chrome) ;
 *  - le canvas orbe (`KelyosOrb` → public/orb/orb.js) est TRANSPARENT :
 *    `alpha:true` au renderer + clear alpha 0 — sinon il repeint le bureau
 *    d'une couleur opaque (cause racine mesurée le 14/11).
 *
 * Test statique (lecture source) — même patron que les gardes du dépôt :
 * il bloque la régression au commit, pas au rendu.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const desktop = readFileSync(path.join(ROOT, "src/components/os/Desktop.tsx"), "utf8");
const wallpaper = readFileSync(path.join(ROOT, "src/components/os/Wallpaper.tsx"), "utf8");
const orbJs = readFileSync(path.join(ROOT, "public/orb/orb.js"), "utf8");

describe("T050 — ordre des calques bureau", () => {
  it("Wallpaper est rendu AVANT KelyosOrb dans Desktop", () => {
    const iWp = desktop.indexOf("<Wallpaper");
    const iOrb = desktop.indexOf("<KelyosOrb");
    expect(iWp).toBeGreaterThan(-1);
    expect(iOrb).toBeGreaterThan(-1);
    expect(iWp).toBeLessThan(iOrb);
  });

  it("la racine Wallpaper est sous tout le chrome (-z-10)", () => {
    expect(wallpaper).toContain("-z-10");
  });

  it("le renderer orbe est transparent (alpha:true + clear alpha 0)", () => {
    expect(orbJs).toMatch(/WebGLRenderer\(\{[^}]*alpha:\s*true/);
    expect(orbJs).toMatch(/setClearColor\([^,]+,\s*0\s*\)/);
  });

  it("le Boot est conditionné à !booted et le bureau au booted", () => {
    expect(desktop).toContain("!booted && <Boot");
    expect(desktop).toContain("booted && (");
  });
});
