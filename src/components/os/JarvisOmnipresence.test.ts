/** 051 — Jarvis omniprésent : 100% des apps (Window) + Dock + bouton global (Desktop). */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { APPS } from "@/lib/apps";

describe("051 UI — Jarvis dans 100% des fenêtres + Dock + Desktop", () => {
  it("16/16 apps au registre (référence 100%)", () => {
    expect(APPS.length).toBe(16);
  });

  it("Window : bouton Jarvis par fenêtre (même geste global, testid par app)", () => {
    const src = readFileSync("src/components/os/Window.tsx", "utf8");
    expect(src).toContain("jarvis-trigger-${win.appId}");
    expect(src).toContain("setVoiceMode(true)");
  });

  it("Dock : entrée Jarvis dédiée (data-dock-item + testid)", () => {
    const src = readFileSync("src/components/os/Dock.tsx", "utf8");
    expect(src).toContain('data-dock-item="jarvis"');
    expect(src).toContain("jarvis-dock-trigger");
  });

  it("Desktop : bouton global hors fenêtre (JarvisButton)", () => {
    const src = readFileSync("src/components/os/Desktop.tsx", "utf8");
    expect(src).toContain("JarvisButton");
  });

  it("JarvisButton : ouvre l'orbe (setVoiceMode), jamais une fenêtre", () => {
    const src = readFileSync("src/components/os/JarvisButton.tsx", "utf8");
    expect(src).toContain("setVoiceMode(true)");
    expect(src).not.toContain("openApp(");
  });

  it("aucun testid E2E existant n'est renommé (navigation-parcours intact)", () => {
    const dock = readFileSync("src/components/os/Dock.tsx", "utf8");
    expect(dock).toContain('data-dock-item="spotlight"');
  });
});
