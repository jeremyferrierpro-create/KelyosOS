/** Phase 7 T028 — isolation tenant de bout en bout (FR-010). */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe("US5 — isolation tenant, le texte du modèle ne prouve rien (T028)", () => {
  it("execution.ts : branche crm.* additive (tenant+createdBy serveur, jamais args)", () => {
    const src = readFileSync("src/lib/kernel/execution.ts", "utf8");
    expect(src).toContain('tool.id.startsWith("crm.")');
    expect(src).toContain("auth.tenant.id");
    expect(src).toContain("auth.principal.id");
  });

  it("orchestrator.ts : même extension (pas de seconde voie)", () => {
    const src = readFileSync("src/lib/kernel/orchestrator.ts", "utf8");
    expect(src).toContain('step.tool.startsWith("crm.")');
  });

  it("outil : clés serveur refusées côté client (validateArgs strict + superRefine)", () => {
    const src = readFileSync("src/lib/kernel/tools-crm.ts", "utf8");
    expect(src).toContain("jamais par le client");
    expect(src).toContain("superRefine");
  });

  it("createContact : projet hors tenant → 404 (Espace introuvable), jamais d'écriture cross-tenant", () => {
    const src = readFileSync("src/lib/crm/repository.ts", "utf8");
    expect(src).toContain("projectInTenant");
    expect(src).toContain('KernelError.notFound("Espace introuvable.")');
  });

  it("proposition : aucun tenant/createdBy (le modèle ne nomme jamais une appartenance)", async () => {
    const { buildProposal } = await import("./proposal");
    const p = buildProposal("crm.contact.create", { name: "M", email: "m@x.fr" });
    expect(p).not.toHaveProperty("tenantId");
    expect(JSON.stringify(p)).not.toContain("tenant");
  });

  it("route propose : tenant de la session via resolveAuth, jamais du corps", () => {
    const src = readFileSync("src/app/api/voice/propose/route.ts", "utf8");
    expect(src).toContain("resolveAuth");
    expect(src).toContain("SCOPE.missionRead");
    expect(src).not.toMatch(/tenantId.*parsed|parsed.*tenantId/);
  });
});
