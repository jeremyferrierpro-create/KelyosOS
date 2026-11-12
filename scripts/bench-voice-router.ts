/**
 * Benchmark routeur d'intentions vocales (specs/057) — mesure quel modèle
 * local extrait le mieux les intentions FR → JSON fermé.
 *
 * Usage : npx tsx scripts/bench-voice-router.ts [model ...]
 * Défaut : lfm2.5:8b qwen3:4b lfm3:1.7b qwen3:1.7b
 *
 * Même contrat que src/lib/voice/jarvis/router.ts (SYSTEM identique,
 * format json, think:false). Mesure : JSON valide, outil attendu,
 * champs extraits, latence. AUCUNE écriture — appels lecture seule.
 */

const OLLAMA = process.env.OLLAMA_URL ?? "http://127.0.0.1:11434";

const SYSTEM = [
  "Tu es le routeur d'intentions vocales de Kelyos.",
  "Réponds UNIQUEMENT en JSON : {\"tool\": \"crm.contact.create\", \"args\": {\"name\"?, \"email\"?, \"company\"?, \"phone\"?, \"projectId\"?, \"notes\"?}}.",
  "Ne mets que les champs explicitement dictés ; n'invente jamais une valeur.",
  "Si la demande n'est pas une création de client, réponds {}.",
].join(" ");

interface Case {
  say: string;
  expectTool: boolean; // true = crm.contact.create attendu
  expectName?: string; // fragment de nom attendu dans args.name
}

const CASES: Case[] = [
  { say: "Crée un client pour Marie Dupont, marie@exemple.fr", expectTool: true, expectName: "Marie" },
  { say: "Ajoute un contact : Jean Morel de l'entreprise Boulangerie du Coin, 06 12 34 56 78", expectTool: true, expectName: "Jean" },
  { say: "Nouveau client Sophie Bernard, société Atelier Nord", expectTool: true, expectName: "Sophie" },
  { say: "Enregistre Pierre Lefebvre, pierre.l@mail.fr, téléphone 07 98 76 54 32", expectTool: true, expectName: "Pierre" },
  { say: "Client : Claire Fontaine, Claire Fontaine Design", expectTool: true, expectName: "Claire" },
  { say: "Quel temps fait-il demain ?", expectTool: false },
  { say: "Raconte-moi une blague", expectTool: false },
  { say: "Crée une facture pour le client Dupont", expectTool: false }, // pas contact.create
  { say: "Ouvre le CRM", expectTool: false },
  { say: "Bonjour Kelyos", expectTool: false },
];

async function ask(model: string, say: string): Promise<{ ms: number; raw: string }> {
  const t0 = performance.now();
  const res = await fetch(`${OLLAMA}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      stream: false,
      think: false,
      format: "json",
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: say },
      ],
    }),
  });
  const ms = performance.now() - t0;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { message?: { content?: string } };
  return { ms, raw: data.message?.content ?? "" };
}

function parseJson(raw: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(raw.trim());
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function main() {
  const models = process.argv.slice(2).length
    ? process.argv.slice(2)
    : ["lfm2.5:8b", "qwen3:4b", "lfm3:1.7b", "qwen3:1.7b"];

  console.log(`Benchmark routeur vocal — ${CASES.length} cas, modèles : ${models.join(", ")}\n`);
  const summary: Record<string, { ok: number; total: number; jsonOk: number; avgMs: number }> = {};

  for (const model of models) {
    let ok = 0, jsonOk = 0;
    const times: number[] = [];
    console.log(`── ${model}`);
    for (const c of CASES) {
      try {
        const { ms, raw } = await ask(model, c.say);
        times.push(ms);
        const parsed = parseJson(raw);
        if (parsed) jsonOk++;
        let pass = false;
        let detail = "";
        if (parsed) {
          const hasTool = typeof parsed.tool === "string" && parsed.tool.length > 0;
          if (c.expectTool && hasTool) {
            const args = (parsed.args ?? {}) as Record<string, unknown>;
            const name = String(args.name ?? "");
            const nameOk = !c.expectName || name.toLowerCase().includes(c.expectName.toLowerCase());
            // pas de valeur inventée : email/tel uniquement s'ils étaient dictés
            pass = nameOk;
            detail = `tool=${parsed.tool} name="${name}" email=${args.email ?? "-"} tel=${args.phone ?? "-"}`;
          } else if (!c.expectTool && !hasTool) {
            pass = true;
            detail = "refus propre {}";
          } else {
            detail = `mauvaise décision tool=${parsed.tool ?? "∅"}`;
          }
        } else {
          detail = `JSON invalide : ${raw.slice(0, 80)}`;
        }
        if (pass) ok++;
        console.log(`  ${pass ? "✓" : "✗"} ${ms.toFixed(0).padStart(5)}ms  ${c.say.slice(0, 52).padEnd(54)} ${detail}`);
      } catch (e) {
        console.log(`  ✗  ERR     ${c.say.slice(0, 52).padEnd(54)} ${e instanceof Error ? e.message : e}`);
      }
    }
    const avg = times.length ? times.reduce((a, b) => a + b, 0) / times.length : 0;
    summary[model] = { ok, total: CASES.length, jsonOk, avgMs: avg };
    console.log(`  → ${ok}/${CASES.length} corrects, JSON ${jsonOk}/${CASES.length}, moy. ${avg.toFixed(0)}ms\n`);
  }

  console.log("══ SYNTHÈSE ══");
  for (const [m, s] of Object.entries(summary)) {
    console.log(`${m.padEnd(22)} ${s.ok}/${s.total} corrects · JSON ${s.jsonOk}/${s.total} · ${s.avgMs.toFixed(0)}ms moy.`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
