// Sonde de mesure Vague 1 (specs/046) : quelles routes API ne passent par aucune garde ?
// Lecture seule ; n'affiche aucune valeur d'environnement.
import fs from "node:fs";
import path from "node:path";

const root = "src/app/api";
const out = [];

function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith("route.ts")) {
      const t = fs.readFileSync(p, "utf8");
      const methods = (t.match(/export (async )?function (GET|POST|PUT|PATCH|DELETE)/g) || [])
        .map((s) => s.trim().split(/\s+/).pop());
      const guardedBits = {
        runGuarded: /runGuarded\(/.test(t),
        requireScope: /requireScope\(/.test(t),
        resolveAuth: /resolveAuth\(/.test(t),
        trustedOrigin: /assertTrustedOrigin\(/.test(t),
        responds401: /\b401\b/.test(t),
      };
      out.push({
        url: "/" + p.slice("src/app/".length).split(path.sep).join("/").replace(/\/route\.ts$/, ""),
        methods: methods.join(",") || "(dynamique)",
        ...guardedBits,
        lines: t.split(/\r?\n/).length,
      });
    }
  }
}
walk(root);

const isGuarded = (r) => r.runGuarded || (r.requireScope && r.resolveAuth);
const ung = out.filter((r) => !isGuarded(r));

console.log("TOTAL fichiers route.ts =", out.length);
console.log("gardes par runGuarded ou requireScope+resolveAuth =", out.length - ung.length);
console.log("SANS GARDE reconnue =", ung.length);
console.log("");
console.log("url | methodes | runGuarded requireScope resolveAuth origin | lignes");
for (const r of out) {
  if (isGuarded(r)) continue;
  console.log(
    `${r.url} | ${r.methods} | ${r.runGuarded ? "G" : "-"}${r.requireScope ? "S" : "-"}${r.resolveAuth ? "A" : "-"}${r.trustedOrigin ? "O" : "-"} | ${r.lines}l`
  );
}
console.log("");
console.log("=== routes gardee mais sans portee declaree (requireScope absent) ===");
for (const r of out) {
  if (isGuarded(r) && !r.requireScope) console.log("  ", r.url, "|", r.methods);
}

const noAccess = ung.filter((r) => !(r.resolveAuth && r.responds401));
const sessionOnly = ung.filter((r) => r.resolveAuth && r.responds401);
console.log("");
console.log("=== FOSSÉ D'ACCÈS (aucune garde ET pas de 401 sur resolveAuth) =", noAccess.length, "===");
for (const r of noAccess) console.log("  ", r.url, "|", r.methods, "|", r.lines + "l");
console.log("=== session déjà exigée (resolveAuth + 401) mais enveloppe non gouvernée =", sessionOnly.length, "===");
for (const r of sessionOnly) console.log("  ", r.url, "|", r.methods);
