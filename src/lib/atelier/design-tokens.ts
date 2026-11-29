/**
 * specs/080 — traduction brief → tokens de design concrets (FR-002).
 *
 * Module PUR : jamais d'appel réseau ni de LLM. La chaîne de résolution
 * est : hex explicites du brief → palette du catalogue ui-ux → `null`
 * (l'appelant décide alors du repli LLM `design` — ce module ne
 * l'invente pas). Toute couleur émise est un hex validé ; `paletteSource`
 * dit la vraie origine (provenance FR-005).
 */
import type { Brief } from "./brief";
import type { UiUxDesignResult } from "./uiux/search";

export interface DesignTokens {
  paletteSource: "brief-hex" | "catalogue" | "llm";
  colors: {
    primary: string;
    primaryHover: string;
    secondary: string;
    surface: string;
    surfaceAlt: string;
    ink: string;
    inkMuted: string;
    line: string;
    danger: string;
    success: string;
    warning: string;
  };
  fonts: { sans: string; heading?: string };
  radius: { sm: string; md: string; lg: string };
  shadow: string;
  /** Identifiants catalogue consultés (provenance). */
  catalogueIds: string[];
  /** Labels de style retenus (provenance). */
  styleKeywords: string[];
}

export function isValidHex(v: string): boolean {
  return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(v.trim());
}

export function normalizeHex(v: string): string | null {
  const h = v.trim();
  if (!isValidHex(h)) return null;
  if (h.length === 4) {
    return `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}`.toLowerCase();
  }
  return h.toLowerCase();
}

/** Assombrit un hex de ~15 % (HSL-lightness approché en RGB) — déterministe. */
export function deriveHover(hex: string): string {
  const n = normalizeHex(hex);
  if (!n) return hex;
  const r = parseInt(n.slice(1, 3), 16);
  const g = parseInt(n.slice(3, 5), 16);
  const b = parseInt(n.slice(5, 7), 16);
  const f = (c: number) => Math.max(0, Math.min(255, Math.round(c * 0.85))).toString(16).padStart(2, "0");
  return `#${f(r)}${f(g)}${f(b)}`;
}

const NEUTRALS = {
  surface: "#ffffff",
  surfaceAlt: "#f8fafc",
  ink: "#0f172a",
  inkMuted: "#475569",
  line: "#e2e8f0",
};
const SEMANTIC = { danger: "#dc2626", success: "#16a34a", warning: "#d97706" };

function hexesIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/g)) {
    const h = normalizeHex(m[0]);
    if (h && !out.includes(h)) out.push(h);
  }
  return out;
}

function fontStack(name: string | undefined): string | undefined {
  const n = name?.trim();
  if (!n || n.length > 60 || /[;{}<>]/.test(n)) return undefined;
  return `"${n}", system-ui, sans-serif`;
}

function radiusFor(styleText: string): { sm: string; md: string; lg: string } {
  const soft = /rounded|soft|playful|friendly|arrondi/i.test(styleText);
  return soft
    ? { sm: "0.5rem", md: "0.75rem", lg: "1.25rem" }
    : { sm: "0.25rem", md: "0.375rem", lg: "0.625rem" };
}

/**
 * Résout les tokens. Renvoie `null` si ni le brief ni le catalogue ne
 * fournissent de palette exploitable — le repli LLM est alors la
 * responsabilité de l'appelant (jamais silencieux, SC-003).
 */
export function resolveTokens(brief: Brief, catalogue: UiUxDesignResult | null): DesignTokens | null {
  const briefHex = hexesIn(`${brief.colors} ${brief.style}`);
  const styleText = `${brief.style} ${brief.domain} ${catalogue?.style?.id ?? ""}`;

  const base = {
    fonts: {
      sans: fontStack(catalogue?.type?.fields["Body Font"]) ?? "system-ui, sans-serif",
      heading: fontStack(catalogue?.type?.fields["Heading Font"]),
    },
    radius: radiusFor(styleText),
    shadow: "0 1px 2px rgb(15 23 42 / 0.06), 0 4px 12px rgb(15 23 42 / 0.08)",
    catalogueIds: [catalogue?.style?.id, catalogue?.palette?.id, catalogue?.type?.id].filter((x): x is string => Boolean(x)),
    styleKeywords: catalogue?.style ? [catalogue.style.id] : [],
  };

  if (briefHex.length > 0) {
    const primary = briefHex[0];
    const secondary = briefHex[1] ?? deriveHover(primary);
    return {
      ...base,
      paletteSource: "brief-hex",
      colors: {
        primary,
        primaryHover: deriveHover(primary),
        secondary,
        ...NEUTRALS,
        ...SEMANTIC,
      },
    };
  }

  const p = catalogue?.palette?.fields;
  if (p) {
    const primary = normalizeHex(p["Primary"] ?? "");
    if (!primary) return null;
    const pick = (k: string, fallback: string) => normalizeHex(p[k] ?? "") ?? fallback;
    return {
      ...base,
      paletteSource: "catalogue",
      colors: {
        primary,
        primaryHover: deriveHover(primary),
        secondary: pick("Secondary", deriveHover(primary)),
        surface: pick("Background", NEUTRALS.surface),
        surfaceAlt: pick("Card", NEUTRALS.surfaceAlt),
        ink: pick("Foreground", NEUTRALS.ink),
        inkMuted: pick("Muted Foreground", NEUTRALS.inkMuted),
        line: pick("Border", NEUTRALS.line),
        danger: pick("Destructive", SEMANTIC.danger),
        success: SEMANTIC.success,
        warning: SEMANTIC.warning,
      },
    };
  }

  return null;
}
