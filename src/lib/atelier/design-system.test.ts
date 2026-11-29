import { describe, expect, it } from "vitest";

import { designSystemFiles, designReportDoc, UI_COMPONENTS, type DesignSystemPlan } from "./design-system";
import { resolveTokens } from "./design-tokens";
import type { Brief } from "./brief";

const brief: Brief = {
  idea: "Application de gestion pour une salle de sport associative",
  domain: "sport",
  style: "sobre professionnel",
  colors: "#112233 et #445566",
  goal: "Gérer les réservations",
  constraints: "",
};

const plan = (): DesignSystemPlan => ({
  tokens: resolveTokens(brief, null)!,
  screens: [
    { slug: "dashboard-membre", title: "Dashboard membre" },
    { slug: "planning", title: "Planning" },
  ],
  model: null,
});

const project = { name: "FitBook", slug: "fitbook" };

function file(files: ReturnType<typeof designSystemFiles>, path: string) {
  const f = files.find((x) => x.path === path);
  expect(f, `fichier ${path}`).toBeDefined();
  return f!;
}

describe("design-system (spec 080)", () => {
  it("globals.css : @theme avec tokens concrets, non vide", () => {
    const css = file(designSystemFiles(plan(), project), "src/app/globals.css").content;
    expect(css).toContain("@theme");
    expect(css).toContain("--color-primary: #112233");
    expect(css).toContain("--color-surface:");
    expect(css).toContain("--radius-md:");
    expect(css).toContain("paletteSource=brief-hex");
  });

  it("composants ui : états réels (hover/focus/disabled/error/loading)", () => {
    const files = designSystemFiles(plan(), project);
    const btn = file(files, "src/components/ui/button.tsx").content;
    expect(btn).toContain("hover:bg-primary-hover");
    expect(btn).toContain("focus-visible:outline-primary");
    expect(btn).toContain("disabled:opacity-50");
    expect(btn).toContain("loading");
    const input = file(files, "src/components/ui/input.tsx").content;
    expect(input).toContain("border-danger");
    expect(input).toContain("aria-invalid");
    for (const c of UI_COMPONENTS) {
      expect(files.some((f) => f.path === `src/components/ui/${c}.tsx`)).toBe(true);
    }
    expect(file(files, "src/components/ui/index.ts").content).toContain('export { Button }');
  });

  it("pages : une par écran CDC + page vitrine + scaffold", () => {
    const files = designSystemFiles(plan(), project);
    expect(files.some((f) => f.path === "src/app/dashboard-membre/page.tsx")).toBe(true);
    expect(files.some((f) => f.path === "src/app/planning/page.tsx")).toBe(true);
    const page = file(files, "src/app/dashboard-membre/page.tsx").content;
    expect(page).toContain('title={"Dashboard membre"}');
    expect(page).toContain('screen={"dashboard-membre"}');
    expect(file(files, "src/components/ScreenScaffold.tsx").content).toContain("contenu à implémenter");
    const vitrine = file(files, "src/components/SiteSections.tsx").content;
    expect(vitrine).toContain("text-ink-muted");
    expect(vitrine).toContain("hoverable");
  });

  it("zéro écran → pas de pages parasites", () => {
    const files = designSystemFiles({ ...plan(), screens: [] }, project);
    expect(files.filter((f) => /src\/app\/[^/]+\/page\.tsx$/.test(f.path) && !f.path.startsWith("src/app/api"))).toHaveLength(0);
  });

  it("designReportDoc : provenance complète", () => {
    const doc = designReportDoc(plan(), project, "2026-11-29T00:00:00Z");
    expect(doc.path).toBe("docs/design-system.md");
    expect(doc.body).toContain("brief-hex");
    expect(doc.body).toContain("dashboard-membre");
    expect(doc.provenance.paletteSource).toBe("brief-hex");
    expect(doc.provenance.screens).toBe(2);
  });
});
