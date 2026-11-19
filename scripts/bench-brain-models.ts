/**
 * KelyOS — benchmark des modèles Ollama pour le rôle `converse`.
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/bench-brain-models.ts
 *
 * Pour chaque candidat : un prompt conversationnel FR réel via /api/chat
 * (think:false — comme le provider Kelyos), on mesure latence totale,
 * débit (tok/s) et on affiche la réponse pour jugement qualité.
 * Aucun secret, loopback uniquement.
 */

const OLLAMA = process.env.OLLAMA_URL ?? "http://127.0.0.1:11434";

const CANDIDATES = [
  "lfm3:1.7b",        // défaut actuel — référence
  "qwen3:1.7b",       // D6 ratifié
  "qwen3:4b",         // « grand » intermédiaire
  "gemma4:e2b",       // reasoning — think:false comme Kelyos
] as const;

const PROMPT =
  "Tu es Kelyos, secrétaire de direction. L'utilisateur dit : « Peux-tu me rappeler mes rendez-vous de demain et préparer un court point sur l'avancement du projet Atlas ? » Réponds en français, en 3 phrases maximum, en montrant que tu proposes une action concrète.";

interface GenResult {
  model: string;
  ok: boolean;
  ms: number;
  tokPerSec: number;
  evalCount: number;
  text: string;
  error?: string;
}

async function bench(model: string): Promise<GenResult> {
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
          { role: "system", content: "Tu es Kelyos, une secrétaire de direction concise et professionnelle." },
          { role: "user", content: PROMPT },
        ],
        options: { num_predict: 220, temperature: 0.6 },
      }),
      signal: AbortSignal.timeout(180_000),
    });
    const j = (await res.json()) as {
      message?: { content?: string };
      eval_count?: number;
      eval_duration?: number;
      load_duration?: number;
      error?: string;
    };
    if (!res.ok || j.error) {
      return { model, ok: false, ms: Date.now() - t0, tokPerSec: 0, evalCount: 0, text: "", error: j.error ?? `HTTP ${res.status}` };
    }
    const evalS = (j.eval_duration ?? 0) / 1e9;
    return {
      model,
      ok: true,
      ms: Date.now() - t0,
      tokPerSec: evalS > 0 ? (j.eval_count ?? 0) / evalS : 0,
      evalCount: j.eval_count ?? 0,
      text: (j.message?.content ?? "").trim(),
    };
  } catch (e) {
    return { model, ok: false, ms: Date.now() - t0, tokPerSec: 0, evalCount: 0, text: "", error: String(e) };
  }
}

async function main() {
  console.log(`Benchmark converse — ${CANDIDATES.length} modèles, prompt FR réel, think:false\n`);
  const results: GenResult[] = [];
  for (const m of CANDIDATES) {
    process.stdout.write(`→ ${m} … `);
    const r = await bench(m);
    results.push(r);
    if (r.ok) {
      console.log(`${(r.ms / 1000).toFixed(1)} s · ${r.tokPerSec.toFixed(0)} tok/s · ${r.evalCount} tok`);
    } else {
      console.log(`ÉCHEC (${r.ms} ms) : ${r.error}`);
    }
  }
  console.log("\n===== RÉPONSES =====");
  for (const r of results) {
    console.log(`\n### ${r.model} — ${r.ok ? `${(r.ms / 1000).toFixed(1)}s / ${r.tokPerSec.toFixed(0)} tok/s` : `ÉCHEC: ${r.error}`}`);
    console.log(r.ok ? r.text : "(aucune réponse)");
  }
}

void main();
