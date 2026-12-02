/**
 * specs/069 T005 — le dépôt Atelier sur un faux **fidèle** au pilote Neon
 * (`src/lib/db/faithful-fake.ts`, patron `crm/followups-store.test.ts`).
 *
 * CE QUE CES TESTS VERROUILLENT : la place de (tenant_id, principal_id)
 * dans chaque clause WHERE, la forme atomique `UPDATE … WHERE state IN …
 * RETURNING` de `transitionStep`, et le 404/409 rendu quand la base ne
 * rend rien. Les CHECK, la FK composite et l'index partiel `running` ne
 * sont établis que sur Neon réel (preuve live `check-atelier-*.ts`).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = await vi.hoisted(async () => {
  const mod = await import("@/lib/db/faithful-fake");
  return mod.createFaithfulFake();
});

vi.mock("@/lib/db", () => ({
  isDatabaseConfigured: () => h.data["configured"] !== false,
  getDb: () => h.db(),
}));

import { KernelError } from "@/lib/kernel/errors";
import {
  assertDocPath,
  assertUuid,
  ensureSubStep,
  getDoc,
  getProjectDetail,
  isSubStepKey,
  transitionStep,
  transitionSubStep,
} from "./store";

const TENANT = "00000000-0000-4000-8000-00000000000a";
const VOISIN = "00000000-0000-4000-8000-00000000000b";
const PRINCIPAL = "33333333-3333-4333-8333-333333333333";
const PROJECT = "44444444-4444-4444-8444-444444444444";

function etapeRow(sur: Record<string, unknown> = {}) {
  return {
    id: "66666666-6666-4666-8666-666666666666",
    project_id: PROJECT,
    tenant_id: TENANT,
    principal_id: PRINCIPAL,
    key: "specify",
    state: "pending",
    artifact_ref: null,
    attempts: 0,
    blocked_reason: null,
    started_at: null,
    finished_at: null,
    created_at: "2026-11-17T00:00:00.000Z",
    updated_at: "2026-11-17T00:00:00.000Z",
    ...sur,
  };
}

beforeEach(() => h.reset());

describe("transitionStep — atomicité et isolement", () => {
  it("l'UPDATE porte tenant+principal+projet+clé+états sources dans le WHERE, et RETURNING", async () => {
    h.rows([etapeRow({ state: "running", attempts: 1, started_at: "2026-11-17T01:00:00.000Z" })]);
    const step = await transitionStep(TENANT, PRINCIPAL, PROJECT, "specify", ["pending", "blocked", "failed"], {
      state: "running",
      startedAt: new Date("2026-11-17T01:00:00.000Z"),
      incrementAttempts: true,
    });

    const sql = h.sqlAt(0);
    expect(sql).toMatch(/update "prd_project_steps"/i);
    expect(sql).toMatch(/"tenant_id" =/);
    expect(sql).toMatch(/"principal_id" =/);
    expect(sql).toMatch(/"project_id" =/);
    expect(sql).toMatch(/"key" =/);
    expect(sql).toMatch(/"state" in/i);
    expect(sql).toMatch(/returning/i);
    // attempts = attempts + 1, jamais une valeur figée
    expect(sql).toMatch(/attempts.*\+.*1/i);
    // tenant ET principal bornés dans les paramètres (l'UPDATE pose le SET
    // avant le WHERE : l'ordre des paramètres n'est pas le WHERE d'abord).
    expect(h.paramsAt(0)).toContain(TENANT);
    expect(h.paramsAt(0)).toContain(PRINCIPAL);
    expect(h.paramsAt(0)).toContain(PROJECT);
    expect(step.state).toBe("running");
    expect(step.attempts).toBe(1);
  });

  it("zéro ligne rendue = 409 conflict, pas un état inventé", async () => {
    h.rows([]);
    await expect(
      transitionStep(TENANT, PRINCIPAL, PROJECT, "specify", ["pending"], { state: "running" }),
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("une transition depuis un état non admis est refusée par la base → 409", async () => {
    h.rows([]); // UPDATE … WHERE state IN ('running') ne matche pas un 'done'
    await expect(
      transitionStep(TENANT, PRINCIPAL, PROJECT, "specify", ["running"], { state: "done" }),
    ).rejects.toMatchObject({ code: "conflict" });
  });
});

describe("getProjectDetail / getDoc — 404 structurel", () => {
  it("projet absent ou d'un autre tenant : les DEUX rendent 404", async () => {
    h.rows([]); // select projet filtré tenant+principal → rien
    await expect(getProjectDetail(VOISIN, PRINCIPAL, PROJECT)).rejects.toMatchObject({ code: "not_found" });
    expect(h.paramsAt(0).slice(0, 3)).toEqual([PROJECT, VOISIN, PRINCIPAL]);
  });

  it("doc absent : 404 ; le WHERE porte projet+tenant+principal+path", async () => {
    h.rows([]);
    await expect(getDoc(TENANT, PRINCIPAL, PROJECT, "docs/cdc.md")).rejects.toMatchObject({ code: "not_found" });
    const sql = h.sqlAt(0);
    expect(sql).toMatch(/"prd_project_docs"/);
    expect(sql).toMatch(/"tenant_id" =/);
    expect(sql).toMatch(/"principal_id" =/);
    expect(sql).toMatch(/"path" =/);
    expect(h.paramsAt(0)).toContain("docs/cdc.md");
  });
});

describe("gardes de forme", () => {
  it("assertUuid refuse un id non-uuid en 400 avant tout SQL", () => {
    expect(() => assertUuid("pas-un-uuid", "projet")).toThrowError(KernelError);
    expect(() => assertUuid("pas-un-uuid", "projet")).toThrowError(/Identifiant invalide/);
  });

  it("assertDocPath n'accepte que docs/*.md sans ..", () => {
    expect(assertDocPath("docs/cdc.md")).toBe("docs/cdc.md");
    for (const bad of ["../secret.md", "docs/../x.md", "docs/cdc.txt", "docs//cdc.md", "docs/cdc.md/extra"]) {
      // « docs/cdc.md/extra » contient « / » final non .md → refusé ; « docs//cdc.md » → refusé par la regex
      expect(() => assertDocPath(bad)).toThrowError(/Chemin de document invalide/);
    }
  });
});

describe("sous-étapes generate.* (spec 081)", () => {
  const SUB = "generate.metier";

  it("isSubStepKey : préfixe generate. + ≤30 car., jamais canonique", () => {
    expect(isSubStepKey("generate.squelette")).toBe(true);
    expect(isSubStepKey("generate")).toBe(false);
    expect(isSubStepKey("specify")).toBe(false);
    expect(isSubStepKey(`generate.${"x".repeat(30)}`)).toBe(false);
  });

  it("ensureSubStep refuse une clé non sous-étape avant tout SQL", async () => {
    await expect(ensureSubStep(TENANT, PRINCIPAL, PROJECT, "specify")).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("ensureSubStep : absent → SELECT puis INSERT pending scopé tenant+principal", async () => {
    h.rows([]); // select → absent
    h.rows([etapeRow({ key: SUB, state: "pending" })]); // insert returning
    const s = await ensureSubStep(TENANT, PRINCIPAL, PROJECT, SUB);
    expect(s.key).toBe(SUB);
    expect(s.state).toBe("pending");
    const ins = h.sqlAt(1);
    expect(ins).toMatch(/insert into "prd_project_steps"/i);
    expect(h.paramsAt(1)).toContain(SUB);
    expect(h.paramsAt(1)).toContain(TENANT);
    expect(h.paramsAt(1)).toContain(PRINCIPAL);
  });

  it("ensureSubStep : existant → retourné sans INSERT", async () => {
    h.rows([etapeRow({ key: SUB, state: "done", artifact_ref: "files:3" })]);
    const s = await ensureSubStep(TENANT, PRINCIPAL, PROJECT, SUB);
    expect(s.state).toBe("done");
    expect(h.statements ?? []).toBeDefined();
    // Un seul statement : le SELECT.
    expect(h.sqlAt(1)).toBe("");
  });

  it("transitionSubStep : même WHERE atomique que transitionStep, clé string", async () => {
    h.rows([etapeRow({ key: SUB, state: "running" })]);
    const s = await transitionSubStep(TENANT, PRINCIPAL, PROJECT, SUB, ["pending", "blocked", "failed"], {
      state: "running",
      startedAt: new Date("2026-11-29T00:00:00.000Z"),
      incrementAttempts: true,
    });
    expect(s.state).toBe("running");
    const sql = h.sqlAt(0);
    expect(sql).toMatch(/update "prd_project_steps"/i);
    expect(sql).toMatch(/"state" in/i);
    expect(sql).toMatch(/returning/i);
    expect(h.paramsAt(0)).toContain(SUB);
    expect(h.paramsAt(0)).toContain(TENANT);
  });

  it("transitionSubStep : zéro ligne → 409 conflict", async () => {
    h.rows([]);
    await expect(
      transitionSubStep(TENANT, PRINCIPAL, PROJECT, SUB, ["running"], { state: "done" }),
    ).rejects.toMatchObject({ code: "conflict" });
  });
});
