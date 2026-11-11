/**
 * Feature 046 (D-FK-02, décision D-6) — la trace `[governance]`.
 *
 * Le chantier C-102 demandait un « journal des tentatives refusées » ; le budget du défaut
 * interdit toute migration, et il n'existe **aucune** table d'audit HTTP (`kernel_mission_events`
 * et `agent_logs` sont rattachées à une mission, mesuré `schema.ts` L412 / L148–162). La forme
 * livrée est donc une **trace serveur corrélée**, pas un historique en base — et ce test fige
 * exactement cette frontière :
 *  - un 401 et un 403 écrivent **une** ligne `[governance]` nommant route, code machine et
 *    corrélation ;
 *  - le `correlationId` de la ligne **égale** celui de l'enveloppe rendue (l'usage réel d'un
 *    journal de refus : recouper une réponse et sa trace) ;
 *  - la ligne ne contient **ni** le message de l'erreur, **ni** le corps, **ni** un jeton ;
 *  - une panne interne (500) n'écrit **pas** de `[governance]` : ce n'est pas un refus ;
 *  - `baseContext` renseigne `route` à partir du chemin servi.
 */
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "./http";
import { KernelError } from "./errors";
import { CORRELATION_HEADER } from "./config";
import type { RuntimeContext } from "./types";

function ctx(route: string, correlationId = "corr-0123"): RuntimeContext {
  return { correlationId, receivedAt: new Date().toISOString(), route, auth: null };
}

/** Les appels capturés sont typés : ce fichier doit rester lu par `tsc`, pas seulement par vitest. */
const warnFn = vi.fn((...args: unknown[]) => {
  void args; // signature exigée par `console.warn` ; le test ne lit que `mock.calls`.
});
let warnSpy: MockInstance;

beforeEach(() => {
  warnFn.mockClear();
  warnSpy = vi.spyOn(console, "warn").mockImplementation(warnFn);
});
afterEach(() => {
  warnSpy.mockRestore();
  vi.restoreAllMocks();
});

function governanceLines(): string[] {
  return warnFn.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith("[governance]"));
}

describe("trace [governance] dans runGuarded (T008)", () => {
  it("un refus 401 écrit UNE ligne nommant route, code et corrélation", async () => {
    await runGuarded(ctx("/api/settings"), () => {
      throw KernelError.unauthorized("Jeton d'accès requis.");
    });
    const lines = governanceLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("route=/api/settings");
    expect(lines[0]).toContain("code=unauthorized");
    expect(lines[0]).toContain("correlationId=corr-0123");
  });

  it("un refus 403 écrit la ligne avec le code machine `forbidden`", async () => {
    await runGuarded(ctx("/api/storage", "corr-403"), () => {
      throw KernelError.forbidden("Permission requise : storage:write.");
    });
    expect(governanceLines()[0]).toContain("route=/api/storage");
    expect(governanceLines()[0]).toContain("code=forbidden");
  });

  it("la corrélation tracée EST celle de l'enveloppe rendue (recoupement, pas deux journaux)", async () => {
    const res = await runGuarded(ctx("/api/settings", "corr-commune"), () => {
      throw KernelError.forbidden("Permission requise : settings:read.");
    });
    const body = await res.json();
    expect(body.correlationId).toBe("corr-commune");
    expect(res.headers.get(CORRELATION_HEADER)).toBe("corr-commune");
    expect(governanceLines()[0]).toContain("correlationId=corr-commune");
  });

  it("la ligne ne fuit NI le message de l'erreur, NI un jeton, NI un corps", async () => {
    await runGuarded(ctx("/api/settings"), () => {
      throw new KernelError("unauthorized", "Session invalide pour le jeton sk-SUPERSECRET-0123456789.");
    });
    const line = governanceLines()[0];
    expect(line).not.toContain("sk-SUPERSECRET");
    expect(line).not.toContain("Session invalide");
  });

  it("une panne interne (500) n'est PAS un refus : aucune ligne [governance]", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await runGuarded(ctx("/api/settings"), () => {
      throw new Error("connexion SQL perdue");
    });
    expect(res.status).toBe(500);
    expect(governanceLines()).toHaveLength(0);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it("baseContext renseigne `route` depuis le chemin réellement servi", () => {
    const req = new NextRequest("http://localhost:3777/api/runtime/catalogue/skills");
    expect(baseContext(req).route).toBe("/api/runtime/catalogue/skills");
  });
});
