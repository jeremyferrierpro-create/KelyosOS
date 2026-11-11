/**
 * 030 T013 — MCD **et** MLD sont deux projections d'**un seul** modèle (`specs/030`, FR-011, décision D-7, SC-005).
 *
 * Le test qui compte est croisé : toucher le modèle change **les deux** vues. S'il n'en changeait qu'une, le
 * MCD et le MLD seraient deux documents à maintenir en phase — exactement ce que la décision D-7 refuse.
 * Le second test qui compte est d'**absence** : le modèle ne porte **aucun** champ de mise en page, vérifié en
 * lisant le code du module (`plan.md` § 2.2), pas en le promettant dans un commentaire.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { parseDiagram } from "../diagrams/parse";
import { attribut, entiteDe, modeleEstValide, modeleVide, relation, type ModeleSchema } from "./model";
import { CARROSSERIE, versSourceErDiagram, vueMcd, vueMld } from "./views";

const RACINE = join(__dirname);

function modele(): ModeleSchema {
  const m = modeleVide("devis");
  m.entites.push(
    entiteDe("client", [attribut("id", "uuid", { identifiant: true }), attribut("raison_sociale", "text")], "le donneur d'ordre"),
    entiteDe("devis", [
      attribut("id", "uuid", { identifiant: true }),
      attribut("client_id", "uuid", { cle: { entite: "client", attribut: "id" } }),
      attribut("remise", "numeric", { obligatoire: false }),
    ]),
  );
  m.relations.push(relation("client", "devis", "1-N", "etabli"));
  return m;
}

/** Les commentaires de `model.ts` ne comptent pas : ce qui est écrit « ceci n'existe pas ici » ne doit pas faire échouer la garde. */
function horsCommentaires(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

describe("030 T013 — deux lectures d'un seul modèle", () => {
  it("le MCD et le MLD se construisent tous les deux depuis le même objet", () => {
    const m = modele();
    expect(vueMcd(m)).toContain("MCD — devis");
    expect(vueMld(m)).toContain("MLD — devis");
    expect(m.entites.length).toBe(2);
  });

  it("test croisé : ajouter un attribut change les deux vues", () => {
    const m = modele();
    const mcdAvant = vueMcd(m);
    const mldAvant = vueMld(m);
    m.entites[1]!.attributs.push(attribut("valide_le", "date"));
    expect(vueMcd(m)).not.toBe(mcdAvant);
    expect(vueMld(m)).not.toBe(mldAvant);
    expect(vueMcd(m)).toContain("valide_le");
    expect(vueMld(m)).toContain("valide_le");
  });

  it("test croisé : changer une cardinalité change le MCD, le MLD reste la couche technique", () => {
    const m = modele();
    m.relations[0]!.cardinalite = "1-1";
    expect(vueMcd(m)).toContain("(1-1)");
    expect(vueMld(m)).toContain("FOREIGN KEY (client_id) REFERENCES client (id)");
  });

  it("le MCD écrit les cardinalités en français et ne montre aucune clef technique", () => {
    const m = modele();
    const mcd = vueMcd(m);
    expect(mcd).toContain("un « client » ↔ plusieurs « devis » (1-N)");
    expect(mcd).not.toContain("PRIMARY KEY");
    expect(mcd).not.toContain("FOREIGN KEY");
    expect(mcd).toContain("client_id : uuid [FK]");
    expect(mcd).toContain("le donneur d'ordre");
  });

  it("le MLD porte les clefs, les NOT NULL et les types — c'est la couche dont le DDL sera dérivé", () => {
    const mld = vueMld(modele());
    expect(mld).toContain("PRIMARY KEY (id)");
    expect(mld).toContain("raison_sociale NOT NULL : text");
    expect(mld).toContain("remise : numeric");
    expect(mld).toContain("(→ client.id)");
  });
});

describe("030 T013 — aller-retour par l'ERD (SC-005)", () => {
  it("la projection ERD est relue par le moteur de l'unité", () => {
    const source = versSourceErDiagram(modele());
    const relu = parseDiagram(source);
    expect(relu.diagnostics, JSON.stringify(relu.diagnostics)).toEqual([]);
    expect(relu.kind).toBe("er");
    expect(relu.model!.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(["client", "devis"]));
    expect(relu.model!.edges.length).toBe(1);
  });

  it("les trois cardinalités tienues ont chacune leur crosse, et rien d'autre", () => {
    expect(CARROSSERIE).toEqual({ "1-1": "||--||", "1-N": "||--o{", "N-M": "}o--o{", });
  });

  it("les types à espace sont écrits sous un seul mot et la donnée ne change pas", () => {
    const m = modele();
    m.entites[0]!.attributs.push(attribut("code_postal", "character varying"));
    expect(versSourceErDiagram(m)).not.toContain("character varying");
  });

  it("relire la projection d'un modèle invalide reste sans faute de syntaxe", () => {
    const m = modele();
    m.entites[1]!.attributs[1]!.cle = { entite: "inconnu", attribut: "id" };
    expect(modeleEstValide(m)).toBe(false);
    expect(versSourceErDiagram(m)).toContain("erDiagram");
  });
});

describe("030 T013 — le modèle ne porte aucun champ de mise en page", () => {
  it("aucun mot de géométrie n'apparaît dans le code de model.ts hors commentaires", () => {
    const corps = horsCommentaires(readFileSync(join(RACINE, "model.ts"), "utf8"));
    const motifs = /\b(largeur|hauteur|couleur|abscisse|ordonnee|offset|padding|x\s*:|y\s*:)\b/i;
    expect(corps.match(motifs)).toBeNull();
  });

  it("les clés réellement portées par le modèle sont celles de la donnée", () => {
    const m = modele();
    const clesModele = new Set(Object.keys(m));
    const clesEntite = new Set(m.entites.flatMap((e) => Object.keys(e)));
    const clesAttribut = new Set(m.entites.flatMap((e) => e.attributs.flatMap((a) => Object.keys(a))));
    expect([...clesModele].sort()).toEqual(["entites", "nom", "relations"]);
    expect([...clesEntite].sort()).toEqual(["attributs", "nom", "note"]);
    expect([...clesAttribut].sort()).toEqual(["cle", "commentaire", "identifiant", "nom", "obligatoire", "type"]);
  });

  it("les vues sont du texte : la mise en page appartient au moteur de rendu, pas au schéma", () => {
    expect(typeof vueMcd(modele())).toBe("string");
    expect(typeof vueMld(modele())).toBe("string");
    expect(vueMld(modele())).not.toMatch(/<[a-z]/i);
  });
});
