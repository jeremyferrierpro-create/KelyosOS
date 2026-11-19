import { describe, expect, it } from "vitest";
import { OS_APP_TARGETS, OS_DOCK_TARGETS, resolveOsAppTarget, normalizeOsName } from "./os-apps";

describe("inventaire apps OS (FR-002)", () => {
  it("chaque cible est un nom simple ou un chemin absolu — jamais de ligne de commande", () => {
    for (const t of OS_APP_TARGETS) {
      // Nom simple (App Paths/PATH) OU chemin absolu Windows vérifié (audit T102).
      expect(t.launch, t.id).toMatch(/^([a-z0-9_.-]+|[a-z]:\\.+)$/i);
      expect(t.launch).not.toMatch(/[&|;<>'`$]/);
      expect(t.launch).not.toContain("..");
    }
  });

  it("aucune cible ne tombe sur la deny-list shells/admin (nom ET basename)", () => {
    const denied = /^(cmd|powershell|pwsh|wscript|cscript|mshta|regedit|reg|taskkill|bcdedit|diskpart|vssadmin|format|cipher|netsh|schtasks|runas|psexec|wmic|certutil|bitsadmin)(\.exe)?$/i;
    for (const t of OS_APP_TARGETS) {
      expect(t.launch, t.id).not.toMatch(denied);
      const base = t.launch.split(/[\\/]/).pop()!.replace(/\.exe$/i, "");
      expect(base, `${t.id} basename`).not.toMatch(denied);
    }
  });

  it("alias dupliqués interdits entre cibles", () => {
    const seen = new Map<string, string>();
    for (const t of OS_APP_TARGETS) {
      for (const a of t.aliases) {
        const n = normalizeOsName(a);
        expect(seen.get(n), `alias « ${a} » partagé`).toBeUndefined();
        seen.set(n, t.id);
      }
    }
  });
});

describe("audit T102 — installed / lanceurs dock (FR-006)", () => {
  it("installed est un booléen explicite sur chaque cible", () => {
    for (const t of OS_APP_TARGETS) expect(typeof t.installed, t.id).toBe("boolean");
  });

  it("OS_DOCK_TARGETS = uniquement les cibles installées", () => {
    expect(OS_DOCK_TARGETS.length).toBeGreaterThan(0);
    for (const t of OS_DOCK_TARGETS) expect(t.installed, t.id).toBe(true);
    for (const t of OS_APP_TARGETS) {
      if (t.installed !== true) expect(OS_DOCK_TARGETS).not.toContain(t);
    }
  });

  it("les cibles non installées gardent leur alias vocal (échec honnête côté sidecar)", () => {
    for (const id of ["chrome", "firefox", "cursor", "figma", "postman"]) {
      const t = OS_APP_TARGETS.find((x) => x.id === id);
      expect(t?.installed, id).toBe(false);
      expect(resolveOsAppTarget(t!.aliases[0]).known, id).toBe(true);
    }
  });
});

describe("resolveOsAppTarget", () => {
  it("résout les alias FR courants", () => {
    expect(resolveOsAppTarget("visual studio code")).toMatchObject({ known: true, entry: expect.objectContaining({ id: "code" }) });
    expect(resolveOsAppTarget("VS Code")).toMatchObject({ known: true, entry: expect.objectContaining({ id: "code" }) });
    expect(resolveOsAppTarget("bloc-notes")).toMatchObject({ target: "notepad", known: true });
    expect(resolveOsAppTarget("Calculatrice")).toMatchObject({ target: "calc", known: true });
    expect(resolveOsAppTarget("Figma")).toMatchObject({ known: true, entry: expect.objectContaining({ id: "figma" }) });
  });

  it("ignore casse et accents", () => {
    expect(resolveOsAppTarget("ÉXPLORATEUR DE FICHIERS").target).toBe("explorer");
    expect(resolveOsAppTarget("Microsoft Edge").entry?.id).toBe("edge");
  });

  it("préfixe : « figma desktop » résout figma", () => {
    expect(resolveOsAppTarget("figma desktop").entry?.id).toBe("figma");
  });

  it("nouvelles cibles auditées T102", () => {
    expect(resolveOsAppTarget("docker desktop").entry?.id).toBe("docker");
    expect(resolveOsAppTarget("star uml").entry?.id).toBe("staruml");
    expect(resolveOsAppTarget("intelli j").entry?.id).toBe("intellij");
  });

  it("inconnu → passthrough honnête (jamais d'invention)", () => {
    const r = resolveOsAppTarget("Looping");
    expect(r.known).toBe(false);
    expect(r.target).toBe("Looping");
  });
});
