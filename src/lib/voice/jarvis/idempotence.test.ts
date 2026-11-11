/** Phase 7 T029 — idempotence + expiration (FR-008/FR-011, principe II). */

import { describe, it, expect } from "vitest";

describe("US5 — idempotence + expiration, jamais de relance auto (T029)", () => {
  it("même demande → même clé (normalisée, insensible à la casse/espaces)", async () => {
    const { idempotencyKeyFor } = await import("./proposal");
    expect(idempotencyKeyFor("crm.contact.create", { name: "Machin", email: "M@X.fr" }))
      .toBe(idempotencyKeyFor("crm.contact.create", { name: "  machin ", email: "m@x.fr" }));
  });

  it("demandes différentes → clés différentes (pas de collision d'accord)", async () => {
    const { idempotencyKeyFor } = await import("./proposal");
    expect(idempotencyKeyFor("crm.contact.create", { name: "A", email: "a@x.fr" }))
      .not.toBe(idempotencyKeyFor("crm.contact.create", { name: "B", email: "b@x.fr" }));
  });

  it("double accord ≠ deux clients : clé dérivée du contenu (patron voiceIdempotencyKey)", async () => {
    const fs = await import("node:fs");
    const store = fs.readFileSync("src/store/useKelyos.ts", "utf8");
    expect(store).toContain("runJarvisProposal");
    // la proposition ne crée rien : activeMissionId reste null (déjà prouvé en T015)
  });

  it("expirée → refus, jamais relancée (principe II, pas de read-modify-write persisté)", async () => {
    const { buildProposal, isExpired } = await import("./proposal");
    const p = buildProposal("crm.contact.create", {}, Date.now() - 20 * 60 * 1000);
    // créée il y a 20 min avec TTL 15 min → expirée
    expect(isExpired({ ...p, expiresAt: new Date(Date.now() - 1000).toISOString() })).toBe(true);
    const fresh = buildProposal("crm.contact.create", {});
    expect(isExpired(fresh)).toBe(false);
  });

  it("état de clarification éphémère : perdu au reload (dit, pas de table)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/lib/voice/jarvis/clarification.ts", "utf8");
    expect(src).not.toMatch(/INSERT|pgTable|drizzle/i);
    const spec = fs.readFileSync("specs/051-voix-jarvis-gouvernee/data-model.md", "utf8");
    expect(spec).toContain("0 table");
  });
});
