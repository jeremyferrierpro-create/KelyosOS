/**
 * specs/043 E2 — garde croisée **base ↔ code** des listes fermées de tarification (décision **D-7**).
 *
 * Le test **relit le SQL de la migration** : la liste n'est pas comparée à une copie collée dans le
 * test (une copie peut mentir éternellement), elle est comparée à ce que la base **va exiger**.
 * Patron mesuré : `production-pure.test.ts` compare `DELIVERABLE_STATES` à
 * `prd_deliverables_state_chk`.
 *
 * Ce fichier a été **joué rouge avant** que `drizzle/0031_pricing_engine.sql` existe
 * (`log/v6-refs-rouge.log`) : la verte doit venir du SQL, pas d'une éditrice de test.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import {
  BPS_FULL,
  PRICING_CHECK_NAMES,
  PRICING_LISTS,
  diffCodeAgainstSql,
} from "./refs";

const MIGRATION = resolve(process.cwd(), "drizzle/0031_pricing_engine.sql");

/** Les jetons `'…'` de la ligne qui porte la contrainte nommée. `null` = ligne introuvable. */
function sqlListOf(constraintName: string): { line?: string; values?: string[] } {
  let text: string;
  try {
    text = readFileSync(MIGRATION, "utf8");
  } catch {
    return {};
  }
  const line = text.split(/\r?\n/).find((l) => l.includes(constraintName));
  if (!line) return {};
  const values = [...line.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]);
  return { line, values };
}

describe("043 · D-7 — les listes de tarification sont écrites deux fois et comparées", () => {
  it("nomme les sept listes, leurs contraintes, et refuse doublon et casse incohérente", () => {
    const codeKeys = Object.keys(PRICING_LISTS).sort();
    const sqlKeys = Object.keys(PRICING_CHECK_NAMES).sort();
    expect(sqlKeys).toEqual(codeKeys);
    expect(codeKeys).toEqual([
      "family_code",
      "price_version_status",
      "rate_kind",
      "rate_unit",
      "role_code",
      "schedule_trigger",
      "term_code",
    ]);
    for (const [name, list] of Object.entries(PRICING_LISTS)) {
      expect(list.length, name).toBeGreaterThan(0);
      expect(new Set(list).size, `doublon dans ${name}`).toBe(list.length);
      for (const v of list) expect(v, `${name} → ${v}`).toMatch(/^[a-z][a-z0-9_]*$/);
    }
    // L'unité monétaire du moteur, bornée ici pour qu'un « 1 » implicite ne se glisse pas dans un test.
    expect(BPS_FULL).toBe(10_000);
  });

  it("trouve chaque contrainte dans la migration, sur UNE ligne, avec une liste IN (…) fermée", () => {
    const manquantes: string[] = [];
    const malFormees: string[] = [];
    for (const names of Object.values(PRICING_CHECK_NAMES)) {
      for (const constraint of names) {
        const { line, values } = sqlListOf(constraint);
        if (!line) {
          manquantes.push(constraint);
          continue;
        }
        if (!values || values.length === 0 || !/CHECK\s*\(/i.test(line) || !/IN\s*\(/i.test(line)) {
          malFormees.push(`${constraint} · ligne : ${line.trim().slice(0, 120)}`);
        }
      }
    }
    expect(
      { migrationsAbsentes: manquantes, contraintesMalFormees: malFormees },
      "une liste bornée doit être écrite sur une seule ligne pour être mesurable",
    ).toEqual({ migrationsAbsentes: [], contraintesMalFormees: [] });
  });

  it("compare les deux moitiés, dans les deux sens, sans divergence", () => {
    const divergences: string[] = [];
    for (const name of Object.keys(PRICING_LISTS) as (keyof typeof PRICING_LISTS)[]) {
      for (const constraint of PRICING_CHECK_NAMES[name]) {
        const { values } = sqlListOf(constraint);
        const d = diffCodeAgainstSql(PRICING_LISTS[name], values ?? []);
        if (!d.ok) divergences.push(`${constraint} — ${d.message}`);
      }
    }
    expect(divergences).toEqual([]);
  });

  it("SIGNE une divergence : une liste plus large d'un côté n'est pas un état acceptable", () => {
    // La garde serait décorative si rien ne prouve qu'elle mord. Listes fabriquées, migration non touchée.
    const tropLargeEnCode = diffCodeAgainstSql(["a", "b", "c"], ["a", "b"]);
    expect(tropLargeEnCode.ok).toBe(false);
    if (!tropLargeEnCode.ok) {
      expect(tropLargeEnCode.onlyInCode).toEqual(["c"]);
      expect(tropLargeEnCode.onlyInSql).toEqual([]);
      expect(tropLargeEnCode.message).toContain("seulement en code : c");
    }
    const tropLargeEnBase = diffCodeAgainstSql(["a"], ["a", "b"]);
    expect(tropLargeEnBase.ok).toBe(false);
    if (!tropLargeEnBase.ok) {
      expect(tropLargeEnBase.onlyInSql).toEqual(["b"]);
      expect(tropLargeEnBase.message).toContain("seulement en base : b");
    }
    expect(diffCodeAgainstSql(["a", "b"], ["b", "a"]).ok).toBe(true);
  });
});
