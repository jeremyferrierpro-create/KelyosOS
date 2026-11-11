/**
 * 030 T012 — le modèle de schéma **refuse** ce que la génération ne sait pas tenir (`specs/030`, FR-012, SC-006).
 *
 * Joué **rouge d'abord** (`log/v9-atelier-schema-rouge.log`) : chaque refus nommé ici a été observé absent avant
 * d'exister. Le précédent mesuré est `diagrams/parse.test.ts` (84 tests, même discipline) et la règle de
 * `plan.md` § 2.2 : « une cardinalité qui promet une mécanisation que le modèle ne porte pas est un refus,
 * pas un avertissement ».
 */

import { describe, expect, it } from "vitest";

import {
  attribut,
  CARDINALITES,
  entiteDe,
  modeleEstValide,
  modeleVide,
  relation,
  RESERVES_SQL,
  TYPES_POURVUS,
  validerModele,
  type ModeleSchema,
} from "./model";

/** Un modèle minimal **valide** — le témoin dont on retire une pièce pour provoquer un refus nommé. */
function modeleDeBase(): ModeleSchema {
  const m = modeleVide("devis");
  m.entites.push(
    entiteDe("client", [attribut("id", "uuid", { identifiant: true }), attribut("raison_sociale", "text")]),
    entiteDe("devis", [
      attribut("id", "uuid", { identifiant: true }),
      attribut("client_id", "uuid", { cle: { entite: "client", attribut: "id" } }),
    ]),
  );
  m.relations.push(relation("client", "devis", "1-N", "etabli"));
  return m;
}

function codes(m: ModeleSchema): string[] {
  return validerModele(m).map((v) => v.code);
}

describe("030 T012 — le modèle valide passe", () => {
  it("un modèle à deux entités et une clef étrangère est valide", () => {
    expect(validerModele(modeleDeBase())).toEqual([]);
    expect(modeleEstValide(modeleDeBase())).toBe(true);
  });

  it("les fabriques laissent explicites les sept champs d'un attribut", () => {
    expect(attribut("note", "text", { obligatoire: false })).toMatchObject({
      nom: "note",
      type: "text",
      obligatoire: false,
      identifiant: false,
      cle: null,
      commentaire: null,
    });
  });

  it("les listes pourvues sont nommées et bornées", () => {
    expect(CARDINALITES).toEqual(["1-1", "1-N", "N-M"]);
    expect(TYPES_POURVUS.length).toBe(11);
    expect(RESERVES_SQL.length).toBeGreaterThanOrEqual(30);
    expect(RESERVES_SQL.every((w) => w === w.toLowerCase())).toBe(true);
  });
});

describe("030 T012 — les refus nommés", () => {
  it("refuse un schéma sans nom", () => {
    const m = modeleDeBase();
    m.nom = "  ";
    expect(codes(m)).toContain("MODEL_NAME_EMPTY");
  });

  it("refuse un schéma sans entité", () => {
    expect(codes(modeleVide("vide"))).toContain("MODEL_EMPTY");
  });

  it("refuse une entité sans attribut d'identifiant", () => {
    const m = modeleDeBase();
    m.entites[1]!.attributs = m.entites[1]!.attributs.filter((a) => !a.identifiant);
    expect(codes(m)).toContain("ENTITY_WITHOUT_IDENTITY");
  });

  it("refuse une entité sans attribut du tout", () => {
    const m = modeleDeBase();
    m.entites.push(entiteDe("journal", []));
    expect(codes(m)).toContain("ENTITY_WITHOUT_ATTRIBUTE");
  });

  it("refuse un nom d'entité qui est un mot réservé SQL", () => {
    const m = modeleDeBase();
    m.entites.push(entiteDe("select", [attribut("id", "uuid", { identifiant: true })]));
    expect(codes(m)).toContain("ENTITY_NAME_RESERVED");
  });

  it("refuse un nom d'entité avec majuscule, espace ou tiret", () => {
    for (const nom of ["Client", "ma commande", "mon-devis", "1client", "a".repeat(70)]) {
      const m = modeleDeBase();
      m.entites.push(entiteDe(nom, [attribut("id", "uuid", { identifiant: true })]));
      expect(codes(m), nom).toContain("ENTITY_NAME_INVALID");
    }
  });

  it("refuse une entité déclarée deux fois", () => {
    const m = modeleDeBase();
    m.entites.push(entiteDe("client", [attribut("id", "uuid", { identifiant: true })]));
    expect(codes(m)).toContain("ENTITY_DUPLICATED");
  });

  it("refuse un attribut sans type et un type hors des onze pourvus", () => {
    const m = modeleDeBase();
    m.entites[0]!.attributs.push(attribut("adresse", ""));
    m.entites[0]!.attributs.push(attribut("photo", "blob"));
    const v = validerModele(m);
    expect(v.map((x) => x.code)).toContain("ATTRIBUTE_TYPE_MISSING");
    expect(v.map((x) => x.code)).toContain("ATTRIBUTE_TYPE_UNKNOWN");
    expect(v.find((x) => x.code === "ATTRIBUTE_TYPE_UNKNOWN")!.detail).toContain("11 types pourvus");
  });

  it("refuse un nom d'attribut réservé et un nom d'attribut invalide", () => {
    const m = modeleDeBase();
    m.entites[0]!.attributs.push(attribut("order", "text"));
    m.entites[0]!.attributs.push(attribut("Bon Pour", "text"));
    expect(codes(m)).toEqual(expect.arrayContaining(["ATTRIBUTE_NAME_RESERVED", "ATTRIBUTE_NAME_INVALID"]));
  });

  it("refuse un attribut déclaré deux fois dans la même entité", () => {
    const m = modeleDeBase();
    m.entites[0]!.attributs.push(attribut("raison_sociale", "text"));
    expect(codes(m)).toContain("ATTRIBUTE_DUPLICATED");
  });

  it("refuse une clef étrangère qui désigne une entité inconnue", () => {
    const m = modeleDeBase();
    m.entites[1]!.attributs[1]!.cle = { entite: "fournisseur", attribut: "id" };
    expect(codes(m)).toContain("FK_TARGET_UNKNOWN");
  });

  it("refuse une clef étrangère qui désigne un attribut inexistant", () => {
    const m = modeleDeBase();
    m.entites[1]!.attributs[1]!.cle = { entite: "client", attribut: "code_insee" };
    expect(codes(m)).toContain("FK_TARGET_ATTRIBUTE_UNKNOWN");
  });

  it("refuse une clef étrangère qui désigne un attribut non identifiant", () => {
    const m = modeleDeBase();
    m.entites[1]!.attributs[1]!.cle = { entite: "client", attribut: "raison_sociale" };
    expect(codes(m)).toContain("FK_TARGET_NOT_IDENTITY");
  });

  it("refuse une relation dont une extrémité n'existe pas", () => {
    const m = modeleDeBase();
    m.relations.push(relation("client", "facture", "1-N", "donne"));
    expect(validerModele(m).filter((v) => v.code === "RELATION_ENDPOINT_UNKNOWN").length).toBe(1);
  });

  it("refuse une cardinalité hors des trois tenues", () => {
    const m = modeleDeBase();
    // Le typage TypeScript interdit déjà une cardinalité inventée : la garde jouée ici est celle du **monde
    // extérieur** (un modèle chargé depuis un artefact), que le compilateur ne voit pas.
    (m.relations[0] as { cardinalite: unknown }).cardinalite = "N-N";
    expect(codes(m)).toContain("RELATION_CARDINALITY_UNKNOWN");
    expect(CARDINALITES).toEqual(["1-1", "1-N", "N-M"]);
  });

  it("refuse une relation déclarée deux fois entre les mêmes entités", () => {
    const m = modeleDeBase();
    m.relations.push(relation("client", "devis", "1-N", "etabli_bis"));
    expect(codes(m)).toContain("RELATION_DUPLICATED");
  });
});

describe("030 T012 — les cardinalités qui promettent plus que ce qu'elles portent", () => {
  it("refuse un 1-N sans clef étrangère de l'enfant vers le parent", () => {
    const m = modeleDeBase();
    m.entites[1]!.attributs = m.entites[1]!.attributs.filter((a) => !a.cle);
    const v = validerModele(m).find((x) => x.code === "CARDINALITY_IMPOSSIBLE");
    expect(v?.detail).toContain("clef vers");
  });

  it("refuse un 1-1 dont la clef étrangère n'est pas aussi identifiant", () => {
    const m = modeleDeBase();
    m.relations[0]!.cardinalite = "1-1";
    expect(codes(m)).toContain("CARDINALITY_IMPOSSIBLE");
    m.entites[1]!.attributs[1]!.identifiant = true;
    expect(validerModele(m)).toEqual([]);
  });

  it("refuse un N-M sans entité de jointure portant les deux clefs", () => {
    const m = modeleDeBase();
    m.relations[0]!.cardinalite = "N-M";
    expect(codes(m)).toContain("CARDINALITY_IMPOSSIBLE");
  });

  it("accepte un N-M dès que la jointure existe, et elle seule porte les deux clefs", () => {
    const m = modeleDeBase();
    m.relations[0]!.cardinalite = "N-M";
    const tag = entiteDe("etiquette", [
      attribut("client_id", "uuid", { identifiant: true, cle: { entite: "client", attribut: "id" } }),
      attribut("devis_id", "uuid", { identifiant: true, cle: { entite: "devis", attribut: "id" } }),
    ]);
    m.entites.push(tag);
    expect(validerModele(m), JSON.stringify(validerModele(m))).toEqual([]);
  });
});

describe("030 T012 — la validation ne répare rien", () => {
  it("nomme chaque faute et n'en corrige aucune en silence", () => {
    const m = modeleDeBase();
    m.entites[0]!.nom = "Client";
    m.entites[1]!.attributs[1]!.type = "blob";
    const avant = JSON.stringify(m);
    validerModele(m);
    expect(JSON.stringify(m)).toBe(avant);
    expect(validerModele(m).length).toBeGreaterThanOrEqual(2);
  });

  it("cumule les refus d'un même modèle au lieu de s'arrêter au premier", () => {
    const m = modeleVide("");
    m.entites.push(entiteDe("select", []));
    expect(validerModele(m).length).toBeGreaterThanOrEqual(4);
  });

  it("un modèle invalide n'est jamais « valide avec un avertissement »", () => {
    const m = modeleDeBase();
    m.entites[0]!.attributs.push(attribut("", "text"));
    expect(modeleEstValide(m)).toBe(false);
  });
});
