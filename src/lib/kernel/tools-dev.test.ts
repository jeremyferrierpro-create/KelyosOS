/**
 * Feature 020 (P055) — T026 : verrous sur les défauts **révélés par la preuve live** de
 * `test.run` (T-L) et de `file.write` (T-H).
 *
 * Ce que la confrontation à Neon réel a pris en défaut, et que ces tests empêchent de
 * réapparaître :
 *  1. `execFile("npx")` lève `ENOENT` sur Windows (shim `.cmd` non spawnable sans shell) :
 *     le lanceur du dépôt est donc relancé via le runtime Node déjà en vie ;
 *  2. `"stdout" in err` est **toujours vrai** sur les erreurs `execFile` (tampons vides) :
 *     l'ancien code publiait « 0 passed, 0 failed » pour un process jamais démarré — un faux
 *     chiffre présenté comme une mesure (mandat §11.3) ;
 *  3. le résumé Vitest part sur **stderr** en mode CI : les comptes se lisent sur la sortie
 *     combinée, et une sortie sans résumé est dite « non mesurée » ;
 *  4. `file.write` affirmait `created: !input.createOnly || true` — invariablement `true`,
 *     donc menteur sur un écrasement.
 *
 * Les points 2 et 3 se jugent sur une fonction **pure** (`summarizeVitestRun`) : aucun process
 * n'est lancé ici. Les points 1 et 4 sont verrouillés par invariant de source, comme le reste
 * du dépôt (cf. `terminal.dispatch.test.ts`).
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { summarizeVitestRun, stripAnsi } from "./tools-dev";

const SRC = readFileSync(path.resolve(process.cwd(), "src/lib/kernel/tools-dev.ts"), "utf-8");

const GREEN = [
  " RUN  v3.2.4 D:\\repo",
  " ✓ src/lib/devtools/journal.test.ts (10 tests) 12ms",
  " Test Files  1 passed (1)",
  "      Tests  10 passed (10)",
  "   Start at  11:00:00",
  "   Duration  1.02s",
].join("\n");

const RED = [
  " ❯ src/lib/devtools/journal.test.ts (10 tests | 2 failed)",
  " FAIL  src/lib/devtools/journal.test.ts > rendu",
  " Test Files  1 failed (1)",
  "      Tests  2 failed | 8 passed (10)",
].join("\n");

describe("kernel/tools-dev — lecture honnête du résumé Vitest (défauts mesurés T-L)", () => {
  it("lit les comptes sur la sortie COMPLÈTE (le résumé Vitest est sur stderr en CI)", () => {
    const v = summarizeVitestRun("\n" + GREEN, 0);
    expect(v.countsRead).toBe(true);
    expect(v.ok).toBe(true);
    expect(v.summary).toContain("Tests 10 passed, 0 failed");
    expect(v.summary).toContain("Test Files 1 passed, 0 failed");
  });

  it("une sortie SANS résumé n'est jamais convertie en zéros : le compte est dit non mesuré", () => {
    // Cas réel mesuré : `spawn npx ENOENT` → stdout et stderr vides, tampons présents sur
    // l'objet erreur. L'ancien code en tirait « 0 passed, 0 failed », un chiffre fabriqués.
    const v = summarizeVitestRun("", 0);
    expect(v.countsRead).toBe(false);
    expect(v.ok).toBe(false);
    expect(v.summary).toContain("compte non mesuré");
    expect(v.summary).not.toContain("0 passed, 0 failed");
  });

  it("« No test files found » (filtre hors cible) est un échec, pas un succès vert", () => {
    const v = summarizeVitestRun("No test files found, exiting with code 1", 1);
    expect(v.countsRead).toBe(false);
    expect(v.ok).toBe(false);
  });

  it("des tests rouges sont lus sur la même ligne quel que soit l'ordre d'affichage", () => {
    const v = summarizeVitestRun(RED, 1);
    expect(v.countsRead).toBe(true);
    expect(v.ok).toBe(false);
    // `Tests  2 failed | 8 passed` : les deux nombres sont sur la même ligne, dans l'ordre
    // inverse du cas vert — une lecture par regex juxtaposée en rendrait 0 passed.
    expect(v.summary).toContain("Tests 8 passed, 2 failed");
    expect(v.summary).toContain("Test Files 0 passed, 1 failed");
  });

  it("un succès exigé à `exitCode === 0` : une sortie verte avec code 1 n'est pas un succès", () => {
    expect(summarizeVitestRun(GREEN, 1).ok).toBe(false);
  });

  it("la sortie ANSI du lanceur est lue : sans nettoyage, le compte tombe en « non mesuré »", () => {
    // Cas RÉEL mesuré T-L : `FORCE_COLOR=0` n'empêche pas Vitest d'émettre des séquences SGR.
    // L'ancienne lecture échouait sur `^\s*Tests` à cause de l'ESC collé devant le mot.
    const ansi =
      "\u001b[2m Test Files \u001b[22m \u001b[1m\u001b[32m1 passed\u001b[39m\u001b[22m\u001b[90m (1)\u001b[39m\n" +
      "\u001b[2m      Tests \u001b[22m \u001b[1m\u001b[32m12 passed\u001b[39m\u001b[22m\u001b[90m (12)\u001b[39m\n";
    expect(summarizeVitestRun(ansi, 0).countsRead).toBe(false); // témoin : le texte brut est illisible
    const clean = summarizeVitestRun(stripAnsi(ansi), 0);
    expect(clean.countsRead).toBe(true);
    expect(clean.ok).toBe(true);
    expect(clean.summary).toContain("Tests 12 passed, 0 failed");
  });

  it("stripAnsi ôte les séquences sans toucher au texte mesuré", () => {
    expect(stripAnsi("\u001b[32m✓\u001b[39m a.test.ts \u001b[2m0ms\u001b[22m")).toBe("✓ a.test.ts 0ms");
    expect(stripAnsi("aucun contrôle ici")).toBe("aucun contrôle ici");
    expect(stripAnsi("")).toBe("");
  });
});

describe("kernel/tools-dev — invariants de source (aucun retour au shim shell)", () => {
  it("test.run ne spawn PAS un shim shell et relance le CLI Vitest du dépôt", () => {
    expect(SRC).not.toMatch(/execFile(?:Async)?\(\s*"npx"/);
    expect(SRC).not.toMatch(/execFile(?:Async)?\(\s*"npm"/);
    expect(SRC).toContain("process.execPath");
    expect(SRC).toContain('node_modules", "vitest", "vitest.mjs');
  });

  it("la validation de périmètre reste faite avant de passer un filtre RELATIF en slashs", () => {
    // Anti-traversal non négociable, et le filtre doit rester relatif (un absolu Windows à
    // anti-obliques ne rapproche rien côté Vitest → « 0 test trouvé » mensonger).
    expect(SRC).toMatch(/resolveWithinRoot\(root, input\.path\)/);
    expect(SRC).toMatch(/input\.path\.replace\(\/\\\\\/g, "\/"\)/);
  });

  it("un échec de LANCEMENT n'est pas présenté comme un résultat de test", () => {
    expect(SRC).toMatch(/typeof e\.code === "string"/);
    expect(SRC).toMatch(/KernelError\(\s*"unavailable",\s*`Le lanceur de tests n'a pas pu démarrer/);
    expect(SRC).not.toMatch(/"stdout" in err/);
  });

  it("file.write ne peut plus affirmer `created` sans avoir regardé le disque", () => {
    expect(SRC).not.toMatch(/created:\s*!input\.createOnly \|\| true/);
    expect(SRC).toMatch(/const existedBefore = fs\.existsSync\(target\)/);
    expect(SRC).toMatch(/created: !existedBefore/);
    expect(SRC).toMatch(/overwritten: existedBefore/);
  });

  it("la sortie du lanceur est nettoyée des codes ANSI AVANT lecture et persistance", () => {
    // Verrou T-L : les comptes doivent être lus sur le même texte que celui persisté, sinon un
    // succès réel serait rendu « non mesuré » et l'interface afficherait des_ctl_échappés.
    expect(SRC).toMatch(/const output = stripAnsi\(stdout \+ \(stderr/);
    expect(SRC).toMatch(/summarizeVitestRun\(output, exitCode\)/);
    expect(SRC).toMatch(/output: output\.slice\(-4_000\)/);
    expect(SRC).toMatch(/NO_COLOR: "1"/);
  });
});
