/**
 * LOT 24 — Contrat HTTP de la route RÉELLE `/api/runtime/engines`.
 *
 * Le contrat des moteurs était prouvé en E2E (LOT 23 C1) et côté client (unit
 * mocké, LOT 22). Il manquait un verrou au SEUL niveau frontière HTTP de cette
 * route. Ce fichier (environment node, AUCUNE base) exerce le gestionnaire `GET`
 * réellement exposé et fige les invariants exigés par LOT 24 §5 « Catalogue des
 * moteurs » :
 *   - le chemin réellement servi répond le statut attendu (200) ;
 *   - le schéma de réponse reste compatible avec les consommateurs ;
 *   - les 28 moteurs historiques restent présents (aucun candidat 29–60 inventé) ;
 *   - les statuts d'implémentation/validation ne sont pas artificiellement élevés
 *     (valeurs issues de l'enum du catalogue, pas une chaîne gonflée) ;
 *   - aucun champ sensible interne (`path`/`scripts`/`provenance`/secret) ne fuit.
 *
 * Sans header `Authorization`, `resolveAuth` LÈVE avant tout accès base (fail
 * closed) → la route retombe sur sa branche NON authentifiée (liste de base,
 * `authenticated:false`), déterministe et sans dépendance réseau.
 */
import { describe, it, expect } from "vitest";
import { GET } from "./route";
import * as route from "./route";

const VALIDATION = new Set([
  "UNVALIDATED", "UNIT-PASSED", "INTEGRATION-PASSED", "E2E-PASSED",
  "PROVEN-LIVE", "CONTRACT-PROVEN", "NOT_PROVEN", "MISSING",
]);
const IMPLEMENTATION = new Set([
  "PLANNED", "SCAFFOLDED", "IMPLEMENTED", "INTEGRATED",
  "TESTED", "PROVEN", "BLOCKED", "DEPRECATED",
]);

function req(path: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost${path}`, init);
}

describe("GET /api/runtime/engines (route réelle, LOT 24)", () => {
  it("sans session → 200 non authentifié, contrat des moteurs conservé (28 historiques + intégrité)", async () => {
    const res = await GET(req("/api/runtime/engines"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.authenticated).toBe(false);
    expect(Array.isArray(body.engines)).toBe(true);
    // 28 moteurs historiques + le moteur d'intégrité RÉEL (ADR-0003 réversibilité).
    expect(body.engines).toHaveLength(29);
  });

  it("le schéma de réponse reste compatible avec les consommateurs (LOT 22)", async () => {
    const res = await GET(req("/api/runtime/engines"));
    const body = await res.json();
    for (const e of body.engines) {
      for (const key of [
        "id", "name", "family", "implementationStatus", "validationStatus",
        "toolCount", "skillCount", "canExecuteNow", "description",
        "responsibilities", "dependencies", "limitations",
      ]) {
        expect(e).toHaveProperty(key);
      }
    }
  });

  it("les statuts ne sont PAS artificiellement élevés (valeurs d'enum réelles)", async () => {
    const res = await GET(req("/api/runtime/engines"));
    const body = await res.json();
    for (const e of body.engines) {
      expect(VALIDATION.has(e.validationStatus)).toBe(true);
      expect(IMPLEMENTATION.has(e.implementationStatus)).toBe(true);
    }
  });

  it("aucun champ interne sensible ne transite (path/scripts/provenance/secret)", async () => {
    const res = await GET(req("/api/runtime/engines"));
    const text = await res.text();
    expect(text).not.toMatch(/"path"\s*:/);
    expect(text).not.toMatch(/"scripts"\s*:/);
    expect(text).not.toMatch(/"provenance"\s*:/);
    expect(text).not.toMatch(/"secret"/i);
  });

  it("la route n'expose QUE GET (les méthodes non prises en charge ne contournent pas le contrat)", () => {
    expect(typeof route.GET).toBe("function");
    expect((route as Record<string, unknown>).POST).toBeUndefined();
    expect((route as Record<string, unknown>).PUT).toBeUndefined();
    expect((route as Record<string, unknown>).PATCH).toBeUndefined();
    expect((route as Record<string, unknown>).DELETE).toBeUndefined();
  });
});
