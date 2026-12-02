import { describe, expect, it } from "vitest";

import { checkCodeCoherence, extractImports, codeCheckMarkdown } from "./code-check";

const deps = ["next", "react", "react-dom", "drizzle-orm", "zod", "tailwindcss"];

describe("code-check (spec 081)", () => {
  it("extractImports : statiques + dynamiques, commentaires ignorés", () => {
    const src = `// import fake from "x"\nimport A from "./a";\nexport { B } from "@/lib/b";\nconst c = import("./lazy");\n/* import D from "y" */`;
    expect(extractImports(src)).toEqual(["./a", "@/lib/b", "./lazy"]);
  });

  it("projet cohérent → ok, pas d'orphelin pour points d'entrée", () => {
    const files = [
      { path: "src/app/page.tsx", content: 'import S from "@/components/SiteSections";\nexport default function P(){return <S/>}' },
      { path: "src/components/SiteSections.tsx", content: 'import { SITE_CONTENT } from "@/lib/site-content";\nexport default function S(){return null}' },
      { path: "src/lib/site-content.ts", content: "export const SITE_CONTENT = {};" },
      { path: "src/app/layout.tsx", content: 'import "./globals.css";\nexport default function L(){return null}' },
      { path: "src/app/globals.css", content: "@import \"tailwindcss\";" },
      { path: "package.json", content: "{}" },
    ];
    const r = checkCodeCoherence(files, deps);
    expect(r.ok).toBe(true);
    expect(r.missingImports).toEqual([]);
    expect(r.unknownPackages).toEqual([]);
    expect(r.orphanFiles).toEqual([]);
  });

  it("import relatif manquant → missingImports", () => {
    const files = [{ path: "src/app/page.tsx", content: 'import X from "./inexistant";' }];
    const r = checkCodeCoherence(files, deps);
    expect(r.ok).toBe(false);
    expect(r.missingImports).toContainEqual({ file: "src/app/page.tsx", specifier: "./inexistant" });
  });

  it("package hors deps → unknownPackages", () => {
    const files = [{ path: "src/app/page.tsx", content: 'import confetti from "canvas-confetti";' }];
    const r = checkCodeCoherence(files, deps);
    expect(r.unknownPackages).toContainEqual({ file: "src/app/page.tsx", specifier: "canvas-confetti" });
  });

  it("fichier non importé hors entrée → orphelin ; ui/index.ts non orphelin si importé", () => {
    const files = [
      { path: "src/app/page.tsx", content: 'import { Button } from "@/components/ui";' },
      { path: "src/components/ui/index.ts", content: 'export { Button } from "./button";' },
      { path: "src/components/ui/button.tsx", content: "export function Button(){return null}" },
      { path: "src/components/Perdu.tsx", content: "export function Perdu(){return null}" },
      { path: "src/app/layout.tsx", content: "export default function L(){return null}" },
    ];
    const r = checkCodeCoherence(files, deps);
    expect(r.orphanFiles).toContain("src/components/Perdu.tsx");
    expect(r.orphanFiles).not.toContain("src/components/ui/button.tsx");
    expect(r.orphanFiles).not.toContain("src/app/page.tsx");
  });

  it("codeCheckMarkdown : checks nommés et mesurés", () => {
    const r = checkCodeCoherence([{ path: "src/app/page.tsx", content: 'import X from "./nope";' }], deps);
    const md = codeCheckMarkdown(r);
    expect(md).toContain("## Cohérence code");
    expect(md).toContain("imports résolus");
    expect(md).toContain("./nope");
  });
});
