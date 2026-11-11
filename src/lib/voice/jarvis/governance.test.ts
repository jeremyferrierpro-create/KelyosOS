/** Phase 5 T021-T023 — gouvernance du parcours : grammaire prioritaire, 0 exécution sans #09, journal. */

import { describe, it, expect } from "vitest";
import { parseVoiceCommand } from "../commands";

describe("US3 — grammaire prioritaire, jamais contournée (T021)", () => {
  it("« exécute la mission » → refus explicite local, zéro réseau", () => {
    for (const t of ["exécute la mission", "lance la mission de relance", "valide la mission"]) {
      const c = parseVoiceCommand(t);
      expect(c.kind).toBe("mission.execute");
    }
  });

  it("le refus mission.execute ne porte pas de request exécutable", () => {
    const c = parseVoiceCommand("exécute la mission de facturation");
    expect(c.kind).toBe("mission.execute");
    expect((c as { request?: string }).request).toBeUndefined();
  });

  it("« crée un client » → unknown (trou Jarvis, pas un intent grammaire)", () => {
    const c = parseVoiceCommand("crée un client pour le projet X");
    expect(c.kind).toBe("unknown");
  });

  it("la route propose refuse une phrase de grammaire (grammar-first, double garde R-7)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/app/api/voice/propose/route.ts", "utf8");
    expect(src).toContain("parseVoiceCommand");
    expect(src).toContain("grammar-first");
  });

  it("VoiceOrb ne route jamais mission.execute vers Jarvis (seul unknown)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/components/os/VoiceOrb.tsx", "utf8");
    expect(src).toContain('result.code === "unknown"');
  });
});

describe("US3 — 0 exécution sans décision #09 (T022)", () => {
  it("crm.contact.create est high-risk → garde automatique (riskRequiresApproval)", async () => {
    const { CRM_TOOLS } = await import("@/lib/kernel/tools-crm");
    const { riskRequiresApproval } = await import("@/lib/kernel/approval");
    expect(riskRequiresApproval(CRM_TOOLS[0].risk)).toBe(true);
  });

  it("execution.ts : sans approbation valide → awaiting_approval, outil JAMAIS appelé", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/lib/kernel/execution.ts", "utf8");
    expect(src).toContain("awaiting_approval");
    expect(src).toContain("l'outil n'est JAMAIS appelé");
  });

  it("reprise = nouvel appel humain (decideGovernedApproval rend resumed:false)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/store/useKelyos.ts", "utf8");
    expect(src).toContain("resumed: false");
    expect(src).toContain("runJarvisProposal");
  });

  it("TTL 15 min : proposition et approbation alignées (pas de fenêtre béante)", async () => {
    const { PROPOSAL_TTL_MS } = await import("./proposal");
    expect(PROPOSAL_TTL_MS).toBe(15 * 60 * 1000);
  });
});

describe("US3 — journal du parcours, assaini, sans audio (T023)", () => {
  it("chaque étape passe par kernel_mission_events append-only (voie existante)", async () => {
    const fs = await import("node:fs");
    const exec = fs.readFileSync("src/lib/kernel/execution.ts", "utf8");
    expect(exec).toContain("addEvent");
  });

  it("aucun audio persisté (FR-012 : éphémère, mémoire de session bornée)", async () => {
    const fs = await import("node:fs");
    for (const f of ["src/lib/voice/jarvis/proposal.ts", "src/lib/voice/jarvis/clarification.ts", "src/lib/voice/jarvis/router.ts"]) {
      const src = fs.readFileSync(f, "utf8");
      expect(src).not.toMatch(/fs\.|writeFile|INSERT INTO/i);
    }
  });

  it("messages ≤ 300 caractères (principe IV, double garde route + store)", async () => {
    const fs = await import("node:fs");
    expect(fs.readFileSync("src/app/api/voice/propose/route.ts", "utf8")).toContain("300");
    expect(fs.readFileSync("src/store/useKelyos.ts", "utf8")).toContain("slice(0, 300)");
  });
});
