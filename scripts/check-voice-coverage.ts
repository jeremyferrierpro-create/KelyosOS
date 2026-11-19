/**
 * specs/069 T050 — audit vocal du dock : quelles apps ont des intentions
 * `*.*` dans le catalogue vocal fermé, lesquelles n'en ont aucune.
 *
 * Lecture SEULE (aucun appel réseau, aucune écriture) : le rapport est
 * produit depuis `APP_MAP`, `APP_ACTIONS` et `VOICE_CATALOGUE` — les
 * trois sources canoniques. Les intentions génériques (`app.open`,
 * `app.close`, `os.*`, `memory.*`, `web.search`, `system.*`, `mcp.*`,
 * `consent.resolve`) ne sont rattachées à AUCUNE app : elles couvrent la
 * navigation et le système, pas un domaine métier — elles ne comptent
 * pas dans la couverture par app.
 *
 * Sortie : tableau par app (intents liés, statut local/governed) +
 * liste des apps SANS intention dédiée — écarts documentés, features
 * dédiées ultérieures, HORS PÉRIMÈTRE 069.
 *
 * Usage : npx tsx scripts/check-voice-coverage.ts
 */
import { APP_MAP, type AppId } from "../src/lib/apps";
import { APP_ACTIONS } from "../src/lib/apps/actions";
import { VOICE_CATALOGUE } from "../src/lib/voice/catalog-voice";

// Intent → app : APP_ACTIONS portent `app` ; les intentions Atelier
// (catalogue vocal, hors APP_ACTIONS) couvrent l'app `production`
// (libellé visible « Atelier », id stable).
const ATELIER_APP: AppId = "production";
const intentApp = new Map<string, AppId>();
for (const a of APP_ACTIONS) intentApp.set(a.id, a.app);
for (const t of VOICE_CATALOGUE) {
  if (t.id.startsWith("atelier.")) intentApp.set(t.id, ATELIER_APP);
}

// Intentions génériques : navigation/système, jamais comptées par app.
const GENERIC = new Set([
  "app.open", "app.close", "os.app.open", "os.file.read", "os.ui.type",
  "os.window.list", "os.ui.key", "memory.remember", "memory.forget",
  "memory.list", "memory.sensitive.remember", "memory.observe.remember",
  "web.search", "system.info", "chat.local",
  "consent.resolve", "mcp.connector.call", "routine.manage", "skill.search",
]);

const byApp = new Map<AppId, { id: string; status: string }[]>();
for (const t of VOICE_CATALOGUE) {
  const app = intentApp.get(t.id);
  if (!app || GENERIC.has(t.id)) continue;
  const list = byApp.get(app) ?? [];
  list.push({ id: t.id, status: t.status });
  byApp.set(app, list);
}

const appIds = Object.keys(APP_MAP) as AppId[];
const covered = appIds.filter((a) => (byApp.get(a) ?? []).length > 0);
const gaps = appIds.filter((a) => (byApp.get(a) ?? []).length === 0);

console.log("=== Audit couverture vocale du dock (specs/069 T050) ===\n");
console.log("App".padEnd(14) + "Nom".padEnd(14) + "Intentions".padEnd(8) + "Détail");
console.log("-".repeat(90));
for (const id of appIds) {
  const meta = APP_MAP[id];
  const intents = byApp.get(id) ?? [];
  const detail = intents.map((i) => `${i.id}(${i.status === "governed" ? "#09" : "local"})`).join(", ") || "—";
  console.log(`${id.padEnd(14)}${meta.name.padEnd(14)}${String(intents.length).padEnd(8)}${detail}`);
}

console.log(`\nApps couvertes : ${covered.length}/${appIds.length}`);
console.log(`Apps SANS intention dédiée : ${gaps.length}`);
for (const g of gaps) console.log(`  - ${g} (« ${APP_MAP[g].name} »)`);
console.log(
  "\nÉcarts documentés — features vocales dédiées ultérieures, hors périmètre 069 :\n" +
    gaps.map((g) => `  · ${g} : aucune intention ${g}.* dans le catalogue fermé`).join("\n"),
);
