/**
 * specs/030 (C-109 / P073) **T020** — la **surface** des applications : additive, jamais remodelée.
 *
 * La case l'écrit : « 12ᵉ `AppId` `diagrammes` … **garde de surface additive** (les 11 applications
 * existantes inchangées) ». Ce fichier ne juge donc pas l'atelier — il juge le **tour de table** :
 * une application de plus ne doit pas avoir coûté un renommage, une taille modifiée, un `dock` retourné
 * ou une liste re-déclarée à la main dans le shell.
 *
 * Pourquoi la table des onze est **recopiée ici en attendue** alors que `plan.md` § 2 interdit ailleurs
 * le recopiage d'une liste vivante : c'est le seul moyen de rendre visible un changement **silencieux**.
 * `DIAGRAM_KINDS` est lue par l'écran parce que l'écran doit suivre le moteur ; la surface des apps est
 * gelée parce qu'un `w: 1080 → 900` ou un `dock: false` n'est pas une amélioration prouvée, c'est une
 * régression que personne n'a demandée. La table ci-dessous est **mesurée** sur `src/lib/apps.ts` tel
 * quel avant l'écriture de T020 (11 membres, valeurs reprise ligne à ligne).
 *
 * Les surfaces du shell (`Dock`, `Spotlight`, `Window`, `MenuBar`) sont jugées dans l'autre sens : elles
 * **dérivent** de `APPS`/`APP_MAP` (mesuré : `Dock.tsx:71` `APPS.filter(a => a.dock)`, `Spotlight.tsx:57`,
 * `Window.tsx:13`, `MenuBar.tsx:53`). La preuve qu'aucune n'a été retouchée à la main pour le douzième est
 * que le **nom** `diagrammes` n'y apparaît **pas** — pas plus d'ailleurs que les deux littéraux déjà
 * présents ailleurs (`Spotlight.tsx` « assistant », `MenuBar.tsx` « assistant » + « settings », mesurés),
 * qui sont des cas particuliers d'ouverture, pas des listes.
 *
 * ROUGE **JOUÉE** : `log/v9-atelier-ecran-rouge.log` — ce fichier écrit et joué **avant** la modification
 * de `apps.ts` et de `registry.tsx` ; la rouge dit `11` là où la garde attend `12` et nomme le `case`
 * absent. Verte : `log/v9-atelier-ecran-vert.log`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";
import { icons } from "lucide-react";

import { APPS, APP_MAP, type AppMeta } from "@/lib/apps";

const RACINE = process.cwd();

/** Ce que `src/lib/apps.ts` portait **avant** T020, mesuré et non supposé. */
const SURFACE_GELEE: readonly AppMeta[] = [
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

describe("030 T020 — surface des applications : les onze existantes sont gelées", () => {
  it("la table mesurée des 11 applications d'avant T020 est rendue à l'identique", () => {
    // 032 T019 — extension **additive** : la 13ᵉ application (`maquettes`) n'appartient pas à cette garde ;
    // on la retire ici comme `diagrammes`, et le compte est désormais porté par `ecran-maquettes-surface.test.ts`.
    // Les 11 lignes ci-dessous restent **octet pour octet** celles de 030 : aucune garde n'est affaiblie.
    const avant = APPS.filter((a) => a.id !== "calendar" && a.id !== "diagrammes" && a.id !== "maquettes" && a.id !== "mail" && a.id !== "production");
    expect(
      avant.map(({ id, name, icon, color, w, h, minW, minH, dock }) => ({ id, name, icon, color, w, h, minW, minH, dock })),
      JSON.stringify(avant, null, 1),
    ).toEqual(SURFACE_GELEE);
  });

  it("la surface est ADDITIVE : exactement les Id nouveaux attendus, et eux seuls", () => {
    const ids = APPS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => !SURFACE_GELEE.some((a) => a.id === id))).toEqual([
      "calendar",
      "diagrammes",
      "maquettes",
      "mail",
      "production",
    ]);
    // 12 au moment de 030 ; **16** désormais (032 + mail + agenda + production 042), vérifié par la garde de 032.
    expect(APPS).toHaveLength(16);
  });

  it("la fiche Diagrammes : libellé français, icône réellement connue de lucide, dock, tailles cohérentes", () => {
    const meta = APP_MAP.diagrammes;
    expect(meta).toBeDefined();
    expect(meta.id).toBe("diagrammes");
    expect(meta.name).toBe("Diagrammes");
    expect(meta.dock).toBe(true);
    // Le composant `Icon` retombe sur un cercle pour un nom inconnu : sans cette ligne, une icône
    // inventée se rendrait « bien » et la promesse d'icône serait fausse sans bruit.
    expect(Object.keys(icons)).toContain(meta.icon);
    expect(meta.minW).toBeLessThanOrEqual(meta.w);
    expect(meta.minH).toBeLessThanOrEqual(meta.h);
    expect(meta.w).toBeLessThanOrEqual(1400);
    expect(APP_MAP.assistant.name).toBe("Kelyos");
  });
});

describe("030 T020 — registry et shell : une case par application, aucune liste re-déclarée", () => {
  it("`AppView` couvre chaque `AppId`, une fois et une seule chacun (16 avec agenda + production)", () => {
    const reg = source("src/components/apps/registry.tsx");
    for (const id of APPS.map((a) => a.id)) {
      const comptes = (reg.match(new RegExp(`case "${id}":`, "g")) ?? []).length;
      expect(comptes, `case "${id}": ${comptes}`).toBe(1);
    }
    expect((reg.match(/case "/g) ?? []).length).toBe(16);
    expect(reg).toMatch(/import Diagrammes from "\.\/Diagrammes"/);
    expect(reg).toMatch(/case "diagrammes":\s*\n\s*return <Diagrammes/);
  });

  it("les quatre surfaces du shell n'ont pas eu à nommer la douzième : elles dérivent de `APPS`", () => {
    for (const f of SURFACES_SHELL) {
      const src = source(f);
      expect(src, f).toMatch(/from "@\/lib\/apps"/);
      // La preuve d'additivité : `diagrammes` n'apparaît nulle part dans le shell. S'il avait fallu
      // l'y écrire, la liste n'était pas dérivée et l'unité aurait menti sur sa surface.
      expect((src.match(/"diagrammes"/g) ?? []).length, f).toBe(0);
    }
    expect(SURFACES_SHELL).toHaveLength(4);
    expect((source("src/components/os/Dock.tsx").match(/APPS\.filter/g) ?? []).length).toBe(1);
  });
});
