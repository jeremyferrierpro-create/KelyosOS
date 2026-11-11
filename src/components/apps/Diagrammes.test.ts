/**
 * specs/030 (C-109 / P073) **T021 + T023** — la **preuve de rendu** de l'écran d'atelier, jugée
 * hors navigateur (`react-dom/server`, pas jsdom : le dépôt n'a ni l'un ni l'autre des outils DOM,
 * mesuré sur `package.json` — patron `ServicesSection.test.ts` de `043`).
 *
 * Cinq choses à voir, dans l'ordre où l'écran peut mentir :
 *  1. le sélecteur de nature est **lu depuis `DIAGRAM_KINDS`** : six options, dont une **grisée avec
 *     son motif**. Si l'écran re-déclarait sa propre liste, le moteur et l'écran pourraient diverger
 *     sans que personne s'en aperçoive — la garde de lecture du source l'interdit ;
 *  2. une source fautive affiche une **liste d'erreurs** ligne/colonne/attendu/recu et **aucun** rendu
 *     partiel : `renderDiagram` ne renvoie pas de SVG quand il refuse, l'écran ne peut donc pas en
 *     inventer un ;
 *  3. le volet rendu porte les **dimensions du canevas** et l'alternative textuelle en `alt` — le PNG
 *     (T022) se calcule sur les **mêmes** dimensions ;
 *  4. l'onglet schéma rend MCD, MLD, DDL et drizzle **en lecture**, avec son diff, et **aucun bouton
 *     d'application** : `plan.md` § 5.4 — « le diff n'est pas une application » ;
 *  5. les limites sont **dites à l'écran** (reverse = photographie datée d'un schéma partagé) et chaque
 *     contrôle a un **nom accessible** — T023, clavier et focus.
 *
 * Ce que cette suite **ne prouve pas**, écrit pour qu'on ne le lui demande pas : le geste du clic, la
 * sortie réelle de `toBlob` et la navigation clavier appartiennent à l'E2E (T026) et à la recette
 * humaine. Ici, la structure rendue — celle que le reste de la chaîne ne peut pas contredire en silence.
 *
 * Les cas de source sont **mesurés** avant l'écriture (`log/v9-atelier-ecran-sonde.log`, rendu par
 * `renderDiagram`) : `flowchart TD` + `A[` refuse en `SHAPE_UNCLOSED` ligne 2 colonne 2, une source
 * portant `<script>` refuse en `HOSTILE_SOURCE`, et les trois sources tenues rendent 320×232 / 352×200.
 *
 * ROUGE **JOUÉE** : `log/v9-atelier-ecran-rouge.log` — `Diagrammes.tsx` n'existait pas (l'application
 * non plus) ; la rouge est l'absence de module, comme pour T018. Verte : `log/v9-atelier-ecran-vert.log`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";

import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import Diagrammes, { FigureRendue, ListeErreurs, PanneauSchema } from "./Diagrammes";
import { DIAGRAM_KINDS, kindById } from "@/lib/atelier/diagrams/kinds";
import { DIAGRAM_TEMPLATES } from "@/lib/atelier/diagrams/templates";
import { renderDiagram } from "@/lib/atelier/diagrams/render";
import { cibleRaster } from "@/lib/atelier/diagrams/png";
import {
  attribut,
  entiteDe,
  modeleEstValide,
  relation,
  type ModeleSchema,
} from "@/lib/atelier/schema/model";

const HTML = renderToString(createElement(Diagrammes));

/** Un modèle **relu** de la structure, dans la forme que `reverse.ts` produit : deux entités, une FK. */
const MODELE: ModeleSchema = {
  nom: "schéma lu",
  entites: [
    entiteDe("client", [
      attribut("id", "uuid", { identifiant: true }),
      attribut("raison_sociale", "text", { commentaire: "nom affiché au devis" }),
    ]),
    entiteDe("devis", [
      attribut("id", "uuid", { identifiant: true }),
      attribut("client_id", "uuid", { cle: { entite: "client", attribut: "id" } }),
      attribut("remise", "numeric", { obligatoire: false }),
    ]),
  ],
  relations: [relation("client", "devis", "1-N", "signe")],
};

const HORODATAGE = "2026-11-04T10:00:00.000Z";

/**
 * Ce que l'œil lit : les marqueurs de frontière de texte que React insère sont ôtés **et** les
 * entités sont décodées. Sans ce second pas, toute apostrophe française rendue `&#x27;` ferait rougir
 * une assertion sur une phrase pourtant affichée correctement — et une garde qui rougit sur la prose
 * est une garde qu'on finit par affaiblir.
 */
function texteNu(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** Tous les contrôles nommables du rendu, avec leurs attributs bruts et leur texte interne. */
function controles(html: string): Array<{ tag: string; attrs: string; texte: string }> {
  return [...html.matchAll(/<(button|select|textarea|input)\b([^>]*)>/g)].map((m) => {
    const tag = m[1]!;
    const attrs = m[2]!;
    const depuis = m.index!;
    const fin = html.indexOf(tag === "button" ? "</button>" : `</${tag}>`, depuis);
    const brut = fin === -1 ? "" : texteNu(html.slice(html.indexOf(">", depuis) + 1, fin));
    return { tag, attrs, texte: brut.replace(/<[^>]*>/g, "").trim() };
  });
}

/** Un contrôle est nommable par `aria-label`, `aria-labelledby`, un `<label for>`, ou son texte (bouton). */
function aNomAccessible(c: { tag: string; attrs: string; texte: string }, html: string): boolean {
  if (c.attrs.includes("aria-label") || c.attrs.includes("aria-labelledby")) return true;
  const id = /id="([^"]+)"/.exec(c.attrs)?.[1];
  if (id && html.includes(`for="${id}"`)) return true;
  return c.tag === "button" && c.texte.length > 0;
}

describe("030 T021 — le sélecteur de nature est LU depuis DIAGRAM_KINDS", () => {
  it("une option par nature, au libellé du moteur", () => {
    const options = [...HTML.matchAll(/<option\b[^>]*>([\s\S]*?)<\/option>/g)].map((m) => texteNu(m[1]!).trim());
    for (const kind of DIAGRAM_KINDS) expect(options, kind.label).toContain(kind.label);
    expect(DIAGRAM_KINDS).toHaveLength(6);
    expect(HTML).toContain('data-testid="atelier-kind"');
  });

  it("la nature non tenue est grisée **et** son motif est rendu", () => {
    const nonTenues = DIAGRAM_KINDS.filter((k) => !k.held);
    expect(nonTenues.map((k) => k.id)).toEqual(["usecase"]);
    const option = new RegExp(`<option[^>]*value="${nonTenues[0]!.id}"[^>]*>`).exec(HTML);
    expect(option, "l'option de la nature non tenue doit exister").not.toBeNull();
    expect(option![0]).toContain("disabled");
    expect(HTML).toContain('data-testid="atelier-refus-kinds"');
    expect(texteNu(HTML)).toContain(nonTenues[0]!.motif!.slice(0, 40));
  });

  it("l'écran n'importe pas une liste qu'il aurait re-déclarée (garde de lecture du source)", () => {
    const src = readFileSync(join(process.cwd(), "src/components/apps/Diagrammes.tsx"), "utf8");
    expect(src).toMatch(/import\s*\{[^}]*DIAGRAM_KINDS[^}]*\}\s*from\s*"@\/lib\/atelier\/diagrams\/kinds"/);
    // Un libellé recopié serait un second vocabulaire : la liste du moteur est lue, pas citée.
    expect(src).not.toContain("Cas d'usage");
    expect(src).not.toContain('label: "');
    expect(src).toMatch(/import\s*\{[^}]*DIAGRAM_TEMPLATES[^}]*\}\s*from\s*"@\/lib\/atelier\/diagrams\/templates"/);
  });

  it("les gabarits du moteur sont atteignables pour la nature choisie", () => {
    const gabaritsFlux = DIAGRAM_TEMPLATES.filter((t) => t.kind === "flowchart");
    expect(gabaritsFlux.length).toBeGreaterThan(0);
    for (const g of gabaritsFlux) expect(texteNu(HTML), g.label).toContain(g.label);
    expect(HTML).toContain('data-testid="atelier-template"');
  });
});

describe("030 T021 — volet rendu, liste d'erreurs, et aucun rendu partiel", () => {
  it("une source fautive rend ses diagnostics : ligne, colonne, attendu, reçu", () => {
    const ko = renderDiagram("flowchart TD\nA[");
    expect(ko.ok, "le moteur doit refuser cette source : la suite n'aurait plus d'objet").toBe(false);
    if (ko.ok) return;
    const html = renderToString(createElement(ListeErreurs, { diagnostics: ko.diagnostics }));
    expect(html).toContain('data-testid="atelier-errors"');
    const premier = ko.diagnostics[0]!;
    expect(texteNu(html)).toContain(premier.code);
    expect(texteNu(html)).toContain(`ligne ${premier.ligne}`);
    expect(texteNu(html)).toContain(`colonne ${premier.colonne}`);
    expect(texteNu(html)).toContain(premier.attendu);
    expect(texteNu(html)).toContain(premier.recu);
  });

  it("le volet rendu porte les dimensions du canevas et l'alternative textuelle", () => {
    const ok = renderDiagram("erDiagram\nCLIENT ||--o{ DEVIS : signe\n");
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    const html = renderToString(
      createElement(FigureRendue, {
        svg: ok.svg,
        largeur: ok.canvas.width,
        hauteur: ok.canvas.height,
        description: ok.description,
      }),
    );
    expect(html).toContain(`width="${ok.canvas.width}"`);
    expect(html).toContain(`height="${ok.canvas.height}"`);
    const alt = /alt="([^"]*)"/.exec(html);
    expect(alt, "l'image doit un texte de repli").not.toBeNull();
    expect(alt![1]!.replace(/&quot;/g, '"')).toBe(ok.description);
    expect(html).toContain('tabindex="0"');
    const decrit = /aria-describedby="([^"]+)"/.exec(html)![1]!;
    expect(html).toContain(`id="${decrit}"`);
  });

  it("le PNG exporté part de **la même source** et des dimensions du canevas soufflées", () => {
    const ok = renderDiagram("flowchart TD\nA[Début] --> Z([Fin])");
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    const cible = cibleRaster({ svg: ok.svg, largeur: ok.canvas.width, hauteur: ok.canvas.height, echelle: 2 });
    expect(cible.ok).toBe(true);
    if (!cible.ok) return;
    expect(cible.largeur).toBe(ok.canvas.width * 2);
    expect(cible.hauteur).toBe(ok.canvas.height * 2);
    expect(cible.dataUrl.startsWith("data:image/svg+xml")).toBe(true);
  });

  it("une source hostile est refusée par le nom de son motif, sans figure à côté", () => {
    const ko = renderDiagram('flowchart TD\nA["<script>alert(1)</script>"] --> B');
    expect(ko.ok).toBe(false);
    if (ko.ok) return;
    const html = renderToString(createElement(ListeErreurs, { diagnostics: ko.diagnostics, motif: ko.motif }));
    expect(texteNu(html)).toContain("HOSTILE_SOURCE");
    expect(texteNu(html)).toContain(ko.motif!);
    expect(html).not.toContain("<script");
  });
});

describe("030 T021 — onglet schéma : deux vues, le texte généré, le diff, aucun bouton d'application", () => {
  it("aucun modèle relu se rend comme « rien de relu », pas comme « aucune entité »", () => {
    const vide = renderToString(
      createElement(PanneauSchema, { modele: null, horodatage: null, erreur: null, texteExistant: "" }),
    );
    expect(vide).toContain('data-testid="atelier-schema-rien"');
    expect(texteNu(vide)).toContain("Aucun modèle relu");
    expect(vide).not.toContain("<button");
  });

  it("un modèle relu rend le canevas d'entités, MCD et MLD, le DDL et le drizzle, datés", () => {
    expect(modeleEstValide(MODELE)).toBe(true);
    const html = renderToString(
      createElement(PanneauSchema, { modele: MODELE, horodatage: HORODATAGE, erreur: null, texteExistant: "" }),
    );
    for (const cible of ["atelier-entites", "atelier-mcd", "atelier-mld", "atelier-ddl", "atelier-drizzle"]) {
      expect(html, cible).toContain(`data-testid="${cible}"`);
    }
    const lu = texteNu(html);
    expect(lu).toContain("raison_sociale");
    expect(lu).toContain("CREATE TABLE");
    expect(lu).toContain("pgTable");
    expect(lu).toContain(HORODATAGE);
  });

  it("le diff se rend en lecture, sans base comme avec, et n'applique rien", () => {
    const sansBase = renderToString(
      createElement(PanneauSchema, { modele: MODELE, horodatage: HORODATAGE, erreur: null, texteExistant: "" }),
    );
    expect(sansBase).toContain('data-testid="atelier-diff"');
    expect(texteNu(sansBase)).toContain("Aucune base de comparaison");

    const avecBase = renderToString(
      createElement(PanneauSchema, { modele: MODELE, horodatage: HORODATAGE, erreur: null, texteExistant: "-- rien" }),
    );
    expect(avecBase).toContain('data-testid="atelier-diff-ligne"');
    expect(texteNu(avecBase)).toContain("+");

    // Les mots qui feraient croire à une application sont absents du panneau comme de l'écran entier.
    for (const interdit of ["Appliquer", "Exécuter", "Migrer", "Pousser"]) {
      expect(texteNu(avecBase), interdit).not.toContain(interdit);
      expect(texteNu(sansBase), interdit).not.toContain(interdit);
      expect(texteNu(HTML), interdit).not.toContain(interdit);
    }
    expect(avecBase).not.toContain("<button");
  });

  it("une panne de relecture se rend comme une panne, et les limites sont dites à l'écran", () => {
    const ko = renderToString(
      createElement(PanneauSchema, { modele: null, horodatage: null, erreur: "La relecture du schéma a échoué.", texteExistant: "" }),
    );
    expect(ko).toContain('data-testid="atelier-schema-erreur"');
    expect(texteNu(ko)).toContain("La relecture du schéma a échoué.");
    expect(texteNu(ko)).not.toContain("Aucun modèle relu");
    expect(texteNu(HTML)).toContain("photographie datée");
    expect(texteNu(HTML)).toContain("schéma partagé");
  });

  /**
   * ROUGE JOUÉE EN G7 : l'écran rendait le **compte** des violations du DDL et rien d'autre. Sur le
   * catalogue réel de l'atelier (`log/v9-atelier-live-sonde-ddl2.log` : 57 tables, 224 violations), un
   * « Génération bloquée : 224 violation(s) » est une porte fermée sans motif — et le test E2E, lui,
   * attendait un `CREATE TABLE` que la base ne pouvait pas produire. La garde exige le **code**, groupé
   * par entité et compté, et la voie de sortie (relire un sous-ensemble) dite à côté.
   */
  it("un DDL bloqué est refusé par son code, pas par son compte", () => {
    const modeleCoince: ModeleSchema = {
      nom: "schéma fautif",
      entites: [
        entiteDe("commande", [
          attribut("id", "uuid", { identifiant: true }),
          attribut("references", "text"),
        ]),
      ],
      relations: [],
    };
    const html = renderToString(
      createElement(PanneauSchema, { modele: modeleCoince, horodatage: HORODATAGE, erreur: null, texteExistant: "" }),
    );
    expect(texteNu(html)).toContain("Génération bloquée");
    expect(html).toContain('data-testid="atelier-ddl-violations"');
    expect(texteNu(html)).toContain("ATTRIBUTE_NAME_RESERVED");
    expect(texteNu(html)).toContain("sous-ensemble");
  });

  it("la relecture ciblée est demandable à l'écran : les tables se nomment", () => {
    expect(HTML).toContain('data-testid="atelier-schema-tables"');
    const champ = controles(HTML).find((c) => c.attrs.includes('id="atelier-schema-tables"'));
    expect(champ, "le champ de filtre existe").toBeDefined();
    expect(HTML).toContain('for="atelier-schema-tables"');
  });
});

describe("030 T023 — clavier, focus et nom de chaque contrôle", () => {
  it("les cinq actions sont là, en `type=\"button\"`, et il n'y a aucun formulaire", () => {
    const attendues = [
      "atelier-action-save",
      "atelier-action-reload",
      "atelier-action-reverse",
      "atelier-action-svg",
      "atelier-action-png",
    ];
    for (const cible of attendues) expect(HTML, cible).toContain(`data-testid="${cible}"`);
    expect((HTML.match(/<form/g) ?? []).length).toBe(0);
    const boutons = controles(HTML).filter((c) => c.tag === "button");
    expect(boutons.length).toBeGreaterThanOrEqual(7);
    for (const b of boutons) expect(b.attrs).toContain('type="button"');
  });

  it("chaque contrôle rendu a un nom accessible", () => {
    const liste = controles(HTML);
    expect(liste.length).toBeGreaterThanOrEqual(8);
    const muets = liste.filter((c) => !aNomAccessible(c, HTML));
    expect(muets, JSON.stringify(muets)).toEqual([]);
  });

  it("les deux onglets sont des onglets : un seul sélectionné, chacun la cible d'un panneau", () => {
    const tabs = [...HTML.matchAll(/<button[^>]*role="tab"[^>]*>/g)].map((m) => m[0]);
    expect(tabs).toHaveLength(2);
    expect(tabs.filter((t) => t.includes('aria-selected="true"'))).toHaveLength(1);
    expect(HTML).toContain('role="tablist"');
    for (const tab of tabs) {
      const cible = /aria-controls="([^"]+)"/.exec(tab)?.[1];
      expect(cible, tab).toBeTruthy();
      expect(HTML).toContain(`id="${cible}"`);
      expect(HTML).toContain('role="tabpanel"');
    }
  });

  it("le volet rendu est atteignable au clavier et son texte alternatif est relié", () => {
    const ok = renderDiagram("flowchart TD\nA[Ouverture] --> B([Atelier])");
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    const html = renderToString(
      createElement(FigureRendue, {
        svg: ok.svg,
        largeur: ok.canvas.width,
        hauteur: ok.canvas.height,
        description: ok.description,
      }),
    );
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('data-testid="atelier-render"');
    // Aucune porte d'exécution dans le rendu de l'écran : pas de `javascript:`, pas d'attribut `on*`.
    expect(html).not.toMatch(/javascript:/i);
    expect(html).not.toMatch(/\son[a-z]+="/i);
  });

  it("la nature refusée reste nommée : l'option est désactivée, pas effacée", () => {
    const option = /<option[^>]*value="usecase"[^>]*>([\s\S]*?)<\/option>/.exec(HTML);
    expect(option).not.toBeNull();
    expect(option![0]).toContain("disabled");
    expect(texteNu(option![1]!)).toBe(kindById("usecase").label);
  });

  /**
   * ROUGE JOUÉE EN G7 (`log/v9-g7-e2e-atelier-schema.log`) : le bouton était rangé dans la barre
   * d'actions du volet diagrammes, donc rendu dans un panneau `hidden` depuis l'onglet schéma — et
   * l'état vide de cet onglet promettait justement « ERD depuis la base ». Un jeu qui attendait le clic
   * expirait sur un élément non visible. La garde fige la leçon : une action **partagée** par les deux
   * volets ne vit dans aucun des deux panneaux.
   */
  it("l'action partagée de relecture, et sa limite, ne sont enfermées dans aucun panneau d'onglet", () => {
    const panneauDiagrammes = HTML.indexOf('id="atelier-panel-diagrammes"');
    const panneauSchema = HTML.indexOf('id="atelier-panel-schema"');
    for (const marqueur of ['data-testid="atelier-action-reverse"', 'data-testid="atelier-limite-reverse"']) {
      const place = HTML.indexOf(marqueur);
      expect(place, marqueur).toBeGreaterThanOrEqual(0);
      expect(panneauDiagrammes, `${marqueur} avant le panneau diagrammes`).toBeGreaterThan(place);
      expect(panneauSchema, `${marqueur} avant le panneau schéma`).toBeGreaterThan(place);
    }
    // Le libellé promis par l'état vide du volet schéma est bien celui du bouton visible.
    const rien = renderToString(
      createElement(PanneauSchema, { modele: null, horodatage: null, erreur: null, texteExistant: "" }),
    );
    expect(rien).toContain("ERD depuis");
    expect(texteNu(HTML)).toContain("ERD depuis la base");
  });
});
