import { describe, expect, it } from "vitest";
import { APPS, APP_MAP } from "@/lib/apps";
import { APP_ACTIONS } from "@/lib/apps/actions";
import {
  APP_NOT_APPLICABLE,
  catalogAuditRows,
  catalogSummary,
  describeAppActions,
} from "./catalog-audit";

describe("catalog-audit (specs/072 FR-001/007)", () => {
  it("chaque app a ≥1 action ou un NOT_APPLICABLE motivé", () => {
    const covered = new Set(APP_ACTIONS.map((a) => a.app));
    for (const app of APPS) {
      const ok = covered.has(app.id) || APP_NOT_APPLICABLE[app.id];
      expect(ok, `app ${app.id} sans action ni NOT_APPLICABLE`).toBeTruthy();
    }
  });

  it("code et terminal sont NOT_APPLICABLE avec motivation", () => {
    expect(APP_NOT_APPLICABLE.code).toMatch(/client|backend/i);
    expect(APP_NOT_APPLICABLE.terminal).toMatch(/os|persist/i);
  });

  it("describeAppActions rend les intents réels du registre", () => {
    const crm = describeAppActions("crm");
    expect(crm).toContain("contact");
    expect(crm).toContain("pipeline");
    const all = describeAppActions("all");
    expect(all).toContain(APP_MAP.crm.name);
    expect(all).toMatch(/atelier/i);
  });

  it("describeAppActions(app inconnu) → message honnête", () => {
    expect(describeAppActions("inconnu" as never)).toMatch(/connais pas/i);
  });

  it("catalogSummary compte les apps et actions réelles", () => {
    const s = catalogSummary();
    expect(s).toContain(String(APP_ACTIONS.length));
    expect(s).toContain(String(APPS.length));
  });

  it("catalogAuditRows : une ligne par action, app+route+accès présents", () => {
    const rows = catalogAuditRows();
    expect(rows.length).toBe(APP_ACTIONS.length);
    for (const r of rows) {
      expect(r.app).toBeTruthy();
      expect(r.route).toMatch(/\/api\//);
      expect(["read", "write"]).toContain(r.access);
    }
  });
});
