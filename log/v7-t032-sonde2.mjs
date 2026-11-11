// Sonde T032 (suite) — que rend le texte d'un `<button>` dans le **source** des trois écrans 044,
// une fois les commentaires ôtées ? La garde doit porter la liste fermée réelle, pas une liste rêvée.
import { readFileSync } from "node:fs";

const horsCommentaires = (s) =>
  s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[\t ]*\/\/.*$/gm, " ");

for (const f of [
  "src/components/apps/CrmRelances.tsx",
  "src/components/apps/ErpEcheancier.tsx",
  "src/components/os/ServerNotifications.tsx",
]) {
  const t = horsCommentaires(readFileSync(f, "utf8"));
  console.log(`=== ${f}`);
  for (const m of t.matchAll(/<button[\s\S]{0,400}?>([\s\S]{0,160}?)<\/button>/g)) {
    console.log(`  libellé brut : ${JSON.stringify(m[1].replace(/\s+/g, " ").trim())}`);
  }
  for (const m of t.matchAll(/<button[^>]*\blabel=(["'])([^"']*)\1/g)) {
    console.log(`  prop label : ${JSON.stringify(m[2])}`);
  }
}
