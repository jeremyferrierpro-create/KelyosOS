/** Phase 2 T004 — tests rouges puis verts : proposition d'action (18 cas). */

import { describe, it, expect } from "vitest";
import {
  ProposalSchema,
  buildProposal,
  missingFieldsFor,
  idempotencyKeyFor,
  isExpired,
  PROPOSAL_TTL_MS,
} from "./proposal";

describe("proposal — enum fermé + contrat (T004)", () => {
  it("accepte crm.contact.create, seul membre livré", () => {
    const p = buildProposal("crm.contact.create", { name: "Machin", email: "m@x.fr" });
    expect(p.tool).toBe("crm.contact.create");
  });

  it("refuse un outil inconnu (tool-unknown)", () => {
    expect(() => buildProposal("crm.contact.delete", {})).toThrow(/tool-unknown/);
  });

  it("refuse un outil vide (tool-unknown)", () => {
    expect(() => buildProposal("", {})).toThrow(/tool-unknown/);
  });

  it("name + email requis : les deux manquants", () => {
    expect(missingFieldsFor({})).toEqual(["name", "email"]);
  });

  it("nom seul → email manquant", () => {
    expect(missingFieldsFor({ name: "Machin" })).toEqual(["email"]);
  });

  it("email seul → nom manquant", () => {
    expect(missingFieldsFor({ email: "m@x.fr" })).toEqual(["name"]);
  });

  it("email mal formé → manquant (jamais deviné)", () => {
    expect(missingFieldsFor({ name: "Machin", email: "pas-un-email" })).toEqual(["email"]);
  });

  it("complet → awaiting_consent, missingFields vide", () => {
    const p = buildProposal("crm.contact.create", { name: "Machin", email: "m@x.fr" });
    expect(p.state).toBe("awaiting_consent");
    expect(p.missingFields).toEqual([]);
  });

  it("incomplet → incomplete, champs nommés", () => {
    const p = buildProposal("crm.contact.create", { name: "Machin" });
    expect(p.state).toBe("incomplete");
    expect(p.missingFields).toEqual(["email"]);
  });

  it("expiresAt borné à 15 min", () => {
    const now = Date.now();
    const p = buildProposal("crm.contact.create", {}, now);
    const delta = new Date(p.expiresAt).getTime() - now;
    expect(delta).toBe(PROPOSAL_TTL_MS);
  });

  it("aucun tenantId/createdBy dans la proposition (injection serveur)", () => {
    const p = buildProposal("crm.contact.create", { name: "M", email: "m@x.fr" });
    expect(p).not.toHaveProperty("tenantId");
    expect(p).not.toHaveProperty("createdBy");
    expect(ProposalSchema.safeParse({ ...p, tenantId: "t" }).success).toBe(false);
  });

  it("clé d'idempotence dérivée du contenu (même demande → même clé)", () => {
    const a = idempotencyKeyFor("crm.contact.create", { name: "Machin", email: "M@X.fr" });
    const b = idempotencyKeyFor("crm.contact.create", { name: "  machin ", email: "m@x.fr" });
    expect(a).toBe(b);
  });

  it("demandes différentes → clés différentes", () => {
    const a = idempotencyKeyFor("crm.contact.create", { name: "A", email: "a@x.fr" });
    const b = idempotencyKeyFor("crm.contact.create", { name: "B", email: "b@x.fr" });
    expect(a).not.toBe(b);
  });

  it("expirée détectée, non-expirée non", () => {
    const p = buildProposal("crm.contact.create", {});
    expect(isExpired(p)).toBe(false);
    const past = { ...p, expiresAt: new Date(Date.now() - 1000).toISOString() };
    expect(isExpired(past)).toBe(true);
  });

  it("états du cycle couverts par le schéma", () => {
    for (const state of ["incomplete", "awaiting_consent", "approved", "refused", "expired"]) {
      const p = { ...buildProposal("crm.contact.create", {}), state };
      expect(ProposalSchema.safeParse(p).success).toBe(true);
    }
  });

  it("état inconnu refusé", () => {
    const p = { ...buildProposal("crm.contact.create", {}), state: "draft" };
    expect(ProposalSchema.safeParse(p).success).toBe(false);
  });

  it("bornes du contrat respectées (nom 150, email 200)", () => {
    const long = "a".repeat(151);
    expect(() => buildProposal("crm.contact.create", { name: long, email: "m@x.fr" })).not.toThrow();
    // le schéma partiel accepte, la complétion validera au dispatch — mais overlong refusé au parse strict :
    const over = { tool: "crm.contact.create", args: { name: long, email: "m@x.fr" }, state: "incomplete", missingFields: [], expiresAt: new Date().toISOString(), idempotencyKey: "k" };
    expect(ProposalSchema.safeParse(over).success).toBe(false);
  });

  it("projectId invalide refusé (uuid)", () => {
    const p = { ...buildProposal("crm.contact.create", {}), args: { projectId: "pas-un-uuid" } };
    expect(ProposalSchema.safeParse(p).success).toBe(false);
  });
});
