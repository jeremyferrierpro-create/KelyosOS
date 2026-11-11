// C-120 — produit le tableau par moteur du rapport d'audit (lecture seule).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

// Le catalogue est en TypeScript : on le relit par regex plutôt que de charger un bundler.
const src = readFileSync(path.join(ROOT, "src/lib/catalogue/engines.ts"), "utf8").replace(/\r\n/g, "\n");
const blocks = src.split(/\n {2}\{\n/).slice(1);
const tracked = (obj) =>
  execFileSync("git", ["ls-files", `specs/${obj}-*`], { cwd: ROOT, encoding: "utf8" })
    .trim().split(/\r?\n/).filter(Boolean).length;

const STALE_RE = /non\s+commit(?:ée|e|és|es|é)?|arbre de travail|\buncommitted\b/i;
const PUSH_RE = /non\s+pouss(?:ée|e|é|és|es)?|jamais pouss/i;

const rows = [];
for (const b of blocks) {
  const id = b.match(/^\s*id: "([^"]+)"/m)?.[1] ?? "?";
  const legacy = b.match(/legacyNumber: (\d+|null)/)?.[1] ?? "?";
  const family = b.match(/family: "([^"]+)"/)?.[1] ?? "?";
  const mat = b.match(/implementationStatus: "([^"]+)"/)?.[1] ?? "?";
  const val = b.match(/validationStatus: "([^"]+)"/)?.[1] ?? "?";
  const lim = (b.match(/limitations: \[([\s\S]*?)\],?\n\s*\}/) || [])[1] ?? "";
  const stale = STALE_RE.test(lim);
  const push = PUSH_RE.test(lim);
  const objs = [...new Set([...lim.matchAll(/(?:Feature|specs?\/)\s*(\d{3})/g)].map((m) => m[1]))];
  rows.push({ id, legacy, family, mat, val, stale, push, objs: objs.map((o) => `${o}:${tracked(o)}`).join(" ") });
}

console.log("| moteur | # | famille | maturité | validation | allégation de committment | objets cités (fichiers suivis par git) |");
console.log("|---|---|---|---|---|---|---|");
for (const r of rows) {
  console.log(
    `| \`${r.id}\` | ${r.legacy} | ${r.family} | ${r.mat} | ${r.val} | ${r.stale ? "**committment nié**" : r.push ? "non poussé (vrai par VII)" : "—"} | ${r.objs || "—"} |`,
  );
}
console.log(`\nentrées : ${rows.length} · limitations encore fausses : ${rows.filter((r) => r.stale).length}`);
console.log(
  `maturité : ${JSON.stringify(rows.reduce((a, r) => ((a[r.mat] = (a[r.mat] || 0) + 1), a), {}))}`,
);
console.log(
  `validation : ${JSON.stringify(rows.reduce((a, r) => ((a[r.val] = (a[r.val] || 0) + 1), a), {}))}`,
);
console.log(
  `familles : ${JSON.stringify(rows.reduce((a, r) => ((a[r.family] = (a[r.family] || 0) + 1), a), {}))}`,
);
