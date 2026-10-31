/**
 * Feature 027 — dépôt de l'identité du vendeur : ce que les tests de route NE PEUVENT PAS voir.
 *
 * Trois propriétés, chacune née d'une mesure et non d'une préférence :
 *
 *   1. **La table `settings` n'est ni lue ni écrite.** `src/app/api/settings/route.ts` (mesuré
 *      le 30/10/2026) accepte `{key, value}` de n'importe quel principal authentifié et ne sépare
 *      pas les tenants. Une identité légale passant par là serait lue par les factures de tous
 *      les espaces. La preuve est double : comportementale (toute table touchée est
 *      `kernel_tenants`) et structurelle (le graphe d'imports du module ne nomme jamais
 *      `settings`) — parce qu'une régression future passerait par un import ajouté en passant.
 *
 *   2. **Clé absente ≠ clé à `null`.** Un PATCH partiel ne doit pas effacer les autres mentions.
 *
 *   3. **`isTestData` n'est pas écrivable depuis le dépôt**, même si un appelant le met dans le
 *      patch : le drapeau qui certifie « identité fabriquée » ne s'éteint pas par inadvertance.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const recorder = vi.hoisted(() => ({
  calls: [] as { op: string; table: unknown; values?: Record<string, unknown> }[],
  rows: [] as unknown[],
  error: null as unknown,
}));

/** Enchaînement Drizzle minimal : `select().from().where().limit()` et `update().set().where().returning()`. */
vi.mock("@/lib/db", () => ({
  getDb: () => ({
    select: () => ({
      from: (table: unknown) => {
        recorder.calls.push({ op: "select", table });
        return { where: () => ({ limit: () => finish() }) };
      },
    }),
    update: (table: unknown) => {
      const call = { op: "update", table, values: undefined as Record<string, unknown> | undefined };
      recorder.calls.push(call);
      return {
        set: (values: Record<string, unknown>) => {
          call.values = values;
          return { where: () => ({ returning: () => finish() }) };
        },
      };
    },
  }),
}));

function finish(): Promise<unknown[]> {
  if (recorder.error) return Promise.reject(recorder.error);
  return Promise.resolve(recorder.rows);
}

import { readCompanyProfile, writeCompanyProfile } from "./repository";
import { KernelError } from "@/lib/kernel/errors";

/** Le nom SQL réel de la table — lu sur l'objet Drizzle, pas sur une chaîne recopiée ici. */
function tableName(table: unknown): string {
  const candidate = table as { _?: { name?: string }; [k: symbol]: unknown };
  const symbolName = candidate?.[Symbol.for("drizzle:Name")];
  return candidate?._?.name ?? (typeof symbolName === "string" ? symbolName : "inconnue");
}

beforeEach(() => {
  recorder.calls.length = 0;
  recorder.rows = [];
  recorder.error = null;
});

describe("isolation : la table settings est hors-jeu", () => {
  it("toute table touchée en lecture et en écriture est kernel_tenants", async () => {
    recorder.rows = [{ legalName: "Acme", isTestData: false }];
    await readCompanyProfile("tA");
    await writeCompanyProfile("tA", { legalName: "Acme" });

    expect(recorder.calls.length).toBeGreaterThanOrEqual(2);
    for (const call of recorder.calls) {
      expect(tableName(call.table)).toBe("kernel_tenants");
    }
    expect(recorder.calls.some((c) => tableName(c.table) === "settings")).toBe(false);
  });

  it("aucun import ni nom de table `settings` dans le domaine entreprise", () => {
    // Preuve STRUCTURELLE, et volontairement ciblée : les commentaires de ces fichiers PARLENT de
    // `/api/settings` (c'est précisément ce qu'ils documentent — ne pas les museler). Ce qui est
    // interdit ici, c'est la dépendance : un import nommé `settings`, une référence `schema.settings`,
    // ou le nom de table entre guillemets dans un SQL brut. Un `import { settings }` ajouté en
    // passant casserait cette assertion, là où un test comportemental ne le verrait pas forcément.
    const files = [
      "src/lib/company/repository.ts",
      "src/lib/company/company-input.ts",
      "src/lib/company/profile.ts",
      "src/lib/company/lookup.ts",
      "src/app/api/company/route.ts",
      "src/app/api/company/lookup/route.ts",
    ];
    const forbidden: RegExp[] = [
      /import\s*\{[^}]*\bsettings\b[^}]*\}/, // { settings } importé depuis un schéma
      /\bschema\.settings\b/, // accès via l'objet import * as schema
      /"settings"|'settings'|public\.settings/, // nom de table en SQL brut
      /\bfrom\(\s*settings\s*\)/,
      /\bupdate\(\s*settings\s*\)/,
      /\binsert\(\s*settings\s*\)/,
    ];
    for (const file of files) {
      const source = readFileSync(resolve(process.cwd(), file), "utf8");
      for (const pattern of forbidden) {
        expect(source, `${file} — ${pattern}`).not.toMatch(pattern);
      }
    }
  });
});

describe("écriture partielle : ce qui est soumis, et rien d'autre", () => {
  it("une clé absente du patch n'est pas écrite", async () => {
    recorder.rows = [{ legalName: "Acme", isTestData: false }];
    await writeCompanyProfile("tA", { legalName: "Acme" });
    const call = recorder.calls.find((c) => c.op === "update");
    expect(Object.keys(call?.values ?? {})).toEqual(["legalName"]);
  });

  it("une clé à null EST écrite à null — effacer une mention est une intention", async () => {
    recorder.rows = [{ legalName: null, isTestData: false }];
    await writeCompanyProfile("tA", { legalName: null, iban: null });
    const call = recorder.calls.find((c) => c.op === "update");
    expect(call?.values).toEqual({ legalName: null, iban: null });
  });

  it("`false` n'est pas confondu avec `null` : déclarer ne pas appliquer l'option TVA se stocke", async () => {
    recorder.rows = [{ vatOnDebits: false, isTestData: false }];
    await writeCompanyProfile("tA", { vatOnDebits: false });
    const call = recorder.calls.find((c) => c.op === "update");
    expect(call?.values).toEqual({ vatOnDebits: false });
  });

  it("isTestData est rejeté du patch : le drapeau de test ne s'éteint pas par un dépôt", async () => {
    recorder.rows = [{ legalName: "Acme", isTestData: true }];
    await writeCompanyProfile("tA", { legalName: "Acme", isTestData: false });
    const call = recorder.calls.find((c) => c.op === "update");
    expect(call?.values).toEqual({ legalName: "Acme" });
    expect(call?.values).not.toHaveProperty("isTestData");
  });

  it("un patch vide est refusé AVANT toute requête d'écriture", async () => {
    const err = await writeCompanyProfile("tA", {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KernelError);
    expect((err as KernelError).status).toBe(400);
    expect(recorder.calls.some((c) => c.op === "update")).toBe(false);
  });
});

describe("classification des refus de la base (leçon P051)", () => {
  /** Drizzle emballe l'erreur du pilote Neon : le code vit sur `.cause`, pas à la racine. */
  function wrapped(code: string, constraint: string) {
    const driver = Object.assign(new Error(`violates ${constraint}`), { code, constraint });
    const drizzle = new Error(`Failed query: update "kernel_tenants" …`, { cause: driver });
    return Object.assign(drizzle, { name: "DrizzleQueryError" });
  }

  it("un CHECK violé répond 400 en nommant la contrainte, jamais 500", async () => {
    recorder.error = wrapped("23514", "kernel_tenants_country_code_chk");
    const err = await writeCompanyProfile("tA", { countryCode: "France" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KernelError);
    const kernel = err as KernelError;
    expect(kernel.status).toBe(400);
    expect(kernel.publicMessage).toContain("kernel_tenants_country_code_chk");
    expect((kernel.details as Record<string, unknown>).sqlstate).toBe("23514");
  });

  it("une erreur sans code SQLSTATE remonte telle quelle — aucun motif inventé", async () => {
    const boom = new Error("connexion perdue");
    recorder.error = boom;
    const err = await writeCompanyProfile("tA", { legalName: "X" }).catch((e: unknown) => e);
    expect(err).toBe(boom);
  });

  it("aucune ligne touchée rend null : le dépôt ne conclut pas à un succès", async () => {
    recorder.rows = [];
    await expect(writeCompanyProfile("tInconnu", { legalName: "X" })).resolves.toBeNull();
  });
});
