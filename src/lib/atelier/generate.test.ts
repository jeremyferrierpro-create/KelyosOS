/**
 * specs/069 T030–T033 — tests des parties PURES de l'étape `generate` :
 * stackFor, extractSqlBlock, deriveDrizzleSchema (parseur DDL→Drizzle),
 * siteContentSchema, et l'innocuité des templates scaffold (aucun secret,
 * fichiers clés présents).
 */
import { describe, expect, it } from "vitest";

import {
  deriveDrizzleSchema,
  extractSqlBlock,
  siteContentSchema,
  stackFor,
} from "./generate";
import { scaffoldFiles } from "./scaffold";
import { findSecretLike } from "./secrets";

const PROJECT = { name: "Site vitrine Coiffure", slug: "site-vitrine-coiffure" };

const DDL = `# docs/schema-sql.md

## DDL

\`\`\`sql
CREATE TABLE IF NOT EXISTS "contacts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" varchar(120) NOT NULL,
  "email" varchar(200) NOT NULL,
  "message" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "rdv" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  client_name varchar(120) NOT NULL,
  starts_at timestamptz NOT NULL,
  notes text,
  created_at timestamp DEFAULT now() NOT NULL
);
\`\`\`
`;

describe("stackFor (T032)", () => {
  it("défaut nextjs-ts-tailwind avec justification écrite", () => {
    const s = stackFor("Coiffure", "Épuré");
    expect(s.id).toBe("nextjs-ts-tailwind");
    expect(s.justification.length).toBeGreaterThan(20);
  });
});

describe("extractSqlBlock (T033)", () => {
  it("extrait le bloc ```sql d'un doc markdown", () => {
    const sql = extractSqlBlock(DDL);
    expect(sql).toContain("CREATE TABLE");
    expect(sql).toContain("contacts");
  });

  it("refuse un doc sans bloc sql (step failed, jamais de fichier vide)", () => {
    expect(() => extractSqlBlock("# Doc\n\nPas de SQL ici.")).toThrow();
  });
});

describe("deriveDrizzleSchema (T033)", () => {
  it("produit du pgTable par table, types mappés, modificateurs honorés", () => {
    const ts = deriveDrizzleSchema(extractSqlBlock(DDL));
    expect(ts).toContain('import { pgTable');
    expect(ts).toContain('from "drizzle-orm/pg-core"');
    expect(ts).toContain('pgTable("contacts"');
    expect(ts).toContain('pgTable("rdv"');
    expect(ts).toContain('uuid("id").defaultRandom().primaryKey()');
    expect(ts).toContain('varchar("name", { length: 120 }).notNull()');
    expect(ts).toContain('text("message")');
    expect(ts).toContain('timestamp("created_at", { withTimezone: true }).defaultNow().notNull()');
    expect(ts).toContain('varchar("client_name", { length: 120 })');
    // Colonne nullable : pas de .notNull()
    expect(ts).toContain('text("notes")');
    expect(ts).not.toContain('text("notes").notNull()');
  });

  it("type inconnu dégradé en text — le fichier compile quand même", () => {
    const ts = deriveDrizzleSchema("CREATE TABLE t (a uuid PRIMARY KEY, b weirdtype NOT NULL);");
    expect(ts).toContain('text("b").notNull()');
    expect(ts).not.toContain("weirdtype(");
  });

  it("DDL sans CREATE TABLE → refus honnête", () => {
    expect(() => deriveDrizzleSchema("SELECT 1;")).toThrow();
  });
});

describe("siteContentSchema (T031)", () => {
  it("accepte un contenu métier valide", () => {
    const ok = siteContentSchema.safeParse({
      title: "Salon Élégance",
      tagline: "Votre look, notre expertise.",
      sections: [
        { heading: "Services", body: "Coupe, coloration et soins signature." },
        { heading: "Contact", body: "Réservez votre créneau en ligne." },
      ],
    });
    expect(ok.success).toBe(true);
  });

  it("refuse sections insuffisantes ou corps trop court", () => {
    expect(siteContentSchema.safeParse({ title: "x", tagline: "ok tagline here", sections: [] }).success).toBe(false);
    expect(
      siteContentSchema.safeParse({
        title: "Titre valide",
        tagline: "tagline valide ici",
        sections: [{ heading: "Un", body: "court" }],
      }).success,
    ).toBe(false);
  });
});

describe("scaffoldFiles (T030)", () => {
  it("couvre les fichiers clés Next.js et aucun ne contient de secret", () => {
    const files = scaffoldFiles(PROJECT);
    const paths = files.map((f) => f.path);
    for (const required of [
      "package.json",
      "next.config.ts",
      "tsconfig.json",
      "postcss.config.mjs",
      "next-env.d.ts",
      ".env.example",
      "README.md",
      "src/app/layout.tsx",
      "src/app/globals.css",
      "src/app/api/health/route.ts",
      "src/app/api/lead/route.ts",
    ]) {
      expect(paths).toContain(required);
    }
    for (const f of files) {
      expect(findSecretLike(f.content), `secret dans ${f.path}`).toBeNull();
      expect(f.content.length).toBeLessThan(20_000);
    }
    // .env.example ne porte AUCUNE valeur, même commentée n'est pas un secret.
    const env = files.find((f) => f.path === ".env.example")!;
    expect(env.content).not.toMatch(/postgres:\/\/[^\s]+:[^\s]+@/);
  });
});
