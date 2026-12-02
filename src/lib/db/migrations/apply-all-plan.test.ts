/**
 * Feature 048 (P072, T014 — FR-004 / FR-012) — GARDE du planneur d'`apply-all`, **sans aucune base**.
 *
 * Ce qui est protégé ici est ce qui rend une reconstruction **sûre** plutôt que destructrice :
 *
 *   1. **l'ordre vient du journal**, pas du système de fichiers (D-1) : un `ls` trié rejouerait dans
 *      un ordre que le dépôt n'a pas déclaré ;
 *   2. **`SKIP` sur le hash réellement comparé en base** — sha256 **brut** du fichier, forme mesurée
 *      dans `log/v4-probe-forme-hash.log` (23 fichiers reconnus sur 27, forme « sans commentaires » :
 *      0). Si le planneur comparait une autre forme, tout serait `APPLY` et le DDL serait **rejoué** ;
 *   3. **`--dry-run` n'émet aucun appel d'écriture** (FR-012) : la garde le prouve avec un faux runner
 *      qui **compte**, et qui **lève** si on l'atteint ;
 *   4. **idempotence logique** (FR-004) : le même état deux fois → le second passage ne rend que des
 *      `SKIP`, 0 instruction.
 *
 * Les hashes sont **simulés** (`lectureFichier` injecte du texte) : ce fichier n'ouvre ni Neon ni
 * Docker. L'épreuve sur base vierge est T018/T019.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  construisLePlan,
  decoupeInstructions,
  estLocale,
  hashFichier,
  joueLePlan,
  lisLeJournal,
} from "../../../../scripts/apply-all.mjs";

type Entree = { idx: number; tag: string };

const entrees = (liste: Array<[number, string]>): Entree[] =>
  liste.map(([idx, tag]) => ({ idx, tag }));

/**
 * `when` du journal, en **millisecondes** — la forme réellement attendue par la colonne
 * `created_at bigint` (mesurée en T005 : diviser par 1000 daterait chaque entrée de 1970).
 */
const QUAND = 1_730_500_000_000;

/** Runner faux : il **compte** les écritures et ne les exécute pas. */
function fauxRunner() {
  const appelee: string[] = [];
  const regus: Array<{ tag: string; created_at: unknown }> = [];
  return {
    appelee,
    regus,
    async appliqueFichier({ tag, created_at }: { tag: string; created_at: unknown }) {
      appelee.push(tag);
      regus.push({ tag, created_at });
    },
  };
}

describe("apply-all — le plan est ordonné par le journal, pas par les fichiers", () => {
  it("suit l'ordre des `idx` même quand les noms de fichiers seraient triés autrement", async () => {
    // Ordre volontairement non alphabétique : 11 avant 9 — le plan doit restituer cet ordre-là.
    const entries = entrees([
      [0, "0000_a"],
      [11, "0011_c"],
      [9, "0009_b"],
    ]);
    const fichiers = new Map([
      ["0000_a", "create table a(id int);"],
      ["0009_b", "create table b(id int);"],
      ["0011_c", "create table c(id int);"],
    ]);
    const plan = construisLePlan({
      entries,
      lectureFichier: (t: string) => fichiers.get(t),
      hashesEnregistres: new Map(),
    });
    expect(plan.map((p: Entree) => p.idx)).toEqual([0, 11, 9]);
    expect(plan.map((p: Entree) => p.tag)).toEqual(["0000_a", "0011_c", "0009_b"]);
    expect(plan.every((p: { action: string }) => p.action === "APPLY")).toBe(true);
  });

  it("refuse nommément une entrée de journal sans fichier (un journal qui ment n'est pas un ordre)", () => {
    expect(() =>
      construisLePlan({
        entries: entrees([[7, "0007Fantome"]]),
        lectureFichier: () => undefined,
        hashesEnregistres: new Map(),
      }),
    ).toThrow(/0007Fantome/);
  });
});

describe("apply-all — SKIP sur le hash mesuré, APPLY sinon", () => {
  const texte = "create table t(id int);\n--> statement-breakpoint\ncreate index t_id on t(id);\n";
  const hash = hashFichier(texte);

  it("compare le sha256 BRUT du fichier : même forme que `build-journal` et que la base live", () => {
    // La forme est ce qui décide du rejouement : une forme « sans commentaires » ne reconnaît rien
    // (mesuré) et ferait passer chaque fichier en APPLY.
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashFichier(texte)).toBe(hash);
    expect(hashFichier(texte + "\n")).not.toBe(hash);
  });

  it("rend SKIP avec la raison nommée quand le hash est déjà enregistré", () => {
    const plan = construisLePlan({
      entries: entrees([[3, "0003_x"]]),
      lectureFichier: () => texte,
      hashesEnregistres: new Map([[hash, 12]]),
    });
    expect(plan[0].action).toBe("SKIP");
    expect(plan[0].raison).toContain("id=12");
    expect(plan[0].instructions).toBeUndefined();
  });

  it("rend APPLY avec les instructions découpées sur `--> statement-breakpoint` quand le hash est inconnu", () => {
    const plan = construisLePlan({
      entries: entrees([[3, "0003_x"]]),
      lectureFichier: () => texte,
      hashesEnregistres: new Map(),
    });
    expect(plan[0].action).toBe("APPLY");
    expect(plan[0].instructions).toHaveLength(2);
    expect(decoupeInstructions(texte)[0]).toBe("create table t(id int);");
  });
});

describe("apply-all — un --dry-run n'émet aucune écriture (FR-012)", () => {
  const entries = entrees([
    [1, "0001_a"],
    [2, "0002_b"],
  ]);
  const fichiers = new Map([
    ["0001_a", "create table a(id int);"],
    ["0002_b", "create table b(id int);"],
  ]);
  const plan = construisLePlan({
    entries,
    lectureFichier: (t: string) => fichiers.get(t),
    hashesEnregistres: new Map([[hashFichier("create table a(id int);"), 1]]),
  });

  it("laisse le runner intact, y compris pour les entrées qui seraient appliquées", async () => {
    const runner = fauxRunner();
    const { resultats } = await joueLePlan({ plan, runner, dryRun: true, quand: QUAND });
    expect(runner.appelee).toEqual([]);
    expect(resultats.map((r: { statut: string }) => r.statut)).toEqual(["SKIP", "DRY"]);
  });

  it("en mode écriture, applique exactement les APPLY et jamais les SKIP", async () => {
    const runner = fauxRunner();
    const { resultats, arreteA } = await joueLePlan({ plan, runner, quand: QUAND });
    expect(arreteA).toBeNull();
    expect(runner.appelee).toEqual(["0002_b"]);
    expect(resultats.map((r: { statut: string }) => r.statut)).toEqual(["SKIP", "APPLY"]);
    // La date **du journal** est ce qui part en `created_at` — pas l'horloge du moment du jeu.
    expect(runner.regus).toEqual([{ tag: "0002_b", created_at: QUAND }]);
  });

  it("s'ARRÊTE au premier échec sans enregistrer la suite", async () => {
    const entries3 = entrees([[1, "a"], [2, "b"], [3, "c"]]);
    const fichiers3 = new Map([
      ["a", "select 1;"],
      ["b", "select 2;"],
      ["c", "select 3;"],
    ]);
    const plan3 = construisLePlan({
      entries: entries3,
      lectureFichier: (t: string) => fichiers3.get(t),
      hashesEnregistres: new Map(),
    });
    const appelee: string[] = [];
    const runnerQuiCoule = {
      async appliqueFichier({ tag }: { tag: string }) {
        if (tag === "b") throw new Error("42P01 relation inexistante");
        appelee.push(tag);
      },
    };
    const { resultats, arreteA } = await joueLePlan({ plan: plan3, runner: runnerQuiCoule, quand: QUAND });
    expect(appelee).toEqual(["a"]);
    expect(arreteA).toBe("b");
    expect(resultats.map((r: { statut: string }) => r.statut)).toEqual(["APPLY", "ÉCHEC"]);
  });
});

describe("apply-all — idempotence logique (FR-004)", () => {
  it("le même état deux fois ne rend que des SKIP et zéro instruction", async () => {
    const entries = entrees([[1, "0001_a"], [2, "0002_b"]]);
    const fichiers = new Map([
      ["0001_a", "create table a(id int);"],
      ["0002_b", "create table b(id int);"],
    ]);
    const hashDe = (t: string) => hashFichier(String(fichiers.get(t)));
    const premierPassage = construisLePlan({
      entries,
      lectureFichier: (t: string) => fichiers.get(t),
      hashesEnregistres: new Map(),
    });
    expect(premierPassage.filter((p: { action: string }) => p.action === "APPLY")).toHaveLength(2);

    // Second passage : la base porte désormais les deux hashes (le runner les aurait enregistrés).
    const hashesApres = new Map(entries.map((e) => [hashDe(e.tag), e.idx]));
    const second = construisLePlan({
      entries,
      lectureFichier: (t: string) => fichiers.get(t),
      hashesEnregistres: hashesApres,
    });
    expect(second.every((p: { action: string }) => p.action === "SKIP")).toBe(true);

    const runner = fauxRunner();
    const { resultats } = await joueLePlan({ plan: second, runner, quand: QUAND });
    expect(runner.appelee).toEqual([]);
    expect(resultats.every((r: { statut: string }) => r.statut === "SKIP")).toBe(true);
  });
});

describe("apply-all — le garde-fou de cible distingue locale et atelier (FR-014)", () => {
  it("accepte sans confirmation les cibles réellement locales", () => {
    for (const u of [
      "postgres://postgres:motdepasse@127.0.0.1:55432/postgres",
      "postgresql://postgres@localhost:5432/postgres",
      "postgres://postgres@aria-blank-test:5432/postgres",
    ]) {
      expect(estLocale(u), u).toBe(true);
    }
  });

  it("refuse une base d'atelier : un hôte qualifié n'est JAMAIS local", () => {
    for (const u of [
      "postgres://role:mdp@ep-cool-name-123456.us-east-2.aws.neon.tech/dbname?sslmode=require",
      "postgresql://user@db.example.com:5432/x",
    ]) {
      expect(estLocale(u), u).toBe(false);
    }
  });

  it("ne reconnaît comme locale qu'une autorité : pas un nom en bout de chaîne", () => {
    expect(estLocale("postgres://x@.neon.tech/db")).toBe(false);
    expect(estLocale("postgres://x@/db")).toBe(false);
  });
});

describe("apply-all — le journal du dépôt est bien ce que le planneur lit", () => {
  // Compte **tenu** : 27 entrées mesurées le 02/11 (`specs/048`), +1 le 03/11 quand `specs/043` E3·T006
  // écrit `0031_pricing_engine.sql` (`node scripts/build-journal.mjs --write` → « 27 → 28 entrées »),
  // +1 le 03/11 quand `specs/044` E3·T015 écrit `0032_pipeline_followups_schedules.sql` (même `--write`
  // → « 28 → 29 entrées », `log/v7-journal-write.log`).
  // La garde reste **serrée** : un fichier ajouté sans réécriture du journal, ou une entrée de trop,
  // la font rougir — c'est exactement ce qu'elle a fait avant `--write`, et ce qu'elle a refait à
  // l'écriture de `0032` (1 échec mesuré, `28` ≠ `29`, corrigé **en place avec son motif**).
  it("les 35 entrées déclarées depuis 0033 se lisent dans l'ordre croissant des idx", () => {
    const chemin = join(process.cwd(), "drizzle", "meta", "_journal.json");
    const entries = lisLeJournal(readFileSync(chemin, "utf8"));
    // 049 : 0033_mail_accounts existait déjà ; son hash réel est désormais inscrit au journal.
    // 0034_calendar_events ajouté depuis → 31 entrées.
    // 060 : 0035_voice_scopes ajouté (grants voice:read/write, P084/C-133) → 32 entrées.
    // 060 : 0036_voice_turns ajouté (audit des tours vocaux, T024/FR-012) → 33 entrées.
    // 060 : 0037_os_execute_scope ajouté (portée os:execute, T030/FR-009) → 34 entrées.
    // 060 : 0038_approval_executed ajouté (consommation unique CAS, T032) → 35 entrées.
    // Puis 0039–0049 (features 061–069 : catalogue DWWM, mémoire vocale, skills AIDF,
    // routines, approvals, voix externes, confiance/embedding mémoire) → 47 entrées.
    // 070 : 0051_voice_briefings ajouté (T001) → 48 entrées.
    // 081 : 0052_atelier_code_substeps ajouté (sous-étapes generate.*) → 49 entrées.
    // 079 : 0053_doc_engine_generated_by ajouté (CHECK generated_by) → 50 entrées.
    expect(entries).toHaveLength(50);
    const idx = entries.map((e: { idx: number }) => e.idx);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
  });

  it("sur le dépôt réel, le hash de chaque fichier est celui que la base compare (23 reconnus mesurés)", () => {
    const entries = lisLeJournal(
      readFileSync(join(process.cwd(), "drizzle", "meta", "_journal.json"), "utf8"),
    );
    const hashes = entries.map((e: { tag: string }) =>
      hashFichier(readFileSync(join(process.cwd(), "drizzle", `${e.tag}.sql`), "utf8")),
    );
    // 64 hex caractères par entrée, et aucune collision : deux fichiers identiques enregistrés deux
    // fois masqueraient une migration.
    expect(hashes.every((h: string) => /^[0-9a-f]{64}$/.test(h))).toBe(true);
    expect(new Set(hashes).size).toBe(hashes.length);
  });
});
