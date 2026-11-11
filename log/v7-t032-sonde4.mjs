// Sonde T032 (4) — dernier contrôle avant écriture : le verbe d'envoi exact, décompté hors
// commentaires, et le nombre de `<button>` / `type="submit"` par écran.
import { readFileSync } from "node:fs";

const horsCommentaires = (s) =>
  s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[\t ]*\/\/.*$/gm, " ");

const VERBES = [
  "Envoyer",
  "Envoi",
  "Renvoyer",
  "Exécuter",
  "Exécution",
  "Approuver",
  "Encaisser",
  "Payer",
  "Rappeler",
  "Relancer",
  "mailto:",
  "tel:",
  "window.open",
  "sendBeacon",
];

for (const f of [
  "src/components/apps/CrmRelances.tsx",
  "src/components/apps/ErpEcheancier.tsx",
  "src/components/os/ServerNotifications.tsx",
]) {
  const t = horsCommentaires(readFileSync(f, "utf8"));
  const pres = VERBES.map((v) => [v, (t.split(v).length - 1)]).filter(([, c]) => c > 0);
  console.log(
    `${f} -> verbes ${JSON.stringify(pres)} | <button ${(t.match(/<button/g) || []).length} | submit ${(t.match(/type="submit"/g) || []).length} | form ${(t.match(/<form/g) || []).length} | select ${(t.match(/<select/g) || []).length}`,
  );
}
