/**
 * Feature 030 (C-109 / P073) T005–T008 — l'analyseur du sous-ensemble.
 *
 * Le contrat testé n'est **pas** « ça rend un joli dessin » : c'est « une source comprise produit un modèle
 * complet, et une source non comprise produit un diagnostic **nommé** et **aucun** modèle ». Un rectangle
 * vide dessiné sur une syntaxe ignorée serait une réussite fausse — c'est exactement ce que SC-002 interdit.
 */
import { describe, expect, it } from "vitest";
import { parseDiagram } from "./parse";
import { DIAGRAM_KINDS, HELD_KINDS, findKindByHeader, kindById } from "./kinds";
import { checkModelInvariants, emptyModel } from "./model";

/** Un refus doit être **nommé** : le test vérifie le code, pas seulement « il y a un tableau non vide ». */
function firstDiagnostic(source: string) {
  const r = parseDiagram(source);
  expect(r.diagnostics.length, `« ${source} » aurait dû être refusé`).toBeGreaterThan(0);
  return r.diagnostics[0]!;
}

describe("kinds.ts — la liste des natures est la seule source vivante", () => {
  it("six natures demandées par le produit, cinq tenues", () => {
    expect(DIAGRAM_KINDS).toHaveLength(6);
    expect(HELD_KINDS).toHaveLength(5);
    expect(HELD_KINDS.map((k) => k.id)).toEqual(["flowchart", "class", "sequence", "er", "c4"]);
  });

  it("le cas d'usage est déclaré non tenu, avec son motif écrit pour l'opérateur", () => {
    const usecase = kindById("usecase");
    expect(usecase.held).toBe(false);
    expect(usecase.motif).toMatch(/aucune syntaxe native/i);
    expect(usecase.motif!.length).toBeGreaterThan(40);
  });

  it("chaque nature tenue a au moins un en-tête et une description de ce qu'elle couvre", () => {
    for (const k of HELD_KINDS) {
      expect(k.headers.length, k.id).toBeGreaterThan(0);
      expect(k.couvre.length, k.id).toBeGreaterThan(10);
    }
  });

  it("les alias d'en-tête sont reconnus sans regarder la casse", () => {
    expect(findKindByHeader("flowchart TD")?.id).toBe("flowchart");
    expect(findKindByHeader("graph LR")?.id).toBe("flowchart");
    expect(findKindByHeader("  sequenceDiagram  ")?.id).toBe("sequence");
    expect(findKindByHeader("C4Context")?.id).toBe("c4");
    expect(findKindByHeader("classDiagram")?.id).toBe("class");
    expect(findKindByHeader("erDiagram")?.id).toBe("er");
    expect(findKindByHeader("mindmap")).toBeUndefined();
  });
});

describe("flux — ce que le sous-ensemble tient", () => {
  it("rend les cinq formes de nœud et les quatre styles d'arête", () => {
    const r = parseDiagram(["flowchart TD", "A[carré] --> B(arrondi)", "B --> C{losange}", "C --> D([stade])", "B ==> E", "E -.-> F"].join("\n"));
    expect(r.diagnostics).toEqual([]);
    expect(r.kind).toBe("flowchart");
    const model = r.model!;
    expect(model.direction).toBe("TD");
    expect(model.nodes.map((n) => n.shape)).toEqual(["square", "round", "diamond", "stadium", "square", "square"]);
    expect(model.edges).toHaveLength(5);
    expect(model.edges.filter((e) => e.style === "thick")).toHaveLength(1);
    expect(model.edges.filter((e) => e.style === "dotted")).toHaveLength(1);
  });

  it("distingue les deux écritures d'une étiquette sur arête", () => {
    const r = parseDiagram(["flowchart LR", "A -->|par barres| B", "C -- par mots --> D"].join("\n"));
    expect(r.diagnostics).toEqual([]);
    expect(r.model!.edges.map((e) => e.label)).toEqual(["par barres", "par mots"]);
  });

  it("accepte un sous-graphe et rattache ses nœuds", () => {
    const r = parseDiagram(["flowchart TD", "subgraph equipe [Equi]", "A --> B", "end", "B --> C"].join("\n"));
    expect(r.diagnostics).toEqual([]);
    expect(r.model!.groups).toHaveLength(1);
    expect(r.model!.nodes.find((n) => n.id === "A")!.group).toBe(r.model!.groups[0]!.id);
    expect(r.model!.nodes.find((n) => n.id === "C")!.group).toBeNull();
  });

  it("un libellé contenant une flèche reste du texte", () => {
    const r = parseDiagram(["flowchart TD", "A[relance --> client] --> B"].join("\n"));
    expect(r.diagnostics).toEqual([]);
    expect(r.model!.nodes[0]!.label).toBe("relance --> client");
    expect(r.model!.edges).toHaveLength(1);
  });
});

describe("classes, séquence, ERD et C4 — une nature tenues chacune leur tour", () => {
  it("classDiagram : membres et trois relations", () => {
    const r = parseDiagram(["classDiagram", "class Commande { +ref: String +tot: Number }", "class Louee", "class Colis", "Commande <|-- Louee", "Commande *-- Ligne", "Commande o-- Colis", "Commande : +statut: String"].join("\n"));
    expect(r.diagnostics).toEqual([]);
    expect(r.model!.nodes.find((n) => n.id === "Commande")!.attributes).toEqual(["+ref: String", "+tot: Number", "+statut: String"]);
    expect(r.model!.edges.map((e) => e.style).sort()).toEqual(["aggregation", "composition", "inheritance"]);
  });

  it("sequenceDiagram : acteurs, messages, loop et alt/else", () => {
    const r = parseDiagram(["sequenceDiagram", "actor Client", "participant Facturier", "Client->>Facturier: payer", "alt dû", "Facturier-->>Client: reçu", "else rien", "Facturier-->>Client: néant", "end", "loop trois fois", "Facturier->>Facturier: relancer", "end"].join("\n"));
    expect(r.diagnostics).toEqual([]);
    const m = r.model!;
    expect(m.actors.map((a) => a.kind)).toEqual(["actor", "participant"]);
    expect(m.messages).toHaveLength(4);
    expect(m.messages[3]!.style).toBe("sync");
    expect(m.frames.map((f) => f.kind)).toEqual(["alt", "loop"]);
    expect(m.frames[0]!.from).toBe(1);
    expect(m.frames[0]!.to).toBe(2);
  });

  it("erDiagram : cardinalités crochues et blocs d'attributs", () => {
    const r = parseDiagram(["erDiagram", "CLIENT ||--o{ CONTRAT : signe", "CLIENT {", "string id PK", "}", "CONTRAT {", "string client_id FK", "date effective", "}"].join("\n"));
    expect(r.diagnostics).toEqual([]);
    const e = r.model!.edges[0]!;
    expect([e.fromCard, e.toCard]).toEqual(["||", "o{"]);
    expect(r.model!.nodes.find((n) => n.id === "CONTRAT")!.attributes).toEqual(["string client_id FK", "date effective"]);
    expect(r.model!.nodes.find((n) => n.id === "CONTRAT")!.shape).toBe("entity");
  });

  it("C4Context : frontière, éléments et relation étiquetée", () => {
    const r = parseDiagram(["C4Context", "Person(client, \"Client\", \"qui commande\")", "System_Boundary(atelier, \"Atelier\") {", "System(hub, \"Production web\", \"orchestre\")", "}", "Rel(client, hub, \"passe commande\")"].join("\n"));
    expect(r.diagnostics).toEqual([]);
    const m = r.model!;
    expect(m.groups).toHaveLength(1);
    expect(m.nodes.find((n) => n.id === "hub")!.group).toBe(m.groups[0]!.id);
    expect(m.nodes.find((n) => n.id === "hub")!.shape).toBe("system");
    expect(m.edges[0]!.label).toBe("passe commande");
  });
});

describe("SC-002 — les refus nommés (douze au moins, et chacun avec son « attendu »)", () => {
  const cas: { source: string; code: string; dit?: RegExp }[] = [
    { source: "", code: "SOURCE_EMPTY" },
    { source: "   \n\t\n", code: "SOURCE_EMPTY" },
    { source: "bonjour le monde", code: "HEADER_UNKNOWN" },
    { source: "gantt\nsection a\na : 0, 3", code: "KIND_NOT_IN_SUBSET", dit: /gantt/i },
    { source: "journee\n", code: "HEADER_UNKNOWN" },
    { source: "flowchart XY\nA --> B", code: "DIRECTION_UNKNOWN" },
    { source: "flowchart TD\nA --> ", code: "EDGE_END_ORPHAN" },
    { source: "flowchart TD\n--> B", code: "EDGE_START_ORPHAN" },
    { source: "flowchart TD\nA[non fermé --> B", code: "SHAPE_UNCLOSED" },
    { source: "flowchart TD\nA{fermé mais pas pareil] --> B", code: "SHAPE_UNCLOSED" },
    { source: "flowchart TD\nA@libellé@ --> B", code: "SHAPE_NOT_IN_SUBSET" },
    { source: "flowchart TD\nA[] --> B", code: "LABEL_EMPTY" },
    { source: "flowchart TD\nA -- sans flèche", code: "ARROW_INCOMPLETE" },
    { source: "flowchart TD\nA --> B\nstyle A fill:#f9f9f9", code: "LINE_NOT_IN_SUBSET", dit: /style/i },
    { source: "flowchart TD\nclassDef x fill:red", code: "LINE_NOT_IN_SUBSET", dit: /classDef/i },
    { source: "flowchart TD\nA --> B\nclick A \"https://exemple.fr\"", code: "LINE_NOT_IN_SUBSET", dit: /click/i },
    { source: "flowchart TD\nA --> B\nlinkStyle 0 stroke:red", code: "LINE_NOT_IN_SUBSET", dit: /linkStyle/i },
    { source: "flowchart TD\nend", code: "BLOCK_UNOPENED" },
    { source: "flowchart TD\nsubgraph s\nA --> B", code: "BLOCK_UNCLOSED" },
    { source: "classDiagram\nCommande --|| Ligne", code: "RELATION_NOT_IN_SUBSET" },
    { source: "classDiagram\nclass Commande {", code: "BLOCK_UNCLOSED" },
    { source: "sequenceDiagram\nA->B: ok\nelse seul", code: "ELSE_WITHOUT_ALT" },
    { source: "sequenceDiagram\nClient=>>Facturier: flèche inventée", code: "MSG_NOT_IN_SUBSET" },
    { source: "sequenceDiagram\nautonumber", code: "LINE_NOT_IN_SUBSET", dit: /autonumber/i },
    { source: "sequenceDiagram\nactivate A", code: "LINE_NOT_IN_SUBSET", dit: /activate/i },
    { source: "sequenceDiagram\nnote right of A: texte", code: "LINE_NOT_IN_SUBSET", dit: /note/i },
    { source: "erDiagram\nCLIENT ??--o{ CONTRAT : x", code: "CARDINALITY_UNKNOWN" },
    { source: "erDiagram\nCLIENT {\nstring\n}", code: "ATTRIBUTE_INVALID" },
    { source: "C4Context\nPerson(client \"Client\")", code: "ELEMENT_ARGS" },
    { source: "C4Context\nPersonne(client, \"Client\")", code: "ELEMENT_NOT_IN_SUBSET", dit: /Personne/i },
    { source: "C4Context\nRel(client hub, \"x\")", code: "REL_ARGS" },
    { source: "C4Context\nSystem_Boundary(atelier) {", code: "ELEMENT_ARGS" },
    { source: "C4Context\nUpdateLayout()", code: "LINE_NOT_IN_SUBSET", dit: /UpdateLayout/i },
    { source: "sequenceDiagram\nparticipant X Y", code: "ID_INVALID" },
  ];

  it.each(cas)("« $source » est refusé sous $code", ({ source, code, dit }) => {
    const d = firstDiagnostic(source);
    expect(d.code).toBe(code);
    expect(d.attendu.length, `refus $code sans « attendu » écrit`).toBeGreaterThan(0);
    if (dit) expect(`${d.attendu} ${d.recu}`).toMatch(dit);
  });

  it("au moins douze codes de refus distincts sont atteignables", () => {
    const distincts = new Set(cas.map((c) => c.code));
    expect(distincts.size).toBeGreaterThanOrEqual(12);
  });

  it("un refus ne laisse jamais un modèle exploitable derrière lui", () => {
    for (const { source } of cas) {
      const r = parseDiagram(source);
      if (r.diagnostics.length > 0) expect(r.model, `« ${source} » refusé mais model non null`).toBeNull();
    }
  });

  it("le refus cite la liste des natures tenues quand la nature est hors sous-ensemble", () => {
    const d = firstDiagnostic("pie\n\"a\" : 1");
    expect(d.code).toBe("KIND_NOT_IN_SUBSET");
    expect(d.attendu).toMatch(/flowchart/);
  });
});

describe("invariants du modèle — ce que l'analyseur ligne à ligne ne voit pas", () => {
  it("refuse une arête vers un nœud jamais déclaré", () => {
    const m = { ...emptyModel("flowchart", "TD"), nodes: [{ id: "A", label: "A", shape: "square" as const, group: null, attributes: [] }], edges: [{ from: "A", to: "Z", label: null, style: "solid" as const, fromCard: null, toCard: null }] };
    expect(checkModelInvariants(m).map((v) => v.code)).toContain("EDGE_TO_UNKNOWN");
  });

  it("refuse deux nœuds de même identité", () => {
    const m = {
      ...emptyModel("flowchart", "TD"),
      nodes: [
        { id: "A", label: "un", shape: "square" as const, group: null, attributes: [] },
        { id: "A", label: "deux", shape: "square" as const, group: null, attributes: [] },
      ],
    };
    expect(checkModelInvariants(m).map((v) => v.code)).toContain("NODE_ID_DOUBLED");
  });

  it("refuse un message dont l'acteur n'est pas déclaré", () => {
    const m = { ...emptyModel("sequence"), actors: [{ id: "A", label: "A", kind: "actor" as const }], messages: [{ from: "A", to: "B", label: "x", style: "sync" as const, frame: 0 }] };
    expect(checkModelInvariants(m).map((v) => v.code)).toContain("MESSAGE_TO_UNKNOWN");
  });

  it("refuse un bloc débordant et une frontière orpheline", () => {
    const m = { ...emptyModel("sequence"), frames: [{ kind: "loop" as const, label: "x", from: 0, to: 9 }], groups: [{ id: "g", label: "G", kind: "Boundary", parent: "inconnu" }] };
    const codes = checkModelInvariants(m).map((v) => v.code);
    expect(codes).toContain("FRAME_OVERFLOW");
    expect(codes).toContain("GROUP_PARENT_UNKNOWN");
  });

  it("un modèle cohérent ne lève aucun invariant", () => {
    const r = parseDiagram(["flowchart TD", "A --> B", "subgraph s", "C --> D", "end"].join("\n"));
    expect(r.model).not.toBeNull();
    expect(checkModelInvariants(r.model!)).toEqual([]);
  });
});

describe("SC-001 — déterminisme de l'analyse", () => {
  it("la même source rend le même modèle, rejouée cent fois", () => {
    const source = ["flowchart TD", "A[début] --> B{test}", "B -- oui --> C", "B -- non --> A", "subgraph annexe", "D --> E", "end"].join("\n");
    const reference = JSON.stringify(parseDiagram(source).model);
    for (let i = 0; i < 100; i += 1) expect(JSON.stringify(parseDiagram(source).model)).toBe(reference);
  });

  it("les commentaires `%%` et le bloc `---` ne changent ni le modèle ni les numéros de ligne", () => {
    const avec = parseDiagram(["---", "title: essai", "---", "flowchart TD", "%% un commentaire", "A --> B"].join("\n"));
    expect(avec.diagnostics).toEqual([]);
    expect(avec.model!.title).toBe("essai");
    const sansT = parseDiagram(["flowchart TD", "A --> B", "A -- sans flèche"].join("\n"));
    expect(sansT.diagnostics[0]!.ligne).toBe(3);
  });
});
