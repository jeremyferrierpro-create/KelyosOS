/**
 * specs/069 T030 — templates DÉTERMINISTES du scaffold projet.
 *
 * D-2 (research) : la structure ne se génère pas, le contenu si.
 * Ces fichiers sont des gabarits statiques paramétrés par le projet
 * (nom, slug) — aucun LLM, donc aucune surprise syntaxique : le
 * `npm run build` du projet extrait doit passer (T035).
 *
 * Chaque contenu est écrit via `upsertFile` → scan anti-secret T028
 * et bornes MAX_FILE_CHARS/MAX_PROJECT_FILES déjà en place.
 */
export interface ScaffoldFile {
  path: string;
  lang: string;
  generatedBy: "scaffold" | "template" | "llm:converse";
  content: string;
}

/** Le scaffold n'a besoin que du nom d'affichage et du slug. */
export interface ScaffoldProject {
  name: string;
  slug: string;
}

const NPM_NEXT = "16.2.6";
const NPM_REACT = "19.2.4";

function packageJson(project: ScaffoldProject): string {
  return `${JSON.stringify(
    {
      name: project.slug.slice(0, 60) || "projet-atelier",
      version: "0.1.0",
      private: true,
      scripts: {
        dev: "next dev",
        build: "next build",
        start: "next start",
        typecheck: "tsc --noEmit",
        test: "vitest run",
      },
      dependencies: {
        next: NPM_NEXT,
        react: NPM_REACT,
        "react-dom": NPM_REACT,
        "drizzle-orm": "^0.45.4",
        zod: "^4.6.7",
      },
      devDependencies: {
        typescript: "^5",
        "@types/node": "^24",
        "@types/react": "^19",
        "@types/react-dom": "^19",
        tailwindcss: "^4",
        "@tailwindcss/postcss": "^4",
        postcss: "^8",
        vitest: "^4.1.7",
      },
    },
    null,
    2,
  )}\n`;
}

const NEXT_CONFIG = `import type { NextConfig } from "next";

const nextConfig: NextConfig = {};

export default nextConfig;
`;

const TSCONFIG = `${JSON.stringify(
  {
    compilerOptions: {
      target: "ES2022",
      lib: ["dom", "dom.iterable", "esnext"],
      allowJs: true,
      skipLibCheck: true,
      strict: true,
      noEmit: true,
      esModuleInterop: true,
      module: "esnext",
      moduleResolution: "bundler",
      resolveJsonModule: true,
      isolatedModules: true,
      jsx: "react-jsx",
      incremental: true,
      plugins: [{ name: "next" }],
      paths: { "@/*": ["./src/*"] },
    },
    include: ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
    exclude: ["node_modules"],
  },
  null,
  2,
)}\n`;

const POSTCSS_CONFIG = `export default { plugins: { "@tailwindcss/postcss": {} } };
`;

const NEXT_ENV = `/// <reference types="next" />
/// <reference types="next/image-types/global" />
/// <reference path="./.next/types/routes.d.ts" />
`;

/** `.env.example` : documentation des variables, JAMAIS de valeur réelle. */
const ENV_EXAMPLE = `# Variables d'environnement attendues par le projet généré.
# Ce fichier est un GABARIT : aucune valeur réelle ne doit y figurer.
#
# DATABASE_URL=          # connexion PostgreSQL du projet (ex. Neon)
# NEXT_PUBLIC_SITE_URL=  # URL publique du site une fois déployé
`;

const GLOBALS_CSS = `@import "tailwindcss";
`;

const LAYOUT_TSX = `import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SITE_CONTENT } from "@/lib/site-content";
import "./globals.css";

export const metadata: Metadata = {
  title: SITE_CONTENT.title,
  description: SITE_CONTENT.tagline,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <body className="min-h-screen bg-neutral-50 text-neutral-900 antialiased">
        {children}
      </body>
    </html>
  );
}
`;

const HEALTH_ROUTE = `export function GET() {
  return Response.json({ ok: true, service: "health" });
}
`;

const LEAD_ROUTE = `export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: "corps JSON invalide" }, { status: 400 });
  }
  const b = body as Record<string, unknown>;
  const name = typeof b.name === "string" ? b.name.trim() : "";
  const email = typeof b.email === "string" ? b.email.trim() : "";
  const message = typeof b.message === "string" ? b.message.trim() : "";
  if (!name || !email.includes("@") || !message) {
    return Response.json({ ok: false, error: "champs invalides" }, { status: 422 });
  }
  // Point d'intégration : brancher ici sur la base du projet généré
  // (voir drizzle/0001_init.sql et src/db/schema.ts).
  return Response.json({ ok: true }, { status: 202 });
}
`;

/** Fichiers purement structurels — indépendants du contenu métier. */
export function scaffoldFiles(project: ScaffoldProject): ScaffoldFile[] {
  const readme = [
    `# ${project.name}`,
    "",
    `Projet généré par l'Atelier KelyOS le ${new Date().toISOString().slice(0, 10)}.`,
    "Stack : Next.js + TypeScript + Tailwind (défaut `nextjs-ts-tailwind`, voir docs/plan-stack.md).",
    "",
    "## Démarrage",
    "",
    "```bash",
    "npm install",
    "npm run dev",
    "```",
    "",
    "## Scripts",
    "",
    "- `npm run dev` — serveur de développement",
    "- `npm run build` — build de production",
    "- `npm run start` — serveur de production",
    "- `npm run typecheck` — vérification TypeScript",
    "",
    "## Structure",
    "",
    "- `src/app/` — routes Next.js (page, layout, routes API)",
    "- `src/components/` — composants métier",
    "- `src/lib/` — contenu et utilitaires",
    "- `drizzle/` — schéma SQL (DDL complet)",
    "- `docs/` — documentation du projet (CDC, plan, architecture…)",
    "",
  ].join("\n");

  return [
    { path: "package.json", lang: "json", generatedBy: "scaffold", content: packageJson(project) },
    { path: "next.config.ts", lang: "ts", generatedBy: "scaffold", content: NEXT_CONFIG },
    { path: "tsconfig.json", lang: "json", generatedBy: "scaffold", content: TSCONFIG },
    { path: "postcss.config.mjs", lang: "js", generatedBy: "scaffold", content: POSTCSS_CONFIG },
    { path: "next-env.d.ts", lang: "ts", generatedBy: "scaffold", content: NEXT_ENV },
    { path: ".env.example", lang: "example", generatedBy: "scaffold", content: ENV_EXAMPLE },
    { path: "README.md", lang: "md", generatedBy: "scaffold", content: readme },
    { path: "src/app/layout.tsx", lang: "tsx", generatedBy: "scaffold", content: LAYOUT_TSX },
    { path: "src/app/globals.css", lang: "css", generatedBy: "scaffold", content: GLOBALS_CSS },
    { path: "src/app/api/health/route.ts", lang: "ts", generatedBy: "scaffold", content: HEALTH_ROUTE },
    { path: "src/app/api/lead/route.ts", lang: "ts", generatedBy: "scaffold", content: LEAD_ROUTE },
  ];
}

/**
 * Fichiers métier : le CONTENU vient du LLM (JSON validé), le code qui
 * le rend est un template déterministe — `npm run build` ne peut pas
 * casser sur une sortie de modèle.
 */
export function businessFiles(contentJson: string): ScaffoldFile[] {
  const siteContent = `// Contenu métier généré par l'Atelier (LLM converse) — specs/069 US4.
// Toute modification manuelle sera écrasée par une régénération.
export interface SiteSection {
  heading: string;
  body: string;
}

export interface SiteContent {
  title: string;
  tagline: string;
  sections: SiteSection[];
}

export const SITE_CONTENT: SiteContent = ${contentJson};
`;

  const siteSections = `import { SITE_CONTENT } from "@/lib/site-content";

export default function SiteSections() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <header className="text-center">
        <h1 className="text-4xl font-bold tracking-tight">{SITE_CONTENT.title}</h1>
        <p className="mt-4 text-lg text-neutral-600">{SITE_CONTENT.tagline}</p>
      </header>
      <div className="mt-12 space-y-10">
        {SITE_CONTENT.sections.map((s, i) => (
          <section key={\`\${s.heading}-\${i}\`}>
            <h2 className="text-2xl font-semibold">{s.heading}</h2>
            <p className="mt-3 whitespace-pre-line text-neutral-700">{s.body}</p>
          </section>
        ))}
      </div>
    </main>
  );
}
`;

  const page = `import SiteSections from "@/components/SiteSections";

export default function Page() {
  return <SiteSections />;
}
`;

  return [
    { path: "src/lib/site-content.ts", lang: "ts", generatedBy: "llm:converse", content: siteContent },
    { path: "src/components/SiteSections.tsx", lang: "tsx", generatedBy: "template", content: siteSections },
    { path: "src/app/page.tsx", lang: "tsx", generatedBy: "template", content: page },
  ];
}

// --- Famille `tests` (spec 081) -------------------------------------------------

const VITEST_CONFIG = `import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: { environment: "node", include: ["src/**/*.test.ts", "src/**/*.test.tsx"] },
});
`;

const SITE_CONTENT_TEST = `import { describe, expect, it } from "vitest";

import { SITE_CONTENT } from "./site-content";

describe("site-content (généré par l'Atelier)", () => {
  it("porte un titre, un slogan et au moins deux sections", () => {
    expect(SITE_CONTENT.title.length).toBeGreaterThanOrEqual(3);
    expect(SITE_CONTENT.tagline.length).toBeGreaterThanOrEqual(10);
    expect(SITE_CONTENT.sections.length).toBeGreaterThanOrEqual(2);
    for (const s of SITE_CONTENT.sections) {
      expect(s.heading.length).toBeGreaterThanOrEqual(3);
      expect(s.body.length).toBeGreaterThanOrEqual(20);
    }
  });
});
`;

/** Gabarits de tests déterministes — famille `generate.tests` (spec 081). */
export function testFiles(): ScaffoldFile[] {
  return [
    { path: "vitest.config.ts", lang: "ts", generatedBy: "template", content: VITEST_CONFIG },
    { path: "src/lib/site-content.test.ts", lang: "ts", generatedBy: "template", content: SITE_CONTENT_TEST },
  ];
}
