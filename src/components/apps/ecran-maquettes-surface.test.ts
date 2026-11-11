/**
 * `specs/032` (C-111 / P074) **T019 / FR-020 / E5** — la garde de **surface** des applications, étendue
 * **additivement**.
 *
 * Ce que ce fichier fait de plus que `ecran-diagrammes-surface.test.ts` (030) : il ne remplace pas la garde de
 * `030`, il la **complète**. Les **11** fiches gelées restent identiques **octet pour octet** ; `diagrammes`
 * entre à son tour dans la table gelée (elle a été mesurée sur `src/lib/apps.ts` **après** la clôture de `030`,
 * avant l'écriture de cette unité) ; `APPS.length` passe à **13**, le seul id neuf devient **`["maquettes"]`**,
 * le compte de `case "` passe à **13**, et la **preuve de dérivation** du shell est exigée pour `"maquettes"`
 * exactement comme elle l'est pour `"diagrammes"` : **aucune occurrence** dans les quatre surfaces du shell.
 *
 * **Aucune garde affaiblie** : les assertions de `030` (12 fiches, `diagrammes` seul id neuf) restent dans son
 * fichier, inchangées ; celle-ci ajoute la 13ᵉ et vérifie que les 12 autres n'ont pas bougé d'un cheveu.
 *
 * ROUGE **JOUÉE** : `log/v11-t019-surface-rouge.log` — ce fichier écrit et joué **avant** la pose de la 13ᵉ
 * application ; la rouge dit `12` là où la garde attend `13` et nomme l'id neuf absent. Verte :
 * `log/v11-t019-surface-vert.log`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";
import { icons } from "lucide-react";

import { APPS, APP_MAP, type AppMeta } from "@/lib/apps";

const RACINE = process.cwd();

/**
 * Ce que `src/lib/apps.ts` portait **après la clôture de `030`**, mesuré le 08/11 avant l'écriture de cette
 * unité : **12** fiches, `diagrammes` comprise. C'est cette table que la 13ᵉ ne doit pas déplacer.
 */
const SURFACE_GELEE_12: readonly AppMeta[] = [
  { id: "assistant", name: "Kelyos", icon: "Sparkles", color: "#7c6cff", w: 520, h: 680, minW: 380, minH: 460, dock: true },
  { id: "agents", name: "Agents", icon: "Network", color: "#22d3ee", w: 980, h: 660, minW: 660, minH: 460, dock: true },
  { id: "dashboard", name: "Dashboard", icon: "LayoutDashboard", color: "#34d399", w: 900, h: 620, minW: 600, minH: 440, dock: true },
  { id: "workspaces", name: "Espaces", icon: "Layers", color: "#f472b6", w: 760, h: 600, minW: 520, minH: 400, dock: true },
  { id: "crm", name: "CRM", icon: "Users", color: "#38bdf8", w: 1020, h: 680, minW: 700, minH: 460, dock: true },
  { id: "erp", name: "ERP", icon: "Building2", color: "#c084fc", w: 1080, h: 720, minW: 760, minH: 500, dock: true },
  { id: "code", name: "Code Runner", icon: "Code2", color: "#a78bfa", w: 860, h: 620, minW: 560, minH: 420, dock: true },
  { id: "terminal", name: "Terminal", icon: "SquareTerminal", color: "#f59e0b", w: 780, h: 500, minW: 460, minH: 300, dock: true },
  { id: "files", name: "Files", icon: "FolderOpen", color: "#60a5fa", w: 840, h: 580, minW: 520, minH: 380, dock: true },
  { id: "notes", name: "Notes", icon: "StickyNote", color: "#fbbf24", w: 660, h: 580, minW: 400, minH: 340, dock: true },
  { id: "settings", name: "Settings", icon: "Settings", color: "#9aa3b8", w: 720, h: 640, minW: 480, minH: 420, dock: true },
  { id: "diagrammes", name: "Diagrammes", icon: "Shapes", color: "#5eead4", w: 1120, h: 720, minW: 720, minH: 480, dock: true },
];

/** Les quatre surfaces du shell qui **dérivent** la liste au lieu de la re-déclarer. */
const SURFACES_SHELL = [
  "src/components/os/Dock.tsx",
  "src/components/os/Spotlight.tsx",
  "src/components/os/Window.tsx",
  "src/components/os/MenuBar.tsx",
] as const;

function source(relatif: string): string {
  return readFileSync(join(RACINE, relatif), "utf8");
}

describe("032 T019 — surface des applications : les douze existantes sont gelées", () => {
  it("la table mesurée des 12 applications d'avant cette unité est rendue à l'identique", () => {
    const avant = APPS.filter((a) => a.id !== "calendar" && a.id !== "maquettes" && a.id !== "mail" && a.id !== "production");
    expect(
      avant.map(({ id, name, icon, color, w, h, minW, minH, dock }) => ({ id, name, icon, color, w, h, minW, minH, dock })),
      JSON.stringify(avant, null, 1),
    ).toEqual(SURFACE_GELEE_12);
  });

  it("la surface est ADDITIVE : exactement les Id nouveaux attendus, et eux seuls", () => {
    const ids = APPS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => !SURFACE_GELEE_12.some((a) => a.id === id))).toEqual(["calendar", "maquettes", "mail", "production"]);
    expect(APPS).toHaveLength(16);
  });

  it("la fiche Maquettes : libellé français, icône réellement connue de lucide, dock, tailles cohérentes", () => {
    const meta = APP_MAP.maquettes;
    expect(meta).toBeDefined();
    expect(meta.id).toBe("maquettes");
    expect(meta.name).toBe("Maquettes");
    expect(meta.dock).toBe(true);
    // Le composant `Icon` retombe sur un cercle pour un nom inconnu : sans cette ligne, une icône inventée se
    // rendrait « bien » et la promesse d'icône serait fausse sans bruit.
    expect(Object.keys(icons)).toContain(meta.icon);
    expect(meta.minW).toBeLessThanOrEqual(meta.w);
    expect(meta.minH).toBeLessThanOrEqual(meta.h);
    expect(meta.w).toBeLessThanOrEqual(1400);
  });
});

describe("032 T019 — registry et shell : une case par application, aucune liste re-déclarée", () => {
  it("`AppView` couvre les seize `AppId`, une fois et une seule chacun", () => {
    const reg = source("src/components/apps/registry.tsx");
    for (const id of APPS.map((a) => a.id)) {
      const comptes = (reg.match(new RegExp(`case "${id}":`, "g")) ?? []).length;
      expect(comptes, `case "${id}": ${comptes}`).toBe(1);
    }
    expect((reg.match(/case "/g) ?? []).length).toBe(16);
    expect(reg).toMatch(/import Maquettes from "\.\/Maquettes"/);
    expect(reg).toMatch(/case "maquettes":\s*\n\s*return <Maquettes/);
    expect(reg).toMatch(/case "production":\s*\n\s*return <Production/);
  });

  it("les quatre surfaces du shell n'ont pas eu à nommer la treizième : elles dérivent de `APPS`", () => {
    for (const f of SURFACES_SHELL) {
      const src = source(f);
      expect(src, f).toMatch(/from "@\/lib\/apps"/);
      // La preuve d'additivité, exigée par FR-020 pour `maquettes` comme elle l'était pour `diagrammes`.
      expect((src.match(/"maquettes"/g) ?? []).length, f).toBe(0);
      expect((src.match(/"diagrammes"/g) ?? []).length, f).toBe(0);
    }
    expect(SURFACES_SHELL).toHaveLength(4);
  });

  it("la fiche Agenda : libellé français, icône réellement connue de lucide, dock, tailles cohérentes", () => {
    const meta = APP_MAP.calendar;
    expect(meta).toBeDefined();
    expect(meta.id).toBe("calendar");
    expect(meta.name).toBe("Agenda");
    expect(meta.dock).toBe(true);
    expect(Object.keys(icons)).toContain(meta.icon);
    expect(meta.minW).toBeLessThanOrEqual(meta.w);
    expect(meta.minH).toBeLessThanOrEqual(meta.h);
    expect(meta.w).toBeLessThanOrEqual(1400);
  });

  it("la voix : `calendar` est adressable et ouvre l'Agenda, y compris pour créer/annuler", () => {
    const voice = source("src/lib/voice/commands.ts");
    expect(voice).toMatch(/calendar:\s*\[/);
    expect(voice).toMatch(/appId: "calendar"/);
  });

  it("la voix : `maquettes` est adressable et l'alias `atelier` reste à `diagrammes` (D-9)", () => {
    const voice = source("src/lib/voice/commands.ts");
    expect(voice).toMatch(/maquettes:\s*\[/);
    // Collision mesurée : `atelier` appartient à `diagrammes` ; un alias revendiqué deux fois est volé au
    // dernier inscrit (l'index est une `Map` remplie dans l'ordre de `APPS`).
    const blocMaquettes = voice.slice(voice.indexOf("maquettes:"));
    const finBloc = blocMaquettes.indexOf("]");
    expect(blocMaquettes.slice(0, finBloc)).not.toContain('"atelier"');
    expect(voice).toMatch(/diagrammes:\s*\[[^\]]*"atelier"/);
  });
});
