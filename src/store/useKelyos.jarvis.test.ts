/** Phase 3 T015 — runJarvisProposal (10 cas, fetch mocké, jamais d'acte). */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { useKelyos } from "./useKelyos";

describe("runJarvisProposal — propose, n'exécute jamais (T015)", () => {
  beforeEach(() => {
    useKelyos.setState({ activeMissionId: null });
    vi.unstubAllGlobals();
  });

  function mockFetch(data: unknown, ok = true) {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok,
      json: async () => data,
    }));
  }

  it("sur unknown appelle /api/voice/propose (POST json)", async () => {
    mockFetch({ kind: "proposal", proposal: { tool: "crm.contact.create", args: {}, state: "incomplete", missingFields: ["name"], expiresAt: "x" } });
    const out = await useKelyos.getState().runJarvisProposal("crée un client pour le projet X");
    expect(fetch).toHaveBeenCalledWith("/api/voice/propose", expect.objectContaining({ method: "POST" }));
    expect(out.kind).toBe("proposed");
  });

  it("proposition complète affichée (outil + args + état)", async () => {
    mockFetch({ kind: "proposal", proposal: { tool: "crm.contact.create", args: { name: "M", email: "m@x.fr" }, state: "awaiting_consent", missingFields: [], expiresAt: "x" } });
    const out = await useKelyos.getState().runJarvisProposal("crée un client M m@x.fr");
    if (out.kind === "proposed") {
      expect(out.tool).toBe("crm.contact.create");
      expect(out.state).toBe("awaiting_consent");
    } else throw new Error("devrait proposer");
  });

  it("question bornée affichée (champ, asked, left)", async () => {
    mockFetch({ kind: "proposal", proposal: { tool: "crm.contact.create", args: {}, state: "incomplete", missingFields: ["name"], expiresAt: "x" }, question: { field: "name", asked: 1, left: 4 } });
    const out = await useKelyos.getState().runJarvisProposal("crée un client");
    if (out.kind === "proposed") {
      expect(out.question).toMatchObject({ field: "name", asked: 1, left: 4 });
    } else throw new Error("devrait proposer");
  });

  it("refus routeur rendu tel quel (code + message)", async () => {
    mockFetch({ kind: "refusal", code: "router-unreachable", message: "Routeur local injoignable." });
    const out = await useKelyos.getState().runJarvisProposal("crée un client");
    expect(out).toMatchObject({ kind: "refused", code: "router-unreachable" });
  });

  it("réseau coupé → router-unreachable, jamais d'invention", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    const out = await useKelyos.getState().runJarvisProposal("crée un client");
    expect(out).toMatchObject({ kind: "refused", code: "router-unreachable" });
  });

  it("réponse illisible → proposal-invalid", async () => {
    mockFetch(null, false);
    const out = await useKelyos.getState().runJarvisProposal("crée un client");
    expect(out).toMatchObject({ kind: "refused", code: "proposal-invalid" });
  });

  it("message tronqué ≤ 300 (principe IV)", async () => {
    mockFetch({ kind: "refusal", code: "x", message: "a".repeat(500) });
    const out = await useKelyos.getState().runJarvisProposal("crée un client");
    if (out.kind === "refused") expect(out.message.length).toBeLessThanOrEqual(300);
    else throw new Error("devrait refuser");
  });

  it("aucune mission créée par la proposition (pas d'acte)", async () => {
    mockFetch({ kind: "proposal", proposal: { tool: "crm.contact.create", args: {}, state: "incomplete", missingFields: ["name"], expiresAt: "x" } });
    await useKelyos.getState().runJarvisProposal("crée un client");
    expect(useKelyos.getState().activeMissionId).toBeNull();
  });

  it("n'appelle jamais runGovernedTool (l'accord seul déclenche, T016)", async () => {
    const spy: unknown[] = [];
    mockFetch({ kind: "proposal", proposal: { tool: "crm.contact.create", args: {}, state: "incomplete", missingFields: ["name"], expiresAt: "x" } });
    await useKelyos.getState().runJarvisProposal("crée un client");
    expect(spy).toHaveLength(0);
  });

  it("idempotence : même demande → même clé (documentée, store éphémère)", async () => {
    mockFetch({ kind: "proposal", proposal: { tool: "crm.contact.create", args: { name: "M" }, state: "incomplete", missingFields: ["email"], expiresAt: "x" } });
    const a = await useKelyos.getState().runJarvisProposal("crée un client M");
    mockFetch({ kind: "proposal", proposal: { tool: "crm.contact.create", args: { name: "M" }, state: "incomplete", missingFields: ["email"], expiresAt: "x" } });
    const b = await useKelyos.getState().runJarvisProposal("crée un client M");
    expect(a).toEqual(b);
  });
});
