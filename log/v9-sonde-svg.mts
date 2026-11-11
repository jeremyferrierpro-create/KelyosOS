// Sonde LECTURE SEULE de specs/030 : rend le gabarit de l'écran et écrit le SVG dans log/, pour juger
// sa lisibilité par un navigateur (mesurée en G7 : `naturalWidth = 0`, l'image ne se charge pas).
import { writeFileSync } from "node:fs";
import { DIAGRAM_TEMPLATES } from "../src/lib/atelier/diagrams/templates";
import { renderDiagram } from "../src/lib/atelier/diagrams/render";

const gabarit = DIAGRAM_TEMPLATES.find((t) => t.id === "flux-devis")!;
const rendu = renderDiagram(gabarit.source);
if (!rendu.ok) {
  console.log("REFUS DU MOTEUR :", JSON.stringify(rendu.diagnostics));
  process.exit(1);
}
writeFileSync("log/v9-atelier-gabarit.svg", rendu.svg);
console.log(`SVG écrit : ${rendu.svg.length} caractères, canevas ${rendu.canvas.width}×${rendu.canvas.height}`);
console.log("début :", rendu.svg.slice(0, 300));
const esperluettes = [...rendu.svg.matchAll(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/g)];
console.log(`esperluettes NON échappées : ${esperluettes.length}`);
for (const m of esperluettes.slice(0, 5)) console.log(`  à ${m.index} : …${rendu.svg.slice(Math.max(0, m.index! - 40), m.index! + 40)}…`);
