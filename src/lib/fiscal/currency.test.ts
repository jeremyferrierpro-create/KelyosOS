/**
 * Feature 027 — test 8 du plan : la **devise dite par la donnée**.
 *
 * Les attentes du plan : EUR / BGN / HUF acceptés (unité 2), JPY refusé **nommément**. Ce qui rend
 * le test utile n'est pas la liste des accepts — c'est qu'il empêche le `× 100` universel de
 * `src/lib/erp/money.ts` de s'appliquer à une devise qui n'a pas de sous-unité. Un écart monétaire
 * sur une facture ne se rattrape pas en silence.
 *
 * Le test croise aussi le **fichier de migration** : les unités mineures comptées dans
 * `drizzle/0022_party_and_seller.sql` doivent rester celles qui ont été **mesurées** en base le
 * 30/10/2026 (`DEVISES semées: 41 (unité 0: 5, unité 3: 2)`). Si quelqu'un modifiait la semence
 * sans le dire, cette assertion tombe — au lieu qu'un document soit émis dans une unité que le
 * moteur ne sait pas compter.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  MONEY_MINOR_UNIT,
  assertMinorUnit,
  currencyDecimals,
  isCurrencyCode,
  type CurrencyLike,
} from "./currency";

/** Les lignes `ref_currencies` réellement semées, relevées dans le fichier de migration. */
function devisesSemées(): CurrencyLike[] {
  const sql = readFileSync(
    new URL("../../../drizzle/0022_party_and_seller.sql", import.meta.url),
    "utf8",
  );
  const bloc = sql.slice(
    sql.indexOf('INSERT INTO "ref_currencies"'),
    sql.indexOf('ON CONFLICT ("code") DO NOTHING'),
  );
  const lignes = [...bloc.matchAll(/^\s*\('([A-Z]{3})', '(\d{3})', (\d),/gm)];
  return lignes.map(([, code, numericCode, minor]) => ({ code, numericCode, minorUnit: Number(minor) }));
}

function devise(code: string, minorUnit: number): CurrencyLike {
  return { code, minorUnit };
}

describe("currency · représentable par un moteur en centimes", () => {
  it("EUR, BGN, HUF (et CHF) ont deux décimales : acceptés", () => {
    for (const code of ["EUR", "BGN", "HUF", "CHF", "PLN", "CZK", "DKK", "SEK"] as const) {
      const result = assertMinorUnit(devise(code, 2));
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.value.code).toBe(code);
    }
  });

  it("le JPY refuse, et le refus NOMME l'écart mesuré — pas « devise non supportée »", () => {
    const result = assertMinorUnit(devise("JPY", 0));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("currency_minor_unit_unsupported");
    expect(result.invalid).toEqual(["JPY:unité_mineure_0_attendue_2"]);
    expect(result.missing).toEqual([]);
  });

  it("le dinar koweïtien (3 décimales) refuse aussi : l'arithmétique en centimes ne l'écrit pas", () => {
    const result = assertMinorUnit(devise("KWD", 3));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.invalid).toEqual(["KWD:unité_mineure_3_attendue_2"]);
  });

  it("un code mal formé est refusé avant l'unité : la base contrôle ^[A-Z]{3}$", () => {
    const result = assertMinorUnit(devise("eur", 2));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.invalid).toEqual(["code:eur"]);
    expect(isCurrencyCode("EUR")).toBe(true);
    expect(isCurrencyCode("EU")).toBe(false);
  });

  it("une unité hors ISO 4217 (0 à 3) est refusée, même si le code est valide", () => {
    expect(assertMinorUnit(devise("EUR", 4)).ok).toBe(false);
    expect(assertMinorUnit(devise("EUR", -1)).ok).toBe(false);
    expect(assertMinorUnit(devise("EUR", 1.5)).ok).toBe(false);
  });

  it("le moteur déclare SON unité, et on peut la lui changer — sans toucher aux données", () => {
    // Le jour où `money.ts` saurait compter en millièmes, `KWD` passerait sans qu'aucune ligne de
    // semence soit réécrite. C'est le sens de « la devise est une donnée ».
    expect(assertMinorUnit(devise("KWD", 3), 3).ok).toBe(true);
    expect(MONEY_MINOR_UNIT).toBe(2);
  });
});

describe("currency · l'affichage ne devine pas deux décimales", () => {
  it("currencyDecimals rend 0 pour le yen : « 1000 JPY », pas « 1000,00 »", () => {
    expect(currencyDecimals(devise("JPY", 0))).toEqual({ ok: true, value: 0 });
    expect(currencyDecimals(devise("KWD", 3))).toEqual({ ok: true, value: 3 });
    expect(currencyDecimals(devise("EUR", 2))).toEqual({ ok: true, value: 2 });
  });

  it("une unité aberrante ne devient jamais un nombre de décimales affiché", () => {
    const result = currencyDecimals(devise("EUR", 9));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("currency_minor_unit_unsupported");
  });
});

describe("currency · la semence contredit le « × 100 universel »", () => {
  it("41 devises semées, dont 5 en unité 0 et 2 en unité 3 (mesuré en base le 30/10/2026)", () => {
    const devises = devisesSemées();
    expect(devises.length).toBe(41);
    expect(devises.filter((d) => d.minorUnit === 0).length).toBe(5);
    expect(devises.filter((d) => d.minorUnit === 3).length).toBe(2);
  });

  it("les sept monnaies de l'UE non euro sont bien en unité 2 — l'euro n'est pas un cas particulier", () => {
    const parCode = new Map(devisesSemées().map((d) => [d.code, d.minorUnit]));
    for (const code of ["BGN", "CZK", "DKK", "HUF", "PLN", "RON", "SEK"]) {
      expect(parCode.get(code)).toBe(2);
    }
  });

  it("les SEPT devises hors centimes de la semence se refusent nommément : aucune ne passerait le moteur", () => {
    const horsCentimes = devisesSemées().filter((d) => d.minorUnit !== 2);
    // `sort()` brut trie par points de code : `KRW` y précède `KWD` parce que R < W.
    expect(horsCentimes.map((d) => d.code).sort()).toEqual([
      "CLP",
      "ISK",
      "JPY",
      "KRW",
      "KWD",
      "TND",
      "VND",
    ]);
    for (const deviseHors of horsCentimes) {
      const result = assertMinorUnit(deviseHors);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.invalid[0]).toContain(
        `${deviseHors.code}:unité_mineure_${deviseHors.minorUnit}_attendue_2`,
      );
    }
  });
});
