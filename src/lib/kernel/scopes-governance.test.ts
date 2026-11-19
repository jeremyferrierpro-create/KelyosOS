/**
 * Feature 046 (D-FK-02, règle A3 / décision D-7) — le modèle des DROITS ajouté par
 * l'unité, et surtout ce qu'il ne donne PAS.
 *
 * Quatre portées nouvelles (`settings:*`, `storage:*`) entrent dans `SCOPE`, donc dans
 * `GRANTABLE_SCOPES` qui en dérive (`operator-account.ts` L42) : aucune liste sœur à
 * maintenir, et c'est ce qui rend le budget « aucune migration » tenable — une portée
 * accordée reste un **acte d'opérateur** (`scripts/operator-account.ts --grant`), pas une
 * ligne SQL.
 *
 * Ce test est l'**épreuve négative** sans laquelle le verrouillage serait faux :
 *  - `DEFAULT_REAL_USER_SCOPES` reste **strictement** les quatre entrées mesurées — une
 *    portée sensible qui « tomberait » dans le défaut rouvrirait D-FK-02 par une autre porte ;
 *  - `OWNER_SCOPES` du premier compte (inscription) ne les reçoit pas non plus ;
 *  - `runtime:read` est **déjà** déclarée : aucune portée jumelle de catalogue n'est créée
 *    (arbitrage G6).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SCOPE } from "./types";
import { DEFAULT_REAL_USER_SCOPES } from "./identities";
import { GRANTABLE_SCOPES } from "@/lib/session/operator-account";

const NEW_SCOPES = [SCOPE.settingsRead, SCOPE.settingsWrite, SCOPE.storageRead, SCOPE.storageWrite];

describe("SCOPE — les portées de la feature 046", () => {
  it("les quatre nouvelles chaînes sont exactement celles du contrat", () => {
    expect(NEW_SCOPES).toEqual(["settings:read", "settings:write", "storage:read", "storage:write"]);
  });

  it("`SCOPE` compte 32 entrées (21 mesurées + 4 de 046 + 2 vocales + os:execute + 2 aidf de 065 + 2 atelier de 069), et les nouvelles sont accordables", () => {
    // 060 (P084/C-133) : voice:read/voice:write ajoutées — même règle A3, hors défaut.
    // 060 (T030/FR-009) : os:execute ajoutée — parler n'est pas piloter le poste.
    // 065 (P089/phase 3, FR-009) : aidf:read/aidf:write — harnais de gouvernance,
    // délivrées par la migration 0045 aux porteurs d'os:execute, jamais par défaut.
    // 069 (P097, T001) : atelier:read/atelier:write — usine à projet web,
    // délivrées par la migration 0050 aux porteurs de project:write, jamais par défaut.
    expect(Object.values(SCOPE)).toHaveLength(32);
    for (const s of NEW_SCOPES) expect(GRANTABLE_SCOPES).toContain(s);
    expect(GRANTABLE_SCOPES).toContain(SCOPE.voiceRead);
    expect(GRANTABLE_SCOPES).toContain(SCOPE.voiceWrite);
    expect(GRANTABLE_SCOPES).toContain(SCOPE.osExecute);
    expect(GRANTABLE_SCOPES).toContain(SCOPE.aidfRead);
    expect(GRANTABLE_SCOPES).toContain(SCOPE.aidfWrite);
    expect(GRANTABLE_SCOPES).toContain(SCOPE.atelierRead);
    expect(GRANTABLE_SCOPES).toContain(SCOPE.atelierWrite);
    expect(DEFAULT_REAL_USER_SCOPES).not.toContain(SCOPE.aidfRead);
    expect(DEFAULT_REAL_USER_SCOPES).not.toContain(SCOPE.aidfWrite);
    expect(DEFAULT_REAL_USER_SCOPES).not.toContain(SCOPE.atelierRead);
    expect(DEFAULT_REAL_USER_SCOPES).not.toContain(SCOPE.atelierWrite);
  });

  it("aucune portée jumelle de catalogue : `runtime:read` est l'unique portée des trois voies (G6)", () => {
    expect(SCOPE.runtimeRead).toBe("runtime:read");
    const catalogueLikes = Object.values(SCOPE).filter(
      (s) => /catalogue|engine|skill/i.test(s),
    );
    expect(catalogueLikes).toEqual([]);
  });
});

describe("A3 — le défaut d'un compte réel NE s'élargit pas (D-7)", () => {
  it("DEFAULT_REAL_USER_SCOPES reste épinglé à ses quatre entrées", () => {
    expect([...DEFAULT_REAL_USER_SCOPES].sort()).toEqual(
      ["identity:read", "mail:read", "mission:read", "notification:read"].sort(),
    );
    expect(DEFAULT_REAL_USER_SCOPES).toHaveLength(4);
  });

  it("aucune portée sensible de 046 n'entre dans le défaut", () => {
    for (const s of NEW_SCOPES) expect(DEFAULT_REAL_USER_SCOPES).not.toContain(s);
  });

  it("le premier compte inscrit (OWNER_SCOPES) ne reçoit pas settings:/storage: non plus", () => {
    // `OWNER_SCOPES` est privé à la route ; son bloc est donc lu dans la source.
    // La liste est de plus épinglée `toEqual` par `auth/register/route.test.ts` : y
    // glisser une portée 046 ferait rougir DEUX tests, pas un.
    const src = readFileSync(resolve(process.cwd(), "src/app/api/auth/register/route.ts"), "utf8");
    const block = /const OWNER_SCOPES = \[[\s\S]*?\];/.exec(src)?.[0] ?? "";
    expect(block).toContain("runtime:read");
    for (const s of NEW_SCOPES) expect(block).not.toContain(s);
  });
});
