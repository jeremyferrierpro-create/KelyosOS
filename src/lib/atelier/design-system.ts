/**
 * specs/080 — émission du design system dans le livrable.
 *
 * Produit des `ScaffoldFile` DÉTERMINISTES : `globals.css` en `@theme`
 * Tailwind 4, composants `ui/*` stylés avec états réels, pages par
 * écran CDC et le rapport de provenance `docs/design-system.md`.
 * Aucun texte utilisateur n'est interpolé dans le TSX (props typées,
 * enums) — pas besoin d'échappement JSX.
 */
import type { ScaffoldFile } from "./scaffold";
import type { DesignTokens } from "./design-tokens";
import type { CdcScreen } from "./cdc-screens";

export interface DesignSystemPlan {
  tokens: DesignTokens;
  screens: CdcScreen[];
  model: string | null;
}

export const UI_COMPONENTS = ["button", "card", "input", "badge", "alert"] as const;
export type UiComponentId = (typeof UI_COMPONENTS)[number];

// --- globals.css : @theme Tailwind 4 -----------------------------------------

function globalsCss(t: DesignTokens): string {
  const c = t.colors;
  return `@import "tailwindcss";

/* Design system généré par l'Atelier (spec 080) — paletteSource=${t.paletteSource}.
   Tokens dérivés : ${t.catalogueIds.join(", ") || "brief"}. Ne pas éditer à la main. */
@theme {
  --color-primary: ${c.primary};
  --color-primary-hover: ${c.primaryHover};
  --color-secondary: ${c.secondary};
  --color-surface: ${c.surface};
  --color-surface-alt: ${c.surfaceAlt};
  --color-ink: ${c.ink};
  --color-ink-muted: ${c.inkMuted};
  --color-line: ${c.line};
  --color-danger: ${c.danger};
  --color-success: ${c.success};
  --color-warning: ${c.warning};
  --color-background: ${c.surface};
  --color-foreground: ${c.ink};

  --font-sans: ${t.fonts.sans};
${t.fonts.heading ? `  --font-heading: ${t.fonts.heading};\n` : ""}
  --radius-sm: ${t.radius.sm};
  --radius-md: ${t.radius.md};
  --radius-lg: ${t.radius.lg};
  --radius-card: ${t.radius.lg};

  --shadow-card: ${t.shadow};
}

html {
  font-family: var(--font-sans);
}

body {
  background: var(--color-surface);
  color: var(--color-ink);
}
`;
}

// --- Composants ui/* -----------------------------------------------------------

const UI_BUTTON = `import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  children: ReactNode;
}

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-primary text-white hover:bg-primary-hover active:scale-[0.98]",
  secondary: "bg-secondary/10 text-ink hover:bg-secondary/20 border border-line",
  ghost: "text-ink hover:bg-surface-alt",
  danger: "bg-danger text-white hover:opacity-90",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "px-3 py-1.5 text-sm",
  md: "px-4 py-2 text-sm",
  lg: "px-6 py-3 text-base",
};

export function Button({ variant = "primary", size = "md", loading = false, disabled, className = "", children, ...rest }: ButtonProps) {
  return (
    <button
      className={\`inline-flex items-center justify-center gap-2 rounded-md font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50 \${VARIANTS[variant]} \${SIZES[size]} \${className}\`}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden /> : null}
      {children}
    </button>
  );
}
`;

const UI_CARD = `import type { HTMLAttributes, ReactNode } from "react";

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  hoverable?: boolean;
}

export function Card({ children, hoverable = false, className = "", ...rest }: CardProps) {
  return (
    <div
      className={\`rounded-card border border-line bg-surface p-5 shadow-card transition-shadow \${hoverable ? "hover:shadow-lg" : ""} \${className}\`}
      {...rest}
    >
      {children}
    </div>
  );
}
`;

const UI_INPUT = `import type { InputHTMLAttributes } from "react";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
}

export function Input({ label, error, id, className = "", ...rest }: InputProps) {
  const inputId = id ?? rest.name;
  return (
    <div className="flex flex-col gap-1.5">
      {label ? <label htmlFor={inputId} className="text-sm font-medium text-ink">{label}</label> : null}
      <input
        id={inputId}
        aria-invalid={error ? true : undefined}
        className={\`w-full rounded-md border bg-surface px-3 py-2 text-ink placeholder:text-ink-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary disabled:cursor-not-allowed disabled:bg-surface-alt disabled:opacity-60 \${
          error ? "border-danger focus-visible:outline-danger" : "border-line"
        } \${className}\`}
        {...rest}
      />
      {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
    </div>
  );
}
`;

const UI_BADGE = `import type { HTMLAttributes, ReactNode } from "react";

export type BadgeTone = "neutral" | "success" | "warning" | "danger" | "primary";

const TONES: Record<BadgeTone, string> = {
  neutral: "bg-surface-alt text-ink-muted border-line",
  success: "bg-success/10 text-success border-success/30",
  warning: "bg-warning/10 text-warning border-warning/30",
  danger: "bg-danger/10 text-danger border-danger/30",
  primary: "bg-primary/10 text-primary border-primary/30",
};

export function Badge({ tone = "neutral", className = "", children, ...rest }: HTMLAttributes<HTMLSpanElement> & { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span className={\`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium \${TONES[tone]} \${className}\`} {...rest}>
      {children}
    </span>
  );
}
`;

const UI_ALERT = `import type { HTMLAttributes, ReactNode } from "react";

export type AlertTone = "info" | "success" | "warning" | "danger";

const TONES: Record<AlertTone, string> = {
  info: "border-primary/30 bg-primary/5 text-ink",
  success: "border-success/30 bg-success/5 text-ink",
  warning: "border-warning/30 bg-warning/5 text-ink",
  danger: "border-danger/30 bg-danger/5 text-ink",
};

export function Alert({ tone = "info", title, children, className = "", ...rest }: HTMLAttributes<HTMLDivElement> & { tone?: AlertTone; title?: string; children: ReactNode }) {
  return (
    <div role="alert" className={\`rounded-md border px-4 py-3 \${TONES[tone]} \${className}\`} {...rest}>
      {title ? <p className="font-semibold">{title}</p> : null}
      <div className={title ? "mt-1 text-sm" : "text-sm"}>{children}</div>
    </div>
  );
}
`;

const UI_INDEX = `export { Button } from "./button";
export type { ButtonProps, ButtonVariant, ButtonSize } from "./button";
export { Card } from "./card";
export type { CardProps } from "./card";
export { Input } from "./input";
export type { InputProps } from "./input";
export { Badge } from "./badge";
export type { BadgeTone } from "./badge";
export { Alert } from "./alert";
export type { AlertTone } from "./alert";
`;

// --- Layout + page vitrine tokenisés -------------------------------------------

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
      <body className="min-h-screen bg-surface text-ink antialiased">
        {children}
      </body>
    </html>
  );
}
`;

const SITE_SECTIONS = `import { SITE_CONTENT } from "@/lib/site-content";
import { Card } from "@/components/ui";

export default function SiteSections() {
  return (
    <main className="mx-auto max-w-4xl px-6 py-16">
      <header className="text-center">
        <h1 className="font-heading text-4xl font-bold tracking-tight text-ink">{SITE_CONTENT.title}</h1>
        <p className="mt-4 text-lg text-ink-muted">{SITE_CONTENT.tagline}</p>
      </header>
      <div className="mt-12 grid gap-6 sm:grid-cols-2">
        {SITE_CONTENT.sections.map((s, i) => (
          <Card key={\`\${s.heading}-\${i}\`} hoverable>
            <h2 className="text-xl font-semibold text-ink">{s.heading}</h2>
            <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-ink-muted">{s.body}</p>
          </Card>
        ))}
      </div>
    </main>
  );
}
`;

const PAGE_TSX = `import SiteSections from "@/components/SiteSections";

export default function Page() {
  return <SiteSections />;
}
`;

// --- Écrans CDC -----------------------------------------------------------------

const SCREEN_SCAFFOLD = `import { Badge } from "@/components/ui";

export default function ScreenScaffold({ title, screen }: { title: string; screen: string }) {
  return (
    <main className="mx-auto max-w-4xl px-6 py-16">
      <Badge tone="primary">{screen}</Badge>
      <h1 className="mt-4 font-heading text-3xl font-bold text-ink">{title}</h1>
      <p className="mt-4 rounded-card border border-dashed border-line bg-surface-alt p-8 text-center text-ink-muted">
        Écran « {title} » — contenu à implémenter (étape code multi-étapes, spec 081).
      </p>
    </main>
  );
}
`;

function screenPage(screen: CdcScreen): string {
  // JSON.stringify produit un littéral JS valide dans l'attribut JSX —
  // sûr quelle que soit la ponctuation du titre extrait du CDC.
  const titleJs = JSON.stringify(screen.title.slice(0, 80));
  const slugJs = JSON.stringify(screen.slug);
  return `import ScreenScaffold from "@/components/ScreenScaffold";

export default function Page() {
  return <ScreenScaffold title={${titleJs}} screen={${slugJs}} />;
}
`;
}

// --- Rapport de provenance --------------------------------------------------------

function designReport(plan: DesignSystemPlan, projectName: string, at: string): string {
  return [
    `# Design system — ${projectName}`,
    "",
    `Généré le ${at.slice(0, 10)} par template déterministe (étape \`generate\`, spec 080).`,
    "",
    "## Provenance",
    "",
    `- **Palette** : ${plan.tokens.paletteSource}${plan.model ? ` (repli LLM rôle \`design\`, modèle ${plan.model})` : ""}`,
    `- **Catalogue ui-ux consulté** : ${plan.tokens.catalogueIds.join(", ") || "aucun (brief seul)"}`,
    `- **Style** : ${plan.tokens.styleKeywords.join(", ") || "non classé"}`,
    `- **Polices** : ${plan.tokens.fonts.sans}${plan.tokens.fonts.heading ? ` / heading ${plan.tokens.fonts.heading}` : ""}`,
    "",
    "## Tokens émis (globals.css @theme)",
    "",
    `- primary ${plan.tokens.colors.primary} → hover ${plan.tokens.colors.primaryHover}`,
    `- secondary ${plan.tokens.colors.secondary}`,
    `- surface ${plan.tokens.colors.surface} / alt ${plan.tokens.colors.surfaceAlt}`,
    `- ink ${plan.tokens.colors.ink} / muted ${plan.tokens.colors.inkMuted} / line ${plan.tokens.colors.line}`,
    `- sémantiques : danger ${plan.tokens.colors.danger}, success ${plan.tokens.colors.success}, warning ${plan.tokens.colors.warning}`,
    `- radius ${plan.tokens.radius.sm}/${plan.tokens.radius.md}/${plan.tokens.radius.lg} · shadow card`,
    "",
    "## Composants",
    "",
    ...UI_COMPONENTS.map((c) => `- \`src/components/ui/${c}.tsx\``),
    "",
    "## Écrans (extraits du CDC)",
    "",
    ...(plan.screens.length
      ? plan.screens.map((s) => `- \`/${s.slug}\` — ${s.title}`)
      : ["- Aucun écran extrait du CDC : page unique livrée."]),
    "",
  ].join("\n");
}

// --- Émission ---------------------------------------------------------------------

/**
 * Tous les fichiers design system. Chemins identiques à ceux du
 * scaffold → les upserts ultérieurs (design) écrasent les stubs
 * (globals.css, layout.tsx, SiteSections.tsx, page.tsx).
 */
export function designSystemFiles(plan: DesignSystemPlan, project: { name: string; slug: string }): ScaffoldFile[] {
  void project; // réservé aux futures pages brandées (nom de marque)
  const files: ScaffoldFile[] = [
    { path: "src/app/globals.css", lang: "css", generatedBy: "template", content: globalsCss(plan.tokens) },
    { path: "src/app/layout.tsx", lang: "tsx", generatedBy: "template", content: LAYOUT_TSX },
    { path: "src/components/ui/button.tsx", lang: "tsx", generatedBy: "template", content: UI_BUTTON },
    { path: "src/components/ui/card.tsx", lang: "tsx", generatedBy: "template", content: UI_CARD },
    { path: "src/components/ui/input.tsx", lang: "tsx", generatedBy: "template", content: UI_INPUT },
    { path: "src/components/ui/badge.tsx", lang: "tsx", generatedBy: "template", content: UI_BADGE },
    { path: "src/components/ui/alert.tsx", lang: "tsx", generatedBy: "template", content: UI_ALERT },
    { path: "src/components/ui/index.ts", lang: "ts", generatedBy: "template", content: UI_INDEX },
    { path: "src/components/ScreenScaffold.tsx", lang: "tsx", generatedBy: "template", content: SCREEN_SCAFFOLD },
    { path: "src/components/SiteSections.tsx", lang: "tsx", generatedBy: "template", content: SITE_SECTIONS },
    { path: "src/app/page.tsx", lang: "tsx", generatedBy: "template", content: PAGE_TSX },
  ];
  for (const s of plan.screens) {
    files.push({ path: `src/app/${s.slug}/page.tsx`, lang: "tsx", generatedBy: "template", content: screenPage(s) });
  }
  return files;
}

export function designReportDoc(
  plan: DesignSystemPlan,
  project: { name: string; slug: string },
  at: string,
): { path: string; title: string; body: string; generatedBy: "template"; provenance: Record<string, unknown> } {
  void project.slug;
  return {
    path: "docs/design-system.md",
    title: "Design system",
    body: designReport(plan, project.name, at),
    generatedBy: "template",
    provenance: { stage: "generate", at, paletteSource: plan.tokens.paletteSource, screens: plan.screens.length, model: plan.model },
  };
}
