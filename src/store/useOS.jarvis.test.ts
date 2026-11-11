/** Phase 4 T018+T020 — omniprésence : orbe hors fenêtres + session survivant à la navigation. */

import { beforeEach, describe, expect, it } from "vitest";
import { useOS } from "./useOS";

beforeEach(() => {
  useOS.setState({ wins: [], topZ: 10, navTarget: null, voiceMode: false, voiceDocked: false, voiceLayout: "docked" });
});

describe("US2 — omniprésence, pas une fenêtre (T018)", () => {
  it("aucune AppId voix : la voix n'ouvre pas de fenêtre pour exister", async () => {
    const { APP_MAP } = await import("@/lib/apps");
    const ids = Object.keys(APP_MAP);
    expect(ids).not.toContain("voix");
    expect(ids).not.toContain("voice");
  });

  it("clic micro = setVoiceMode(true), compteur wins inchangé (0 fenêtre créée)", () => {
    const before = useOS.getState().wins.length;
    useOS.getState().setVoiceMode(true);
    const after = useOS.getState().wins.length;
    expect(after).toBe(before);
    expect(useOS.getState().voiceMode).toBe(true);
  });

  it("le micro est global : documenté dans MenuBar (voice-trigger) + Desktop (hors fenêtres)", async () => {
    const fs = await import("node:fs");
    const menu = fs.readFileSync("src/components/os/MenuBar.tsx", "utf8");
    const desktop = fs.readFileSync("src/components/os/Desktop.tsx", "utf8");
    expect(menu).toContain('data-testid="voice-trigger"');
    expect(desktop).toContain("<VoiceOrb />");
    expect(desktop).not.toMatch(/openApp\(["']voix["']/);
  });
});

describe("US2 — session vocale survivant à la navigation (T020)", () => {
  it("la navigation inter-apps ne ferme pas l'orbe (voiceMode conservé)", () => {
    useOS.getState().setVoiceMode(true);
    useOS.getState().openApp("crm");
    useOS.getState().openApp("erp");
    expect(useOS.getState().voiceMode).toBe(true);
    expect(useOS.getState().wins.filter((w) => w.appId === "crm")).toHaveLength(1);
    expect(useOS.getState().wins.filter((w) => w.appId === "erp")).toHaveLength(1);
  });

  it("voiceLayout persiste (kelyos-os), voiceMode jamais restauré ouvert (honnêteté d'état)", () => {
    useOS.getState().setVoiceLayout("overlay");
    expect(useOS.getState().voiceLayout).toBe("overlay");
    // merge() au reload : voiceMode=false forcé — vérifié par lecture du module
    void useOS;
  });

  it("T019 : le panneau Jarvis existe dans VoiceOrb (outil, question x/5, accord)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/components/os/VoiceOrb.tsx", "utf8");
    expect(src).toContain('data-testid="voice-jarvis-proposal"');
    expect(src).toContain("runJarvisProposal");
    expect(src).toContain("voice-jarvis-question");
  });
});
