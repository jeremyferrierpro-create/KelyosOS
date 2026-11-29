/**
 * Audit canonique du catalogue d'actions vocales (specs/072 FR-001/SC-001/SC-006).
 *
 * Génère `docs/catalogue-actions-vocal.md` DEPUIS le code — jamais écrit
 * à la main, il ne peut pas dériver :
 *   - chaque app du dock (APPS) × ses actions (APP_ACTIONS) avec accès,
 *     canal, route et statut honnête ;
 *   - les écarts NOT_APPLICABLE motivés (code, terminal, dev) ;
 *   - la garde : toute action pointe une route existante
 *     (`src/app/api/<route>/route.ts`), toute app a ≥1 action ou un
 *     NOT_APPLICABLE.
 *
 * Usage :
 *   npx tsx scripts/audit-voice-catalog.ts          → régénère le doc
 *   npx tsx scripts/audit-voice-catalog.ts --check  → vérifie sans écrire
 *        (exit 1 si doc périmé ou écart non justifié)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { APPS, APP_MAP } from "../src/lib/apps";
import { APP_ACTIONS } from "../src/lib/apps/actions";
import { VOICE_CATALOGUE } from "../src/lib/voice/catalog-voice";
import { APP_NOT_APPLICABLE, catalogAuditRows } from "../src/lib/voice/catalog-audit";

const ROOT = join(__dirname, "..");
const OUT = join(ROOT, "docs", "catalogue-actions-vocal.md");
const CHECK = process.argv.includes("--check");

let pass = 0, fail = 0;
const check = (n: string, c: boolean, x = "") => {
  c ? pass++ : fail++;
  console.log(`${c ? "PASS" : "FAIL"} ${n} ${x}`);
};

// ── Garde 1 : toute action a une route existante ──────────────────────────
// channel "atelier-voice" → méta-routes dédiées ; sinon method+path doit
// résoudre vers src/app/api/<path>/route.ts.
const routeExists = (path: string) =>
  existsSync(join(ROOT, "src", "app", "api", path.replace(/^\/api\//, ""), "route.ts"));

for (const a of APP_ACTIONS) {
  const ok = a.channel === "atelier-voice"
    ? existsSync(join(ROOT, "src", "app", "api", "atelier", "voice", a.access === "write" ? "apply" : "", "route.ts"))
      || routeExists(a.path)
    : routeExists(a.path);
  check(`route ${a.id} → ${a.path}`, ok);
}

// ── Garde 2 : catalogue fermé — tout intent applications ∈ APP_ACTIONS ────
const appIntentIds = new Set(APP_ACTIONS.map((a) => a.id));
const orphans = VOICE_CATALOGUE.filter(
  (t) => t.family === "applications" && !appIntentIds.has(t.id)
    && !["app.open", "app.close", "os.app.open", "os.file.read", "os.ui.type", "os.window.list", "os.ui.key", "mcp.connector.call"].includes(t.id),
);
check("zéro intent applications hors registre", orphans.length === 0, orphans.map((o) => o.id).join(","));

// ── Garde 3 : couverture apps ──────────────────────────────────────────────
const covered = new Set(APP_ACTIONS.map((a) => a.app));
for (const app of APPS) {
  check(`app ${app.id} couverte`, covered.has(app.id) || !!APP_NOT_APPLICABLE[app.id]);
}

// ── Doc généré ─────────────────────────────────────────────────────────────
const rows = catalogAuditRows();
const byApp = new Map<string, typeof rows>();
for (const r of rows) {
  const k = r.appName;
  byApp.set(k, [...(byApp.get(k) ?? []), r]);
}

const lines: string[] = [
  "# Catalogue d'actions vocales — référence générée",
  "",
  `> Généré par \`scripts/audit-voice-catalog.ts\` le ${new Date().toISOString().slice(0, 10)} — ne pas éditer à la main (specs/072 FR-001).`,
  ">",
  `> ${APP_ACTIONS.length} actions · ${APPS.length} apps du dock · catalogue vocal fermé (${VOICE_CATALOGUE.length} intents déclarés).`,
  "",
  "## Apps et actions",
  "",
];
for (const app of APPS) {
  const acts = byApp.get(APP_MAP[app.id]?.name ?? app.id) ?? [];
  const na = APP_NOT_APPLICABLE[app.id];
  lines.push(`### ${APP_MAP[app.id]?.name ?? app.id} (\`${app.id}\`)`);
  lines.push("");
  if (!acts.length) {
    lines.push(`- **NOT_APPLICABLE** : ${na ?? "aucune action déclarée"}`);
  } else {
    lines.push("| Action | Accès | Canal | Route | Statut |");
    lines.push("|---|---|---|---|---|");
    for (const a of acts) {
      lines.push(`| \`${a.action}\` | ${a.access} | ${a.channel} | \`${a.route}\` | ${a.status} |`);
    }
    if (na) lines.push(`- Écart documenté : ${na}`);
  }
  lines.push("");
}
lines.push("## Intents transverses (hors APP_ACTIONS)", "");
for (const t of VOICE_CATALOGUE.filter((t) => !appIntentIds.has(t.id))) {
  lines.push(`- \`${t.id}\` (${t.family}, ${t.status}) — ${t.description.slice(0, 100)}`);
}
lines.push("");
const md = lines.join("\n");

if (CHECK) {
  const current = existsSync(OUT) ? readFileSync(OUT, "utf8") : "";
  // Le doc contient une date — comparaison sur le corps hors ligne de date.
  const strip = (s: string) => s.replace(/Généré par `scripts\/audit-voice-catalog\.ts` le [^\n]+/, "Généré");
  check("doc à jour", strip(current) === strip(md));
} else {
  mkdirSync(join(ROOT, "docs"), { recursive: true });
  writeFileSync(OUT, md);
  console.log(`écrit : ${OUT}`);
}

console.log(`\n${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
