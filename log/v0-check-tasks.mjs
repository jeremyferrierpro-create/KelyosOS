// Inventaire 02/11/2026 : pour chaque case ouverte, les artefacts nommés en backtick existent-ils sur le disque ?
import fs from "node:fs";
import path from "node:path";

const units = process.argv.slice(2);
const PATHY = /^(src|drizzle|e2e|scripts|docs|assets|app|components|lib)\b|\.(ts|tsx|sql|mjs|md|json|spec\.ts|png)$/;

for (const dir of units) {
  const file = path.join(dir, "tasks.md");
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  let open = 0, ok = 0, bad = 0, bare = 0;
  const missingReport = [];
  let cur = null;
  const flush = () => {
    if (!cur) return;
    const named = [...new Set(cur.artifacts)];
    if (named.length === 0) { bare++; open++; return; }
    const miss = named.filter((a) => !fs.existsSync(a));
    open++;
    if (miss.length === 0) ok++;
    else { bad++; missingReport.push(`   ${cur.id} → manque: ${miss.join(", ")}`); }
  };
  for (const ln of lines) {
    const m = /^- \[( |x)\] \**T?(\d+)/.exec(ln) || /^- \[( |x)\] (T\d+)/.exec(ln);
    if (/^- \[ \]/.test(ln) || /^- \[x\]/.test(ln)) {
      flush();
      cur = /^- \[ \]/.test(ln)
        ? { id: (/\*\*(T\d+)\*\*/.exec(ln) || /(^- \[ \] )(T\d+)/.exec(ln) || [, ln.slice(6, 12)])[1], artifacts: [] }
        : null;
    }
    if (cur) {
      for (const t of ln.match(/`([^`]+)`/g) || []) {
        const v = t.slice(1, -1).trim();
        if (!PATHY.test(v)) continue;
        if (/\s/.test(v) || v.includes("*") || v.includes("…")) continue;
        const cleaned = v.replace(/^\.\//, "").replace(/[(),.;]$/, "");
        if (!cleaned.includes("/") && !cleaned.endsWith(".ts") && !cleaned.endsWith(".tsx") && !cleaned.endsWith(".sql") && !cleaned.endsWith(".mjs")) continue;
        cur.artifacts.push(cleaned);
      }
    }
  }
  flush();
  console.log(`${path.basename(dir)} : ouvertes=${open} artefacts_tous_présents=${ok} artefacts_manquants=${bad} sans_artefact_nommé=${bare}`);
  missingReport.slice(0, 12).forEach((r) => console.log(r));
}
