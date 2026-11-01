/**
 * 039 · T007 — Tests du service `resolveRootForMission`.
 *
 * Le module pur `root.ts` éprouve déjà les 8 refus de LA DÉCISION (T003/T004). Ces tests
 * n'éprouvent que ce que le pur NE PEUT PAS voir : les SOURCES et le BRANCHEMENT —
 *  - la mission sans `projectId` → refus avant même de toucher la base ;
 *  - le mode sans base → `project_root_missing` (rien n'est résolu, jamais de repli) ;
 *  - `kernel_projects` sans ligne (id inconnu OU autre tenant) → `project_not_found`
 *    (FR-006 : le MÊME refus, aucune fuite d'existence) ;
 *  - le renvoi fidèle des refus du pur une fois la racine déclarée lue en base.
 *
 * `getDb`/`isDatabaseConfigured` sont simulés ; `kernelProjects` reste le VRAI objet de
 * schéma (pour qu'`eq(...)` construise une requête valide). `workshopRoot` vient de
 * `process.env`, et les sondes `isDirectory`/`realpath` touchent un `mkdtemp` RÉEL —
 * un confinement prouvé sur du vrai disque, pas sur une promesse.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const state = vi.hoisted(() => ({
  dbConfigured: true,
  rows: [] as Array<{ workspaceRoot: string | null }>,
}));

vi.mock("@/lib/db", async () => {
  const actual = await vi.importActual<typeof import("@/lib/db")>("@/lib/db");
  return {
    ...actual,
    isDatabaseConfigured: () => state.dbConfigured,
    getDb: () => ({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: () => Promise.resolve(state.rows),
          }),
        }),
      }),
    }),
  };
});

import { resolveRootForMission } from "./service";

const TENANT = "tenant-aaaaaaaa-0000-0000-0000-000000000001";
const PROJECT = "project-bbbbbbbb-0000-0000-0000-000000000002";

let workshop = "";

beforeEach(() => {
  state.dbConfigured = true;
  state.rows = [];
  // Racine mère RÉELLE sous le tmpdir, hors de tout dépôt (D2/FR-010).
  workshop = realpathSync(mkdtempSync(path.join(tmpdir(), "kelyos-atelier-")));
});

afterEach(() => {
  vi.unstubAllEnvs();
  if (workshop) rmSync(workshop, { recursive: true, force: true });
});

describe("039 T007 — resolveRootForMission : la mission sans projet ne s'exécute pas", () => {
  it("projectId absent → project_root_missing, sans consulter la base", async () => {
    state.dbConfigured = true;
    state.rows = [{ workspaceRoot: workshop }]; // même si une racine « existe »
    const res = await resolveRootForMission(TENANT, undefined);
    expect(res).toEqual({ ok: false, refusal: "project_root_missing" });
  });

  it("mode sans base + projectId → project_root_missing (jamais de repli sur cwd)", async () => {
    state.dbConfigured = false;
    vi.stubEnv("KELYOS_WORKSHOP_ROOT", workshop);
    const res = await resolveRootForMission(TENANT, PROJECT);
    expect(res).toEqual({ ok: false, refusal: "project_root_missing" });
  });

  it("aucune ligne kernel_projects (id inconnu OU autre tenant) → project_not_found", async () => {
    vi.stubEnv("KELYOS_WORKSHOP_ROOT", workshop);
    state.rows = []; // le WHERE tenant du serveur rend 0 ligne pour un projet étranger
    const res = await resolveRootForMission(TENANT, PROJECT);
    expect(res).toEqual({ ok: false, refusal: "project_not_found" });
  });

  it("racine mère non configurée → workshop_root_missing (refus du pur renvoyé)", async () => {
    vi.stubEnv("KELYOS_WORKSHOP_ROOT", "");
    state.rows = [{ workspaceRoot: path.join(workshop, "projet") }];
    const res = await resolveRootForMission(TENANT, PROJECT);
    expect(res).toEqual({ ok: false, refusal: "workshop_root_missing" });
  });

  it("projet provisionné mais workspace_root NULL → project_root_missing", async () => {
    vi.stubEnv("KELYOS_WORKSHOP_ROOT", workshop);
    state.rows = [{ workspaceRoot: null }];
    const res = await resolveRootForMission(TENANT, PROJECT);
    expect(res).toEqual({ ok: false, refusal: "project_root_missing" });
  });

  it("racine déclarée HORS atelier → root_outside_workshop", async () => {
    const autre = realpathSync(mkdtempSync(path.join(tmpdir(), "kelyos-ailleurs-")));
    try {
      vi.stubEnv("KELYOS_WORKSHOP_ROOT", workshop);
      state.rows = [{ workspaceRoot: autre }];
      const res = await resolveRootForMission(TENANT, PROJECT);
      expect(res).toEqual({ ok: false, refusal: "root_outside_workshop" });
    } finally {
      rmSync(autre, { recursive: true, force: true });
    }
  });
});

describe("039 T007 — resolveRootForMission : nominal confiné", () => {
  it("projet provisionné DANS l'atelier → racine résolue (chemin réel)", async () => {
    const declared = path.join(workshop, "projet");
    mkdirSync(declared, { recursive: true });
    vi.stubEnv("KELYOS_WORKSHOP_ROOT", workshop);
    state.rows = [{ workspaceRoot: declared }];
    const res = await resolveRootForMission(TENANT, PROJECT);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.root).toBe(realpathSync(declared));
      expect(res.relative).toBe("projet");
    }
  });
});
