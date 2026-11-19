/**
 * KelyOS — lanceur du moteur vocal llama-server (spec 060, T002).
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/llama-serve.ts [--port 8080]
 *
 * Lance `tools/llama/llama-server.exe` (llama.cpp b12360, Vulkan — version
 * épinglée, voir specs/060…/research.md) avec le modèle local
 * LFM3-Audio-2B-GGUF:Q4_K_M + son projecteur multimodal, résolus depuis le
 * cache HuggingFace local (aucun téléchargement au lancement).
 *
 * Garanties :
 *  - loopback uniquement (`--host 127.0.0.1`), jamais de binding externe ;
 *  - healthcheck `/health` avant d'annoncer « prêt » (chargement à froid
 *    ≈ 40 s mesuré — patience bornée à 180 s) ;
 *  - SUPERVISION : si llama-server meurt (crash constaté le 17/11 —
 *    `GGML_ASSERT` quand la conversation realtime dépasse le contexte),
 *    le superviseur le relance après 2 s avec un contexte frais ;
 *  - arrêt propre : SIGINT/SIGTERM → kill de l'arbre de processus ;
 *  - journal : version du binaire, chemins modèle, port.
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
const LLAMA_DIR = path.join(ROOT, "tools", "llama");
const SERVER_EXE = path.join(LLAMA_DIR, "llama-server.exe");
const HF_CACHE = path.join(process.env.USERPROFILE ?? "", ".cache", "huggingface", "hub");
const MODEL_REPO = "models--LiquidAI--LFM3-Audio-2B-GGUF";

const port = (() => {
  const i = process.argv.indexOf("--port");
  return i > -1 ? parseInt(process.argv[i + 1], 10) : 8080;
})();

function die(msg: string): never {
  console.error(`[llama-serve] ${msg}`);
  process.exit(1);
}

/** Résout le snapshot HF local : GGUF principal + projecteur mmproj. */
function resolveModel(): { model: string; mmproj: string } {
  const repoDir = path.join(HF_CACHE, MODEL_REPO, "snapshots");
  if (!fs.existsSync(repoDir)) die(`cache HF absent : ${repoDir}`);
  const snap = fs.readdirSync(repoDir)[0];
  if (!snap) die("aucun snapshot LFM3-Audio-2B-GGUF dans le cache HF");
  const dir = path.join(repoDir, snap);
  const files = fs.readdirSync(dir);
  const model = files.find((f) => f.endsWith(".gguf") && !f.startsWith("mmproj"));
  const mmproj = files.find((f) => f.startsWith("mmproj") && f.endsWith(".gguf"));
  if (!model) die(`GGUF principal introuvable dans ${dir}`);
  return {
    model: path.join(dir, model),
    // mmproj facultatif : sans lui le serveur tourne en texte seul — on le signale.
    mmproj: mmproj ? path.join(dir, mmproj) : "",
  };
}

async function waitHealthy(url: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(3000) });
      if (res.ok) return true;
    } catch { /* pas encore prêt */ }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}

async function main() {
  if (!fs.existsSync(SERVER_EXE)) die(`llama-server absent : ${SERVER_EXE}`);
  const { model, mmproj } = resolveModel();
  if (!mmproj) console.warn("[llama-serve] ⚠ mmproj absent — le modèle sera sourd (texte seul)");

  const args = [
    "--model", model,
    ...(mmproj ? ["--mmproj", mmproj] : []),
    "--host", "127.0.0.1",
    "--port", String(port),
    // 8192 → 16384 : une session vocale longue saturait le contexte et
    // tuait le serveur (GGML_ASSERT le 17/11). Le KV cache reste modeste
    // pour le Quadro P2000 (5 Go) — pas de 32k ici.
    "-c", "16384",
  ];

  console.log(`[llama-serve] ${SERVER_EXE}`);
  console.log(`[llama-serve] modèle : ${path.basename(model)}`);
  if (mmproj) console.log(`[llama-serve] mmproj : ${path.basename(mmproj)}`);
  console.log(`[llama-serve] écoute 127.0.0.1:${port} (loopback uniquement)`);

  const healthUrl = `http://127.0.0.1:${port}`;
  let stopping = false;
  let current: ChildProcess | null = null;

  const killTree = (child: ChildProcess | null | undefined) => {
    const pid = child?.pid;
    if (!pid) return;
    // Windows : /T tue l'arbre complet (llama-server + enfants éventuels)
    spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  };

  const shutdown = () => {
    stopping = true;
    console.log("\n[llama-serve] arrêt demandé — kill de l'arbre…");
    killTree(current);
    setTimeout(() => process.exit(0), 1500);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  /** Un processus llama-server : resolve sur exit, jamais avant. */
  const runOnce = (): Promise<number | null> =>
    new Promise((resolve) => {
      const child = spawn(SERVER_EXE, args, {
        cwd: LLAMA_DIR, // DLLs ggml résolues depuis le dossier du binaire
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
      current = child;
      child.stdout?.on("data", (d) => process.stdout.write(`[llama] ${d}`));
      child.stderr?.on("data", (d) => process.stderr.write(`[llama:err] ${d}`));
      child.on("error", (err) => {
        console.error(`[llama-serve] spawn impossible : ${err.message}`);
        resolve(null);
      });
      child.on("exit", (code) => {
        current = null;
        console.log(`[llama-serve] llama-server terminé (code ${code ?? "?"})`);
        resolve(code ?? null);
      });
    });

  // Boucle de supervision : mort → pause → respawn → healthcheck → attente
  // de la mort suivante. Jamais de sortie sur crash — le service doit
  // survivre à une conversation qui déborde (contexte frais = session neuve).
  for (;;) {
    const exited = runOnce();
    // Santé OU mort prématurée — un crash pendant le chargement ne doit
    // pas immobiliser le superviseur 180 s.
    const outcome = await Promise.race([
      waitHealthy(healthUrl, 180_000).then((ok) => ({ kind: "health" as const, ok })),
      exited.then(() => ({ kind: "exit" as const })),
    ]);
    if (stopping) break;
    if (outcome.kind === "exit") {
      console.log("[llama-serve] mort avant santé — redémarrage dans 2 s…");
      await new Promise((r) => setTimeout(r, 2000));
      continue;
    }
    if (!outcome.ok) {
      console.error("[llama-serve] healthcheck /health en échec après 180 s — nouvelle tentative dans 5 s");
      killTree(current);
      await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
      continue;
    }
    console.log(`[llama-serve] PRÊT — ${healthUrl} (/health, /v1/models, /v1/realtime)`);

    const code = await exited;
    if (stopping) break;
    console.log(`[llama-serve] crash détecté (code ${code ?? "?"}) — redémarrage dans 2 s…`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}

main().catch((err) => die(err instanceof Error ? err.message : String(err)));
