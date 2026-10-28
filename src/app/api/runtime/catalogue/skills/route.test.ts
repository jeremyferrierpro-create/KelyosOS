/**
 * LOT 23 — Régression automatisée du défaut découvert en E2E.
 *
 * Le parcours navigateur a révélé que `/api/runtime/catalogue/skills` répondait
 * 404 : le sous-chemin n'existait que comme `case` dans le `switch` de
 * `catalogue/route.ts`, or l'App Router ne route PAS un chemin imbriqué via un
 * unique `route.ts`. Les tests unitaires LOT 22 MOCKAIENT `fetch` et n'ont donc
 * jamais pu le détecter. Ce verrou unitaire (node) exerce le VRAI gestionnaire
 * `GET` du route et fige les deux invariants du correctif :
 *   1. le endpoint résout et renvoie 200 avec la liste (pas de 404/dead-switch) ;
 *   2. la frontière API ne fuit AUCUN champ interne (`path`/`scripts`/`provenance`).
 *
 * Il ne remplace PAS la preuve navigateur (C5/C6 du spec LOT 23) : il empêche la
 * réapparition silencieuse de la 404 et de la fuite de chemins.
 */
import { describe, it, expect } from "vitest";
import { GET } from "./route";
import * as route from "./route";
import { SKILLS } from "@/lib/catalogue/skills";

describe("GET /api/runtime/catalogue/skills (route réel, LOT 23)", () => {
  it("résout et renvoie 200 avec l'inventaire (non-404 : le chemin imbriqué vit)", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.skills)).toBe(true);
    expect(body.skills.length).toBeGreaterThan(0);
    expect(body.count).toBe(body.skills.length);
    // Le nombre reflète la source de vérité (SKILLS), sans invention.
    expect(body.skills.length).toBe(SKILLS.length);
  });

  it("ne fait JAMAIS transiter path / scripts / provenance à la frontière réseau", async () => {
    const res = await GET();
    const text = await res.text();
    expect(text).not.toMatch(/"path"\s*:/);
    expect(text).not.toMatch(/"scripts"\s*:/);
    expect(text).not.toMatch(/"provenance"\s*:/);
    expect(text).not.toMatch(/\.agent\/skills/);
    // Pas de chemin absolu Windows/POSIX dans le payload.
    expect(text).not.toMatch(/[A-Za-z]:\\\\/);
    expect(text).not.toMatch(/\/home\/[a-z]/i);
  });

  it("count aligné sur l'inventaire réel (37 skills, sans modification de l'inventaire)", async () => {
    const res = await GET();
    const body = await res.json();
    expect(body.count).toBe(SKILLS.length);
    expect(body.count).toBe(37);
  });

  it("LOT 24 : seule GET est exposée (les méthodes non prises en charge ne contournent pas le contrat)", () => {
    // La route dédiée est l'UNIQUE source de vérité des skills (branche morte du
    // fichier parent supprimée en LOT 24). Aucun handler additionnel ne doit exister,
    // faute de quoi une méthode non prévue pourrait servir un payload non assaini.
    expect(typeof route.GET).toBe("function");
    expect((route as Record<string, unknown>).POST).toBeUndefined();
    expect((route as Record<string, unknown>).PUT).toBeUndefined();
    expect((route as Record<string, unknown>).PATCH).toBeUndefined();
    expect((route as Record<string, unknown>).DELETE).toBeUndefined();
  });
});
