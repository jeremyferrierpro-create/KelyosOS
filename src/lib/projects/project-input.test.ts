/**
 * Feature 014 — contrats d'entrée du Projet/Workspace (module pur).
 *
 * Ce qui est figé ici : le slug est DÉRIVÉ (jamais fourni), borné, déterministe ; et un
 * corps client ne peut PAS porter de tenant — un `tenantId` glissé dans la charge utile
 * n'existe simplement pas dans la forme analysée.
 */
import { describe, it, expect } from "vitest";
import {
  PROJECT_DESCRIPTION_MAX,
  PROJECT_NAME_MAX,
  PROJECT_SLUG_MAX,
  ProjectCreateInputSchema,
  deriveProjectSlug,
  slugWithSuffix,
} from "./project-input";

describe("deriveProjectSlug — déterminisme et robustesse", () => {
  it("translittère accents, majuscules et ponctuation", () => {
    expect(deriveProjectSlug("Réunion Client – Phase 2")).toBe("reunion-client-phase-2");
    expect(deriveProjectSlug("  ÉTÉ / Été  ")).toBe("ete-ete");
  });

  it("ne produit jamais de tiret en tête ni en queue", () => {
    expect(deriveProjectSlug("--- Espace ---")).toBe("espace");
    const long = deriveProjectSlug(`${"a".repeat(99)}-fin`);
    expect(long.startsWith("-")).toBe(false);
    expect(long.endsWith("-")).toBe(false);
  });

  it("borne à PROJECT_SLUG_MAX caractères", () => {
    expect(deriveProjectSlug("a".repeat(400)).length).toBe(PROJECT_SLUG_MAX);
  });

  it("nom sans aucun caractère latin → repli (jamais de slug vide)", () => {
    expect(deriveProjectSlug("日本語")).toBe("projet");
    expect(deriveProjectSlug("!!!", "espace")).toBe("espace");
  });

  it("est déterministe : le même nom donne toujours le même slug", () => {
    const a = deriveProjectSlug("Dossier Client Ünïcode");
    const b = deriveProjectSlug("Dossier Client Ünïcode");
    expect(a).toBe(b);
    expect(a).toBe("dossier-client-unicode");
  });
});

describe("slugWithSuffix — unicité bornée", () => {
  it("premier essai = slug de base", () => {
    expect(slugWithSuffix("espace", 1)).toBe("espace");
    expect(slugWithSuffix("espace", 0)).toBe("espace");
  });

  it("essaie -2, -3, … sans jamais dépasser la borne", () => {
    expect(slugWithSuffix("espace", 2)).toBe("espace-2");
    const full = slugWithSuffix("a".repeat(PROJECT_SLUG_MAX), 12);
    expect(full.length).toBeLessThanOrEqual(PROJECT_SLUG_MAX);
    expect(full.endsWith("-12")).toBe(true);
    expect(full.slice(0, -3).length).toBe(PROJECT_SLUG_MAX - 3);
  });
});

describe("ProjectCreateInputSchema — le client ne choisit ni la clé, ni le tenant", () => {
  it("nom requis et trimé, description et statut optionnels", () => {
    expect(ProjectCreateInputSchema.parse({ name: "  Espace  " })).toEqual({ name: "Espace" });
    const full = ProjectCreateInputSchema.parse({ name: "E", description: " d ", status: "archived" });
    expect(full).toEqual({ name: "E", description: "d", status: "archived" });
  });

  it("nom vide ou trop long → refus", () => {
    expect(ProjectCreateInputSchema.safeParse({ name: "   " }).success).toBe(false);
    expect(ProjectCreateInputSchema.safeParse({ name: "a".repeat(PROJECT_NAME_MAX + 1) }).success).toBe(false);
    expect(ProjectCreateInputSchema.safeParse({ name: "a".repeat(PROJECT_NAME_MAX) }).success).toBe(true);
  });

  it("description trop longue → refus ; null acceptée", () => {
    expect(
      ProjectCreateInputSchema.safeParse({ name: "E", description: "a".repeat(PROJECT_DESCRIPTION_MAX + 1) }).success,
    ).toBe(false);
    expect(ProjectCreateInputSchema.parse({ name: "E", description: null }).description).toBeNull();
  });

  it("statut hors énumération → refus", () => {
    expect(ProjectCreateInputSchema.safeParse({ name: "E", status: "supprimé" }).success).toBe(false);
  });

  it("`tenantId` et `slug` envoyés par le client sont ABSENTS de la forme analysée", () => {
    const parsed = ProjectCreateInputSchema.parse({
      name: "Espace",
      tenantId: "tenant-étranger",
      slug: "slug-impose-par-le-client",
    });
    expect(parsed).toEqual({ name: "Espace" });
    expect("tenantId" in parsed).toBe(false);
    expect("slug" in parsed).toBe(false);
  });
});
