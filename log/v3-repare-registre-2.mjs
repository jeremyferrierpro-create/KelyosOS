/**
 * T024 — précision d'une ligne du REGISTRE : la preuve « aucun écran modifié » doit être lisible
 * sans ambiguïté, parce que `git status` montre bien des fichiers sous `src/app/api/` — ceux de
 * `specs/046` (unité précédente de la vague), pas de `specs/047`. Formulation alignée sur T019.
 * Une seule sous-chaîne, vue **exactement une fois**, sinon le script n'écrit pas.
 */
import { readFileSync, writeFileSync } from "node:fs";

const f = "specs/REGISTRE.md";
const t = readFileSync(f, "utf8");
const depuis =
  "mesuré, pas déclaré : `git status --porcelain` ne montre **aucun** fichier sous `src/app/` ni `src/components/` imputable à cette unité.";
const vers =
  "mesuré, pas déclaré : `git status --porcelain` ne montre **aucun** fichier de `src/components/`, de `src/app/` hors `src/app/api/` (les `api/` modifiés sont ceux de `specs/046`, l'unité précédente de la vague) ni de `e2e/` imputable à cette unité.";

const n = t.split(depuis).length - 1;
if (n !== 1) {
  console.error(`ÉCRITURE ANNULÉE : ancre vue ${n} fois (attendu 1)`);
  process.exit(1);
}
writeFileSync(f, t.replace(depuis, vers), "utf8");
console.log("rectifié : ligne « Effet d'interface (invariant 11) » de § P071");
