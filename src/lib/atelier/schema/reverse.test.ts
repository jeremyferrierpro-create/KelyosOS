/**
 * 030 T015 — `reverse.ts` lit, et ne touche à rien (`specs/030`, FR-014, SC-006).
 *
 * La garde est jouée par **lecture du code** : ce fichier ne promet pas la lecture seule, il la vérifie —
 * aucune fonction exportée ne mutante, aucun texte SQL qui ne soit un `SELECT` de catalogue, chaque appel
 * sous `withTimeout` (le patron de `src/app/api/runtime/diagnostic/route.ts:56`). La suite tourne **sans**
 * `--env-file` (`plan.md` § 6, G3) : les tests ci-dessous ne se connectent donc pas, et c'est voulu —
 * la relecture live d'un catalogue est jouée en T024/T025, pas ici.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { parseDiagram } from "../diagrams/parse";
import { modeleEstValide, validerModele } from "./model";
import {
  compteCardinalites,
  lireSchemaPublic,
  MAX_TABLES,
  sourceErDiagramDepuisBase,
  TIMEOUT_MS,
  typePourAtelier,
  type SchemaLu,
  versModeleSchema,
} from "./reverse";

const SOURCE = readFileSync(join(__dirname, "reverse.ts"), "utf8");

/** Un catalogue tel que `information_schema` le rendrait pour trois tables d'un devis. */
function catalogue(): SchemaLu {
  return {
    tables: ["client", "devis", "etiquette"],
    colonnes: [
      { table: "client", nom: "id", dataType: "uuid", nullable: false },
      { table: "client", nom: "raison_sociale", dataType: "character varying", nullable: false },
      { table: "devis", nom: "id", dataType: "uuid", nullable: false },
      { table: "devis", nom: "client_id", dataType: "uuid", nullable: false },
      { table: "devis", nom: "montant", dataType: "numeric", nullable: true },
      { table: "devis", nom: "payload", dataType: "ARRAY", nullable: true },
      { table: "etiquette", nom: "client_id", dataType: "uuid", nullable: false },
      { table: "etiquette", nom: "devis_id", dataType: "uuid", nullable: false },
    ],
    clesPrimaires: { client: ["id"], devis: ["id"], etiquette: ["client_id", "devis_id"] },
    clesEtrangeres: [
      { contrainte: "devis_client_fk", table: "devis", colonne: "client_id", tableCible: "client", colonneCible: "id" },
      { contrainte: "etiquette_client_fk", table: "etiquette", colonne: "client_id", tableCible: "client", colonneCible: "id" },
      { contrainte: "etiquette_devis_fk", table: "etiquette", colonne: "devis_id", tableCible: "devis", colonneCible: "id" },
    ],
  };
}

describe("030 T015 — le catalogue lu devient un modèle", () => {
  it("une lecture cohérente donne un modèle valide, sans clef inventée", () => {
    const m = versModeleSchema(catalogue());
    expect(validerModele(m), JSON.stringify(validerModele(m))).toEqual([]);
    expect(m.entites.map((e) => e.nom)).toEqual(["client", "devis", "etiquette"]);
    expect(m.entites[0]!.attributs[0]).toMatchObject({ nom: "id", type: "uuid", identifiant: true });
  });

  it("les cardinalités sont déduites des clefs, jamais supposées", () => {
    const m = versModeleSchema(catalogue());
    expect(compteCardinalites(m.relations)).toEqual({ "1-N": 1, "N-M": 1 });
    expect(m.relations.find((r) => r.cardinalite === "1-N")).toMatchObject({ de: "client", vers: "devis" });
  });

  it("une clef étrangère qui est aussi la clef primaire entière est un 1-1", () => {
    const lu = catalogue();
    lu.tables = ["client", "bon_commande"];
    lu.colonnes = [
      ...lu.colonnes.slice(0, 2),
      { table: "bon_commande", nom: "client_id", dataType: "uuid", nullable: false },
    ];
    lu.clesPrimaires = { client: ["id"], bon_commande: ["client_id"] };
    lu.clesEtrangeres = [{ contrainte: "bc_client_fk", table: "bon_commande", colonne: "client_id", tableCible: "client", colonneCible: "id" }];
    expect(versModeleSchema(lu).relations[0]!.cardinalite).toBe("1-1");
  });

  it("une table sans clef primaire reste signalée, pas réparée en silence", () => {
    const lu = catalogue();
    lu.tables = ["journal"];
    lu.colonnes = [{ table: "journal", nom: "message", dataType: "text", nullable: false }];
    lu.clesPrimaires = {};
    lu.clesEtrangeres = [];
    const m = versModeleSchema(lu);
    expect(modeleEstValide(m)).toBe(false);
    expect(validerModele(m).map((v) => v.code)).toContain("ENTITY_WITHOUT_IDENTITY");
  });

  it("un type que l'atelier n'a pas devient `text`, et cela s'écrit dans le modèle", () => {
    const m = versModeleSchema(catalogue());
    const payload = m.entites[1]!.attributs.find((a) => a.nom === "payload")!;
    expect(payload.type).toBe("text");
    expect(payload.commentaire).toContain("ARRAY");
    expect(payload.commentaire).toContain("rendu comme text");
  });

  it("la nullabilité relue devient l'obligation du modèle", () => {
    const m = versModeleSchema(catalogue());
    expect(m.entites[1]!.attributs.find((a) => a.nom === "montant")!.obligatoire).toBe(false);
    expect(m.entites[1]!.attributs.find((a) => a.nom === "client_id")!.obligatoire).toBe(true);
  });

  it("les onze types pourvus ont leur aller simple depuis Postgres, et l'inconnu bascule en le disant", () => {
    for (const [relu, attendu, fidele] of [
      ["text", "text", true],
      ["character varying", "varchar", true],
      ["integer", "integer", true],
      ["bigint", "bigint", true],
      ["boolean", "boolean", true],
      ["date", "date", true],
      ["timestamp with time zone", "timestamptz", true],
      ["numeric", "numeric", true],
      ["uuid", "uuid", true],
      ["jsonb", "jsonb", true],
      ["tsvector", "text", false],
    ] as const) {
      expect(typePourAtelier(relu), relu).toEqual({ type: attendu, fidele });
    }
  });
});

describe("030 T015 — la source ERD horodatée est relue par le moteur", () => {
  it("l'horodatage est une ligne de commentaire du document, pas une variable de rendu", () => {
    const { source, tables } = sourceErDiagramDepuisBase(catalogue(), "2026-11-04T10:00:00.000Z");
    expect(tables).toBe(3);
    expect(source.split("\n")[0]).toBe("%% relu le 2026-11-04T10:00:00.000Z — 3 table(s) sur 3 en base");
    expect(source.split("\n")[1]).toContain("lecture seule");
    expect(source).toContain("erDiagram");
  });

  it("le moteur de l'unité relit la source produite (SC-005)", () => {
    const { source } = sourceErDiagramDepuisBase(catalogue(), "2026-11-04T10:00:00.000Z");
    const relu = parseDiagram(source);
    expect(relu.diagnostics, JSON.stringify(relu.diagnostics)).toEqual([]);
    expect(relu.kind).toBe("er");
    expect(relu.model!.nodes.length).toBe(3);
  });

  it("la liste des tables à relire borne la projection sans toucher au reste", () => {
    const { source, tables, violations } = sourceErDiagramDepuisBase(catalogue(), "2026-11-04T10:00:00.000Z", ["client"]);
    expect(tables).toBe(1);
    expect(source).toContain("1 table(s) sur 3 en base");
    expect(violations).toBeGreaterThanOrEqual(0);
  });

  it("le compte des violations est rendu avec la source, pas caché", () => {
    const lu = catalogue();
    lu.clesEtrangeres = [
      ...lu.clesEtrangeres,
      { contrainte: "devis_ref_fk", table: "devis", colonne: "client_id", tableCible: "inconnue", colonneCible: "id" },
    ];
    const r = sourceErDiagramDepuisBase(lu, "2026-11-04T10:00:00.000Z");
    expect(r.violations).toBeGreaterThan(0);
  });
});

describe("030 T015 — la voie de lecture ne devient jamais une voie d'écriture", () => {
  it("aucune fonction exportée n'est mutante", () => {
    const exportees = [...SOURCE.matchAll(/export (?:async )?function (\w+)/g)].map((m) => m[1]!);
    expect(exportees.length).toBeGreaterThanOrEqual(5);
    const mutantes = exportees.filter((n) => /insert|update|delete|drop|alter|create|truncate|save|apply|migrate|ecri|suppr|execut/i.test(n));
    expect(mutantes, JSON.stringify(mutantes)).toEqual([]);
  });

  it("le module n'importe ni fs, ni http, ni le client d'écriture", () => {
    const imports = [...SOURCE.matchAll(/^import\b[^\n]*from\s+"([^"]+)"/gm)].map((m) => m[1]!);
    expect(imports.filter((i) => i === "node:fs" || i === "node:http" || i === "@/lib/db" || i.startsWith("drizzle"))).toEqual([]);
    expect(imports).toEqual(expect.arrayContaining(["@neondatabase/serverless", "@/lib/kernel/asyncutil", "./model", "./views"]));
  });

  it("chaque texte SQL lu est un SELECT de catalogue et rien d'autre", () => {
    const requetes = [...SOURCE.matchAll(/q`([\s\S]*?)`/g)].map((m) => m[1]!.replace(/\s+/g, " ").trim());
    expect(requetes.length).toBe(4);
    for (const r of requetes) {
      expect(r.toLowerCase().startsWith("select"), r).toBe(true);
      expect(r.toLowerCase()).toContain("information_schema");
      expect(r).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|EXECUTE)\b/i);
    }
  });

  it("les quatre lectures sont bornées par withTimeout, au patron de runtime/diagnostic", () => {
    expect((SOURCE.match(/withTimeout\(/g) ?? []).length).toBe(4);
    expect(TIMEOUT_MS).toBeLessThanOrEqual(10_000);
    expect(TIMEOUT_MS).toBeGreaterThan(0);
  });

  it("le plafond de tables est nommé et fini", () => {
    expect(MAX_TABLES).toBe(60);
    expect(Number.isFinite(MAX_TABLES)).toBe(true);
  });

  it("sans chaîne de connexion, la voie refuse au lieu de tomber", async () => {
    const sauvegarde = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    await expect(lireSchemaPublic()).rejects.toThrow(/DATABASE_URL non configuré/);
    if (sauvegarde !== undefined) process.env.DATABASE_URL = sauvegarde;
  });

  it("demander plus de tables que le plafond refuse avant toute requête", async () => {
    const sauvegarde = process.env.DATABASE_URL;
    process.env.DATABASE_URL = "postgresql://synthese:synthese@localhost:1/synthese";
    await expect(lireSchemaPublic(Array.from({ length: MAX_TABLES + 1 }, (_, i) => `t${i}`))).rejects.toThrow(/TROP_DE_TABLES_DEMANDEES/);
    if (sauvegarde === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = sauvegarde;
  });

  it("la limitation du schéma partagé est écrite dans le module, pas maquillée en isolation", () => {
    expect(SOURCE).toContain("tenant_id");
    expect(SOURCE).toContain("schéma partagé");
    expect(SOURCE).toContain("aucune ligne d'aucune table métier");
  });
});
