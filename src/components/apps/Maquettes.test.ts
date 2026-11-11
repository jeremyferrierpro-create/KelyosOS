/**
 * `specs/032` **T020 / T021 / T022** — l'écran `Maquettes` : canevas, aperçu projection, panneaux.
 *
 * Faute d'outil de test DOM dans le dépôt (mesuré : `src/components/apps/Diagrammes.test.ts` juge la
 * **surface** du composant, pas son rendu), ce fichier juge ce qui peut l'être **sans navigateur** et qui
 * compte vraiment :
 *  - les listes sont **lues** du moteur, jamais redéclarées dans le composant ;
 *  - le réordonnancement est **clavier ET pointeur**, avec `aria-label` par bloc et une annonce **live** ;
 *  - l'aperçu porte un `role` et une alternative textuelle, et n'ouvre **aucune** porte d'injection
 *    (`dangerouslySetInnerHTML`) ;
 *  - le panneau jetons **dit** les 4 + 2 limites, et le panneau export montre le code et le diff **avant** la
 *    décision, sans bouton qui laisserait croire à une écriture que la voie ne fait pas.
 *
 * Ce qu'il ne juge pas, et qui reste au E2E (`e2e/atelier-maquettes.spec.ts`) : le rendu réel, le focus visible,
 * le glisser-déposer effectif.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SOURCE = readFileSync(join(process.cwd(), "src", "components", "apps", "Maquettes.tsx"), "utf8");

/** Le composant sans ses commentaires : une phrase qui parle d'un danger n'est pas le danger. */
const CODE = SOURCE.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[\t ]*\/\/.*$/gm, " ");

describe("032 T020 — le canevas lit le moteur, ne le re-déclare pas", () => {
  it("la palette vient de `BLOCK_KINDS`/`BLOCK_KIND_SPECS`", () => {
    expect(CODE).toMatch(/from "@\/lib\/atelier\/maquettes\/blocks"/);
    expect(CODE).toContain("BLOCK_KINDS.map");
    expect(CODE).toContain("BLOCK_KIND_SPECS");
    // Aucune liste de natures recopiée dans le composant.
    expect(CODE).not.toMatch(/\[\s*"header"\s*,\s*"nav"/);
  });

  it("les largeurs viennent de `WIDTHS`, jamais d'un barème écrit ici", () => {
    expect(CODE).toMatch(/from "@\/lib\/atelier\/maquettes\/widths"/);
    expect(CODE).toContain("WIDTHS.map");
    expect(CODE).not.toMatch(/390\s*,\s*768/);
  });

  it("le réordonnancement existe au CLAVIER et au POINTEUR", () => {
    // Clavier : deux boutons nommés, un par sens.
    expect(CODE).toContain("aria-label={`Monter ${instanceId}`}");
    expect(CODE).toContain("aria-label={`Descendre ${instanceId}`}");
    expect(CODE).toContain("aria-label={`Retirer ${instanceId}`}");
    // Pointeur : événements natifs, aucune bibliothèque (mesuré : aucune dépendance de glisser-déposer).
    expect(CODE).toContain("draggable");
    expect(CODE).toContain("onDragStart");
    expect(CODE).toContain("onDrop");
    expect(CODE).not.toMatch(/react-dnd|@dnd-kit|sortablejs/);
  });

  it("chaque bloc porte un `aria-label`, et l'ordre est ANNONCÉ en zone live", () => {
    expect(CODE).toMatch(/aria-label=\{`Bloc \$\{index \+ 1\}/);
    expect(CODE).toContain('aria-live="polite"');
    expect(CODE).toContain('data-testid="maquettes-annonce"');
  });

  it("les refus du moteur sont AFFICHÉS tels quels, avec leur code", () => {
    expect(CODE).toContain("validateProject");
    expect(CODE).toContain('data-testid="maquettes-refus"');
    expect(CODE).toContain("v.code");
    expect(CODE).toContain("v.subject");
  });
});

describe("032 T021 — l'aperçu est une PROJECTION, pas une porte d'injection", () => {
  it("porte un role et une alternative textuelle qui nomme la largeur", () => {
    expect(CODE).toMatch(/role="region"/);
    expect(CODE).toMatch(/aria-label=\{`Aperçu projeté en/);
  });

  it("n'utilise JAMAIS `dangerouslySetInnerHTML`", () => {
    expect(CODE).not.toContain("dangerouslySetInnerHTML");
    expect(CODE).not.toContain("innerHTML");
  });

  it("le sélecteur de largeur expose trois boutons avec `aria-pressed`", () => {
    expect(CODE).toContain("aria-pressed={width === w.id}");
    expect(CODE).toContain("data-testid={`maquette-largeur-${w.id}`}");
  });

  it("une surcharge ne change que sa largeur : l'ordre affiché vient de `effectiveOrder(project, width)`", () => {
    expect(CODE).toContain("effectiveOrder(project, width)");
    expect(CODE).toContain("effectiveColumns(project, def, width)");
  });
});

describe("032 T022 — les panneaux jetons et bibliothèque disent leurs limites", () => {
  it("les jetons sont LUS (lecteur injecté), aucune valeur codée en dur", () => {
    expect(CODE).toContain("getComputedStyle");
    expect(CODE).toContain("readTokens");
    expect(CODE).not.toMatch(/#[0-9a-fA-F]{6}\b/);
  });

  it("les limites des jetons sont affichées telles quelles (4 non exposées, 2 redéclarées)", () => {
    expect(CODE).toContain("tokens.limits.map");
    expect(CODE).toContain('data-testid="maquette-jetons-limites"');
  });

  it("une proposition divergente est NOMMÉE, jamais fondue", () => {
    expect(CODE).toContain("judgeProposal");
    expect(CODE).toContain('data-testid="maquette-divergence"');
    expect(CODE).toContain("divergente");
  });

  it("la bibliothèque montre les définitions ET le nombre d'instances qui les suivent", () => {
    expect(CODE).toContain('data-testid="maquette-bibliotheque"');
    expect(CODE).toContain("instance(s)");
    expect(CODE).toContain("editDefinition");
  });
});

describe("032 T024 — l'export est gouverné, et ne promet rien qu'il ne fasse", () => {
  it("le code et le diff sont montrés AVANT la décision", () => {
    expect(CODE).toContain('data-testid="maquette-code"');
    expect(CODE).toContain('data-testid="maquette-diff"');
    expect(CODE).toContain("diffLines");
  });

  it("le téléchargement n'écrit rien sur le disque de l'atelier (Blob local)", () => {
    expect(CODE).toContain("URL.createObjectURL");
    expect(CODE).toContain("Télécharger (n&apos;écrit rien)");
  });

  it("l'écriture passe par `runGovernedTool` → `file.write` `createOnly`", () => {
    expect(CODE).toContain("runGovernedTool");
    expect(CODE).toContain('tool: "file.write"');
    expect(CODE).toContain("createOnly: true");
  });

  it("les bornes sont vérifiées AVANT dispatch, et le confinement est dit avant l'appel", () => {
    expect(CODE).toContain("checkExportBounds");
    expect(CODE).toContain("confinementWarning");
    expect(CODE).toContain('data-testid="maquette-bornes"');
  });

  it("aucun bouton ne laisse croire à une écriture que la voie ne fait pas", () => {
    expect(CODE).not.toContain("Appliquer au dépôt");
    expect(CODE).not.toContain("globals.css");
    expect(CODE).not.toContain("Mettre à jour");
  });

  it("l'approbation est HUMAINE : la reprise n'est jamais un automatisme", () => {
    expect(CODE).toContain("result.pending");
    expect(CODE).toContain("jamais un automatisme");
    expect(CODE).not.toMatch(/setTimeout\([^)]*ecrire/);
  });
});
