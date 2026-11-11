/** 051 — Dock espaces-first : les 4 espaces affichés, apps au survol, 16 apps intactes. */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { APPS, APP_MAP, DOCK_GROUPS, DOCK_APP_GROUP } from "@/lib/apps";

describe("051 Dock — espaces d'abord, apps au survol", () => {
  it("6 espaces : Gestion, Projet, IA, Outils, Pilotage, Système (intitulés demandés, couleurs conservées)", () => {
    expect(DOCK_GROUPS.map((g) => g.label)).toEqual(["Gestion", "Projet", "IA", "Outils", "Pilotage", "Système"]);
    for (const g of DOCK_GROUPS) expect((g as { icon?: string }).icon).toBeTruthy();
    for (const g of DOCK_GROUPS) expect((g as { color?: string }).color).toBeTruthy();
    // Couleurs du menu conservées (comme initialement) : espace teinté, app colorée.
    expect((DOCK_GROUPS.find((g) => g.id === "gestion") as { color?: string }).color).toBe("#38bdf8");
  });

  it("16/16 apps classées, aucune inventée, aucune perdue", () => {
    expect(APPS).toHaveLength(16);
    for (const app of APPS) expect(DOCK_GROUPS.some((g) => g.id === DOCK_APP_GROUP[app.id])).toBe(true);
  });

  it("classement demandé : CRM+ERP+mail+agenda=Gestion, espaces+production+files=Projet, assistant+agents=IA, dashboard seul=Pilotage, code/terminal/diagrammes/maquettes=Outils, notes+settings=Système", () => {
    expect(DOCK_APP_GROUP.crm).toBe("gestion");
    expect(DOCK_APP_GROUP.erp).toBe("gestion");
    expect(DOCK_APP_GROUP.mail).toBe("gestion");
    expect(DOCK_APP_GROUP.calendar).toBe("gestion");
    expect(DOCK_APP_GROUP.workspaces).toBe("projet");
    expect(DOCK_APP_GROUP.production).toBe("projet");
    expect(DOCK_APP_GROUP.files).toBe("projet");
    expect(DOCK_APP_GROUP.assistant).toBe("ia");
    expect(DOCK_APP_GROUP.agents).toBe("ia");
    expect(DOCK_APP_GROUP.dashboard).toBe("pilotage");
    expect(DOCK_APP_GROUP.code).toBe("outils");
    expect(DOCK_APP_GROUP.terminal).toBe("outils");
    expect(DOCK_APP_GROUP.notes).toBe("systeme");
    expect(DOCK_APP_GROUP.settings).toBe("systeme");
  });

  it("le Dock rend des espaces (data-dock-space + menu au survol), pas la grille d'apps", () => {
    const src = readFileSync("src/components/os/Dock.tsx", "utf8");
    expect(src).toContain("data-dock-space");
    expect(src).toContain("dock-space-menu-");
    expect(src).toContain("onMouseEnter");
    // Compat E2E : les 16 data-dock-item en sr-only (navigation-parcours intacte)
    expect(src).toContain("dock-e2e-apps");
    expect(src).toContain("data-dock-item={app.id}");
  });

  it("compat : APP_MAP couvre les 16 apps (aucun libellé perdu)", () => {
    for (const app of APPS) expect(APP_MAP[app.id].name).toBe(app.name);
  });
});
