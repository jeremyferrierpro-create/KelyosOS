/**
 * LOT 24 — Contrat de la route parent `/api/runtime/catalogue`.
 *
 * Verrouille la correction LOT 24 : la branche morte `skills` du `switch(segment)`
 * (qui renvoyait un `SKILLS` BRUT, non assaini) a été supprimée. L'App Router ne
 * route de toute façon ce fichier QUE pour le chemin exact `/api/runtime/catalogue`
 * (→ rapport de couverture). Ces tests (environment node, pur, aucune base) :
 *   - confirment que le chemin réellement servi renvoie le rapport de couverture
 *     (29 moteurs / 37 skills réels, non surévalués) ;
 *   - prouvent qu'un pathname de type sous-chemin `.../skills` ne RETOMBE plus sur
 *     une liste de skills : il atteint la branche `default` (couverture) et ne
 *     fuit AUCUN `path`/`scripts`/`provenance` — la source de vérité des skills
 *     est désormais UNIQUEMENT la route dédiée `skills/route.ts` (assainie) ;
 *   - verrouillent le contrat de méthode : seule `GET` est exposée.
 */
import { describe, it, expect } from "vitest";
import { GET } from "./route";
import * as route from "./route";

function req(path: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost${path}`, init);
}

describe("GET /api/runtime/catalogue (route parent, LOT 24)", () => {
  it("chemin réellement servi → 200 rapport de couverture (29/37, non surévalués)", async () => {
    const res = await GET(req("/api/runtime/catalogue"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.generatedAt).toBeTruthy();
    expect(body.totals.engines).toBe(29);
    expect(body.totals.skills).toBe(37);
  });

  it("branche `skills` morte supprimée : un pathname .../catalogue/skills ne renvoie PLUS de liste de skills", async () => {
    const res = await GET(req("/api/runtime/catalogue/skills"));
    expect(res.status).toBe(200);
    const body = await res.json();
    // On retombe sur la branche `default` (couverture), JAMAIS sur l'ancienne
    // liste brute `{ skills: SKILLS }` qui fuitait les champs internes.
    expect(body.skills).toBeUndefined();
    expect(body.totals).toBeTruthy();
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/"path"\s*:/);
    expect(text).not.toMatch(/"scripts"\s*:/);
    expect(text).not.toMatch(/"provenance"\s*:/);
  });

  it("seule GET est exposée (aucune méthode additionnelle ne contourne le contrat)", () => {
    expect(typeof route.GET).toBe("function");
    expect((route as Record<string, unknown>).POST).toBeUndefined();
    expect((route as Record<string, unknown>).PUT).toBeUndefined();
    expect((route as Record<string, unknown>).PATCH).toBeUndefined();
    expect((route as Record<string, unknown>).DELETE).toBeUndefined();
  });
});
