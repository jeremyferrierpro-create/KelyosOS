/**
 * KelyOS — benchmark EXHAUSTIF des modèles Ollama installés, par rôle.
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/bench-all-models.ts [out.json]
 *
 * 3 rôles mesurés sur prompts réels : converse (FR secrétaire), tools
 * (extraction JSON d'intention), code (génération Python). think:false
 * comme le provider Kelyos. Sortie JSON pour analyse — aucun secret.
 */

import fs from "node:fs";

const OLLAMA = process.env.OLLAMA_URL ?? "http://127.0.0.1:11434";
const OUT = process.argv[2] ?? "bench-all-models.json";

const MODELS = [
  "lfm3:1.7b",
  "lfm3:latest",
  "lfm3-omni:latest",
  "hf.co/LiquidAI/LFM3-Omni-2B-GGUF:latest",
  "hf.co/LiquidAI/LFM3-VL-2B-GGUF:latest",
  "hf.co/LiquidAI/LFM3-Audio-2B-GGUF:latest",
  "lfm2.5:8b",
  "lfm2.5:24b",
  "gemma4:e2b",
  "qwen3:4b",
  "qwen3:1.7b",
  "qwen2.5-coder:3b",
  "nomic-embed-text:latest",
] as const;

interface RoleSpec {
  key: string;
  system: string;
  prompt: string;
  maxTok: number;
}

const ROLES: RoleSpec[] = [
  {
    key: "converse",
    system: "Tu es Kelyos, secrétaire de direction. Réponds en français, 3 phrases max, propose une action concrète.",
    prompt: "L'utilisateur dit : « Peux-tu me rappeler mes rendez-vous de demain et préparer un point sur l'avancement du projet Atlas ? »",
    maxTok: 200,
  },
  {
    key: "tools",
    system: "Tu es un routeur d'intentions. Réponds UNIQUEMENT en JSON : {\"intent\":\"<id>\",\"params\":{}}. Intentions : calendar.list, crm.search, file.read, app.open, web.search, chat.local.",
    prompt: "« Ouvre l'application CRM et cherche le contact Martin »",
    maxTok: 80,
  },
  {
    key: "code",
    system: "Tu es un assistant de code. Réponds en Python uniquement, code seul sans explication.",
    prompt: "Écris une fonction qui lit un CSV et retourne le nombre de lignes.",
    maxTok: 200,
  },
];

interface Cell {
  ok: boolean;
  ms: number;
  tokPerSec: number;
  evalCount: number;
  text: string;
  error?: string;
}

async function bench(model: string, role: RoleSpec): Promise<Cell> {
  const t0 = Date.now();
  try {
    const res = await fetch(`${OLLAMA}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model,
        stream: false,
        think: false,
        messages: [
          { role: "system", content: role.system },
          { role: "user", content: role.prompt },
        ],
        options: { num_predict: role.maxTok, temperature: 0.3 },
      }),
      signal: AbortSignal.timeout(240_000),
    });
    const j = (await res.json()) as {
      message?: { content?: string };
      eval_count?: number;
      eval_duration?: number;
      error?: string;
    };
    if (!res.ok || j.error) {
      return { ok: false, ms: Date.now() - t0, tokPerSec: 0, evalCount: 0, text: "", error: j.error ?? `HTTP ${res.status}` };
    }
    const evalS = (j.eval_duration ?? 0) / 1e9;
    return {
      ok: true,
      ms: Date.now() - t0,
      tokPerSec: evalS > 0 ? (j.eval_count ?? 0) / evalS : 0,
      evalCount: j.eval_count ?? 0,
      text: (j.message?.content ?? "").trim().slice(0, 600),
    };
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, tokPerSec: 0, evalCount: 0, text: "", error: String(e).slice(0, 200) };
  }
}

async function main() {
  const results: Record<string, Record<string, Cell>> = {};
  for (const m of MODELS) {
    results[m] = {};
    for (const r of ROLES) {
      process.stdout.write(`→ ${m} [${r.key}] … `);
      const cell = await bench(m, r);
      results[m][r.key] = cell;
      fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
      console.log(cell.ok ? `${(cell.ms / 1000).toFixed(1)}s ${cell.tokPerSec.toFixed(0)}tok/s` : `ÉCHEC ${cell.error}`);
    }
  }
  console.log(`\nÉcrit : ${OUT}`);
}

void main();
