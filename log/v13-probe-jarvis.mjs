// specs/051 — sonde de terrain Jarvis, LECTURE SEULE (aucune écriture, aucune base).
// Mesure ce qui existe AVANT d'écrire la spec : grammaire vocale fermée, Q/R sans outils,
// registre gouverné, création CRM governed par portée, approbation #09, orbe 050.
import { readFileSync, existsSync, readdirSync } from "node:fs";

const read = (p) => (existsSync(p) ? readFileSync(p, "utf8") : "");
const facts = [];
const ok = (label, value) => facts.push(`[MESURE] ${label} : ${value}`);

// 1. Grammaire vocale fermée — kinds rendus par parseVoiceCommand.
const commands = read("src/lib/voice/commands.ts");
const kinds = [...commands.matchAll(/kind:\s*"([a-z.]+)"/g)].map((m) => m[1]);
ok("kinds vocaux (commands.ts)", [...new Set(kinds)].sort().join(", "));
ok("refus mission.execute présent", /mission\.execute/.test(commands) ? "OUI (refus explicite)" : "NON");
// « clients » n'apparaît que comme alias de l'app CRM (app.open), pas comme intent de création.
ok("intent « créer un client » dans la grammaire", /kind:\s*"crm\./.test(commands) ? "OUI" : "NON — « clients » est un alias app.open, aucune création");

// 2. Q/R vocale — portée et absence d'outils.
const ask = read("src/app/api/voice/ask/route.ts");
ok("portée /api/voice/ask", (ask.match(/SCOPE\.(\w+)/g) ?? []).join(", ") || "aucune trouvée");
ok("outil/exécution dans /api/voice/ask", /runGovernedTool|registry|toolExecute/.test(ask) ? "OUI" : "NON — Q/R seule");

// 3. Registre gouverné — outils déclarés.
const tools = read("src/lib/kernel/tools.ts");
const ids = [...tools.matchAll(/id:\s*"([a-z.]+)"/g)].map((m) => m[1]);
for (const f of ["tools-dev.ts", "tools-specialized.ts", "tools-mail.ts"]) {
  ids.push(...[...read(`src/lib/kernel/${f}`).matchAll(/id:\s*"([a-z.]+)"/g)].map((m) => m[1]));
}
ok("outils du registre gouverné", [...new Set(ids)].sort().join(", "));
ok("outil CRM dans le registre", ids.some((i) => i.startsWith("crm.")) ? "OUI" : "NON — aucun outil crm.*");

// 4. Création CRM — route et portée.
const crm = read("src/app/api/crm/contacts/route.ts");
ok("POST /api/crm/contacts existe", /export async function POST/.test(crm) ? "OUI" : "NON");
ok("portée POST contacts", (crm.match(/requireScope\(auth\.principal, SCOPE\.(\w+)\)/g) ?? []).join(" | "));

// 5. Approbation par pas (#09) — mécanisme existant.
ok("approval.ts présent", existsSync("src/lib/kernel/approval.ts") ? "OUI" : "NON");
const approval = read("src/lib/kernel/approval.ts");
ok("décision humaine dans approval.ts", /approve|decision|pending/i.test(approval) ? "OUI" : "NON");

// 6. Orbe 050 — mises en page.
const orbCandidates = ["src/components/os/VoiceOrb.tsx", "src/components/voice/VoiceOrb.tsx", "src/components/VoiceOrb.tsx"];
const orbPath = orbCandidates.find((p) => existsSync(p)) ?? "INTROUVABLE";
const orb = read(orbPath);
ok("fichier orbe", orbPath);
ok("layouts orbe", [...new Set([...orb.matchAll(/data-layout="([a-z]+)"|"(docked|overlay|fullscreen)"/g)].map((m) => m[1] ?? m[2]))].join(", ") || "aucun");

// 7. Missions gouvernées — route de création.
const missionRoutes = existsSync("src/app/api/missions") ? readdirSync("src/app/api/missions", { recursive: true }).filter((f) => String(f).endsWith("route.ts")).length : 0;
ok("routes sous /api/missions", missionRoutes);

// 8. Sidecar TTS — présent, optionnel.
ok("sidecar TTS", existsSync("scripts/kelyos-tts-sidecar.py") ? "OUI (scripts/kelyos-tts-sidecar.py)" : "NON");
ok("client tts-local", existsSync("src/lib/voice/tts-local.ts") ? "OUI" : "NON");

console.log(facts.join("\n"));
console.log(`SONDE OK — ${facts.length} mesures, lecture seule`);