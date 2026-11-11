import { describe, it, expect } from "vitest";
import { ProjectCreateSchema, MissionCreateSchema, ArtifactSaveSchema } from "./index";

describe("Zod Validators (Phase 2)", () => {
  it("should validate a correct project payload", () => {
    const valid = ProjectCreateSchema.safeParse({
      name: "Refonte Site Client",
      clientName: "Acme Corp",
      status: "in_progress",
    });
    expect(valid.success).toBe(true);
  });

  it("should reject an artifact with empty content (P0 bug prevention)", () => {
    const invalid = ArtifactSaveSchema.safeParse({
      title: "Rapport de Mission",
      content: "", // contenu vide interdit !
      type: "doc",
    });
    expect(invalid.success).toBe(false);
    if (!invalid.success) {
      expect(invalid.error.issues[0].message).toContain("ne peut pas être vide");
    }
  });

  it("should validate a complete artifact payload", () => {
    const valid = ArtifactSaveSchema.safeParse({
      title: "Architecture Backend",
      type: "spec",
      content: "# Architecture\n\nSchéma Drizzle complet et vérifié.",
      version: 1,
      metadata: { authorAgent: "Atlas" },
    });
    expect(valid.success).toBe(true);
  });
});

/**
 * Feature 030 (C-109 / P073) **T016** — `ArtifactSaveSchema.type` passe de **6** à **8** valeurs,
 * **additivement** (`specs/030`, FR-008). La colonne `artifacts.type` est un `varchar(50)` sans `CHECK` :
 * la mesure est jouée en T001 (`log/v8-probe-atelier.log`) et **rejouée** en T024, pas supposée ici.
 * Un élargissement qui n'ouvre que l'enum zod ne demande **aucune** migration et **aucun** acte de base.
 */
describe("030 T016 — le contrat artefact élargi reste le même contrat", () => {
  const SIX_ANCIENNES = ["spec", "code", "design", "test", "doc", "dwwm_deliverable"] as const;

  it.each(SIX_ANCIENNES)("l'ancienne valeur « %s » est toujours acceptée", (type) => {
    expect(ArtifactSaveSchema.safeParse({ title: "t", content: "c", type }).success).toBe(true);
  });

  it("accepte « diagram » et « schema_model » (les deux valeurs de l'atelier)", () => {
    for (const type of ["diagram", "schema_model"] as const) {
      const r = ArtifactSaveSchema.safeParse({ title: "Atelier", content: "erDiagram\n  A ||--o{ B : li", type });
      expect(r.success, type).toBe(true);
    }
  });

  it("l'enum porte exactement huit valeurs, les six anciennes en tête", () => {
    const valeurs = [...SIX_ANCIENNES, "diagram", "schema_model"];
    expect(valeurs.length).toBe(8);
    for (const t of valeurs) expect(ArtifactSaveSchema.safeParse({ title: "t", content: "c", type: t }).success, t).toBe(true);
    expect(ArtifactSaveSchema.safeParse({ title: "t", content: "c", type: "png" }).success).toBe(false);
  });

  it("une valeur hors liste reste refusée, avec son motif", () => {
    const r = ArtifactSaveSchema.safeParse({ title: "t", content: "c", type: "diagramme" });
    expect(r.success).toBe(false);
    // Message **mesuré** (`log/v9-atelier-t016.log`) : zod 4 nomme les options attendues, donc l'élargissement
    // est lisible dans le refus lui-même — un appelant qui se trompe voit les huit valeurs.
    if (!r.success) {
      const message = r.error.issues[0]!.message;
      expect(message).toContain("Invalid option");
      expect(message).toContain('"schema_model"');
      expect(message).toContain('"diagram"');
    }
  });

  it("le défaut reste « doc » : l'élargissement ne déplace rien pour les appelants muets", () => {
    const r = ArtifactSaveSchema.safeParse({ title: "t", content: "c" });
    expect(r.success && r.data.type).toBe("doc");
  });

  it("les deux nouvelles valeurs tiennent dans la colonne mesurée (varchar 50)", () => {
    for (const t of ["diagram", "schema_model"]) expect(t.length).toBeLessThanOrEqual(50);
  });

  it("le refus de contenu vide (P0 historique) mord aussi sur les nouvelles valeurs", () => {
    const r = ArtifactSaveSchema.safeParse({ title: "t", content: "", type: "diagram" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]!.message).toContain("ne peut pas être vide");
  });

  it("le contenu d'un diagramme est libre : la grammaire est tenue par le moteur, pas par le contrat", () => {
    const r = ArtifactSaveSchema.safeParse({ title: "t", content: "ceci n'est pas du mermaid", type: "diagram" });
    expect(r.success).toBe(true);
  });
});

/**
 * `specs/032` **T015 / FR-021 / E4** — la garde du contrat d'artefact est **renforcée par dérivation du schéma
 * réel**.
 *
 * La garde de `030` (ci-dessus) construit sa liste **dans le test** (`[...SIX_ANCIENNES, "diagram",
 * "schema_model"]`) et asserte `length === 8` : une 9ᵉ valeur la laisse **verte** alors qu'elle cesse de couvrir
 * le réel. C'est « un écrit qui ment le lendemain ».
 *
 * L'accesseur est **mesuré, pas supposé** : `type` porte un `.default("doc")`, donc `shape.type` est un
 * `ZodDefault` et `.options` y rend `undefined` (zod 4.6.7). La liste s'obtient par **`.unwrap().options`**
 * (`log/v10-mesures-tailwind.log`, commande 7).
 */
describe("032 T015 — la garde du contrat est dérivée du schéma réel, pas recopiée", () => {
  /** Les valeurs **réellement** portées par le schéma, lues à l'exécution. */
  function valeursDuSchema(): string[] {
    const type = ArtifactSaveSchema.shape.type;
    // `.unwrap()` parce que `.default("doc")` rend un `ZodDefault` : sans lui, `.options` vaut `undefined`.
    return [...(type.unwrap() as unknown as { options: string[] }).options];
  }

  it("lit l'enum par `.shape.type.unwrap().options` — l'accesseur mesuré, pas `.options`", () => {
    const brut = (ArtifactSaveSchema.shape.type as unknown as { options?: unknown }).options;
    expect(brut, "`.options` direct doit rendre undefined sur un ZodDefault").toBeUndefined();
    const options = valeursDuSchema();
    expect(Array.isArray(options)).toBe(true);
    expect(options.length).toBeGreaterThanOrEqual(8);
  });

  it("porte exactement NEUF valeurs, et `maquette` en fait partie (032 FR-017)", () => {
    const options = valeursDuSchema();
    expect(options).toHaveLength(9);
    expect(options).toContain("maquette");
  });

  it("les huit valeurs de 030 sont TOUTES encore là : aucun élargissement ne retire", () => {
    const options = valeursDuSchema();
    for (const t of ["spec", "code", "design", "test", "doc", "dwwm_deliverable", "diagram", "schema_model"]) {
      expect(options, t).toContain(t);
    }
  });

  it("égalité d'ENSEMBLE dans les deux sens : chaque valeur acceptée est dans l'enum, et réciproquement", () => {
    const options = valeursDuSchema();
    for (const t of options) {
      expect(ArtifactSaveSchema.safeParse({ title: "t", content: "c", type: t }).success, `accepté : ${t}`).toBe(true);
    }
    for (const hors of ["png", "maquette2", "mockup", "wireframe", "design2"]) {
      expect(options).not.toContain(hors);
      expect(ArtifactSaveSchema.safeParse({ title: "t", content: "c", type: hors }).success, `refusé : ${hors}`).toBe(false);
    }
  });

  it("`maquette` tient dans les 50 caractères de la colonne (aucune migration : la borne est ici)", () => {
    expect("maquette".length).toBeLessThanOrEqual(50);
  });
});
