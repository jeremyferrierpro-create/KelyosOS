/**
 * Feature 046 (D-FK-02, FR-014 / SC-004) — la GARDE STRUCTURELLE.
 *
 * Le chantier mesurait 6 routes hors gouvernance + 1 route à supprimer. Le risque réel n'est
 * pas celui d'aujourd'hui (les 6 sont traitées) mais celui de demain : une `route.ts` de plus
 * écrite sans session ni portée, dans un dépôt qui en compte déjà 71. Ce test transforme la
 * liste des exceptions en **contrat gelé** :
 *
 *   Tout `src/app/api/**\/route.ts` qui n'est PAS servi par `runGuarded` et qui n'appelle PAS
 *   `requireScope` + `resolveAuth` doit figurer dans `EXCEPTIONS_GELÉES`, avec la raison de
 *   chacune.
 *
 * Le test échoue donc dans les DEUX sens : une route nouvelle non gouvernée (ajout sans
 * arbitrage) ET une entrée de la liste devenue inutile (la route est gouvernée depuis).
 * Rayer ou ajouter une exception est un ACTE D'ARBITRAGE, pas une correction de test.
 *
 * Les 6 raisons sont mesurées dans le code, pas déclarées :
 *  - `auth/login` / `auth/register` : ces routes MINTENT la session ; elles ne peuvent pas la
 *    présupposer (c'est la porte, pas la pièce).
 *  - `auth/logout` : révoque la session du porteur (`sessionToken` + `assertTrustedOrigin`),
 *    enveloppe rendue à la main via `ok`/`fail` — elle ne peut pas exiger une session valide
 *    pour la détruire.
 *  - `runtime/diagnostic` : public par acquis (LOT UX-STARTUP), assaini par règle absolue
 *    (aucun secret, chaîne, chemin, message brut) ; son épreuve anti-fuite est rejouée en
 *    `scripts/verify-routes-governed-live.ts`.
 *  - `image` / `search` : sous session depuis P061 (feature 025) — `resolveAuth` est appelé
 *    directement et renvoie 401 ; délibérément SANS portée, car la passerelle borne déjà
 *    l'appel sortant par déclaration.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const RACINE_API = join(process.cwd(), "src", "app", "api");

/** Chemins relatifs à `src/app/api`, en séparateurs POSIX (stables sous Windows/CI). */
function routeFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) routeFiles(full, acc);
    else if (entry === "route.ts") acc.push(`${rel(dir)}/route.ts`);
  }
  return acc;
}

/** `src/app/api/settings/[id]/route.ts` → `settings/[id]/route.ts`. */
function rel(dir: string): string {
  return dir.slice(RACINE_API.length + 1).replace(/\\/g, "/");
}

/** Un fichier de route est « gouverné » s'il passe par `runGuarded`, ou s'il exige une portée. */
function estGouvernee(src: string): boolean {
  return /runGuarded\s*\(/.test(src) || (/requireScope\s*\(/.test(src) && /resolveAuth\s*\(/.test(src));
}

const EXCEPTIONS_GELÉES: ReadonlyArray<{ voie: string; raison: string }> = [
  { voie: "auth/login", raison: "Porte de session : mint le jeton, ne peut pas le présupposer." },
  { voie: "auth/logout", raison: "Révoque la session du porteur ; enveloppe rendue à la main (ok/fail)." },
  { voie: "auth/register", raison: "Création de compte antérieure à toute session." },
  { voie: "image", raison: "Sous session par P061 (feature 025) — resolveAuth direct, sans portée." },
  { voie: "runtime/diagnostic", raison: "Public par acquis (LOT UX-STARTUP), assaini et surveillé anti-fuite." },
  { voie: "search", raison: "Sous session par P061 (feature 025) — resolveAuth direct, sans portée." },
  // Spec 058 (voice/turn, voice/speak, voice/actions/confirm) a été retirée :
  // le moteur vocal dédié spec 060 expose voice/session + voice/status, deux
  // voies NOUVELLES qui passent par runGuarded — aucune exception requise.
];

const toutes = routeFiles(RACINE_API);
const sourceParVoie = new Map(toutes.map((v) => [v, readFileSync(join(RACINE_API, v), "utf8")]));
const horsGouvernance = toutes.filter((v) => !estGouvernee(sourceParVoie.get(v)!));

describe("046 T024 — garde structurelle : la liste des routes hors gouvernance est gelée", () => {
  it("le scan trouve bien les routes de l'application (77 mesurées le 03/11, dont les deux de 044)", () => {
    expect(toutes.length).toBeGreaterThanOrEqual(70);
    for (const voie of ["settings/route.ts", "storage/route.ts", "runtime/engines/route.ts"]) {
      expect(toutes).toContain(voie);
    }
  });

  it("044 T029 — les deux voies nouvelles sont VUES par le scan et gouvernées", () => {
    for (const voie of ["crm/followups/route.ts", "erp/installments/route.ts"]) {
      expect(toutes).toContain(voie);
      expect(estGouvernee(sourceParVoie.get(voie)!)).toBe(true);
      expect(horsGouvernance).not.toContain(voie);
    }
  });

  it("les voies hors gouvernance sont EXACTEMENT les 6 exceptions gelées (ni une de plus, ni une de moins)", () => {
    expect(horsGouvernance.slice().sort()).toEqual(EXCEPTIONS_GELÉES.map((e) => `${e.voie}/route.ts`).sort());
  });

  it("chaque exception porte une raison : une route ne sort de la gouvernance que motivée", () => {
    expect(EXCEPTIONS_GELÉES).toHaveLength(6);
    for (const e of EXCEPTIONS_GELÉES) {
      expect(e.raison.length).toBeGreaterThan(15);
      expect(e.voie).toBeTruthy();
    }
  });

  it("les 6 voies durcies par 046 sont gouvernées et ne PEUVENT pas réapparaître dans la liste", () => {
    for (const voie of [
      "settings/route.ts",
      "storage/route.ts",
      "runtime/engines/route.ts",
      "runtime/catalogue/route.ts",
      "runtime/catalogue/skills/route.ts",
    ]) {
      expect(toutes).toContain(voie);
      expect(estGouvernee(sourceParVoie.get(voie)!)).toBe(true);
      expect(horsGouvernance).not.toContain(voie);
    }
  });

  it("les routes durcies par 046 exigent leur portée nommée (la gouvernance n'est pas que le 401)", () => {
    expect(sourceParVoie.get("settings/route.ts")).toMatch(/requireScope\([\s\S]*?SCOPE\.settingsRead/);
    expect(sourceParVoie.get("settings/route.ts")).toMatch(/SCOPE\.settingsWrite/);
    expect(sourceParVoie.get("storage/route.ts")).toMatch(/SCOPE\.storageRead/);
    expect(sourceParVoie.get("storage/route.ts")).toMatch(/SCOPE\.storageWrite/);
    for (const voie of ["runtime/engines/route.ts", "runtime/catalogue/route.ts", "runtime/catalogue/skills/route.ts"]) {
      expect(sourceParVoie.get(voie)).toMatch(/SCOPE\.runtimeRead/);
    }
  });

  it("la route supprimée par T020 ne revient pas", () => {
    expect(toutes).not.toContain("dwwm/route.ts");
  });
});
