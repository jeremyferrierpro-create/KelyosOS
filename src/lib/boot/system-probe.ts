/**
 * KelyOS — POST matériel & services (côté serveur). LOT UX-STARTUP.
 *
 * Étend le moteur d'intégrité au-delà du catalogue : ce module mesure le
 * MATÉRIEL RÉEL de la machine (OS, CPU, RAM, VRAM NVIDIA) et les SERVICES
 * runtime que le lanceur démarre réellement (llama-server :8080, bridge WS
 * :3778, Ollama :11434). Chaque sonde est bornée (timeout) et n'expose que
 * des faits assainis : compteurs, pourcentages, latences, noms de modèles —
 * jamais de chemin, de secret ni de configuration interne.
 *
 * Honnêteté : une sonde qui échoue rend `unavailable`/`fail` avec la raison
 * réelle — jamais d'état inventé. `nvidia-smi` absent = GPU NVIDIA non
 * mesurable, pas « pas de GPU ».
 *
 * Injectable pour les tests Vitest `node` (os/execFile/fetch remplacés).
 */
import os from "node:os";
import { execFile } from "node:child_process";
import type { Diagnostic, DiagStatus } from "./diagnostic";
import { probeLlamaServer, probeOllama, type VoiceProbeResult } from "@/lib/voice/probe";

/* ── Helpers purs (testables) ─────────────────────────────────────────── */

/** « 32 Go » / « 512 Mio » — arrondi lisible, jamais de décimale inutile. */
export function formatGo(bytes: number): string {
  const go = bytes / 1024 ** 3;
  if (go >= 1) return `${Math.round(go * 10) / 10} Go`;
  return `${Math.round(bytes / 1024 ** 2)} Mio`;
}

export interface GpuSample {
  name: string;
  usedMiB: number;
  totalMiB: number;
  utilPct: number;
}

/**
 * Parse la sortie `nvidia-smi --query-gpu=name,memory.used,memory.total,utilization.gpu
 * --format=csv,noheader,nounits`. Renvoie le PREMIER GPU (machine mono-GPU
 * typique) ou null si la sortie est inexploitable.
 */
export function parseNvidiaSmi(out: string): GpuSample | null {
  const line = out.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0);
  if (!line) return null;
  const cols = line.split(",").map((c) => c.trim());
  if (cols.length < 4) return null;
  const usedMiB = Number(cols[1]);
  const totalMiB = Number(cols[2]);
  const utilPct = Number(cols[3]);
  if (!Number.isFinite(usedMiB) || !Number.isFinite(totalMiB) || totalMiB <= 0) return null;
  return {
    name: cols[0] || "GPU NVIDIA",
    usedMiB,
    totalMiB,
    utilPct: Number.isFinite(utilPct) ? utilPct : 0,
  };
}

/** État de sonde vocale → statut de diagnostic honnête. */
export function voiceStateToDiag(r: VoiceProbeResult): DiagStatus {
  return r.state === "connected" ? "ok" : r.state === "auth-required" ? "warn" : "unavailable";
}

/* ── Dépendances injectables ──────────────────────────────────────────── */

export interface SystemProbeDeps {
  osImpl?: typeof os;
  /** Exécute une commande bornée ; reject = indisponible/erreur. */
  execImpl?: (cmd: string, args: string[], timeoutMs: number) => Promise<string>;
}

const defaultExec: NonNullable<SystemProbeDeps["execImpl"]> = (cmd, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      if (err) reject(err);
      else resolve(String(stdout));
    });
  });

/* ── Sondes matérielles ───────────────────────────────────────────────── */

/** OS + CPU + RAM + VRAM — quatre faits mesurés, aucune supposition. */
export async function collectSystemDiagnostics(deps: SystemProbeDeps = {}): Promise<Diagnostic[]> {
  const osImpl = deps.osImpl ?? os;
  const execImpl = deps.execImpl ?? defaultExec;
  const out: Diagnostic[] = [];

  // OS — famille + architecture (jamais de build exact superflu).
  const platform = osImpl.platform();
  const family =
    platform === "win32" ? "Windows" : platform === "darwin" ? "macOS" : platform === "linux" ? "Linux" : platform;
  out.push({
    id: "sys:os", label: "Système d'exploitation", category: "system", status: "ok",
    value: family, detail: `${osImpl.arch()} · noyau ${osImpl.release().split(".")[0]}`, blocking: false,
  });

  // CPU — modèle réel + nombre de cœurs/logiques.
  const cpus = osImpl.cpus();
  const model = cpus[0]?.model?.replace(/\s+/g, " ").trim() || "processeur inconnu";
  out.push({
    id: "sys:cpu", label: "Processeur", category: "system", status: "ok",
    value: `${cpus.length} thread(s)`, detail: model.slice(0, 48), blocking: false,
  });

  // RAM — total et utilisée RÉELS à l'instant du scan.
  const total = osImpl.totalmem();
  const free = osImpl.freemem();
  const used = total - free;
  const pct = total > 0 ? Math.round((used / total) * 100) : 0;
  out.push({
    id: "sys:ram", label: "Mémoire vive", category: "system",
    status: pct >= 95 ? "warn" : "ok",
    value: `${formatGo(used)} / ${formatGo(total)}`,
    detail: `${pct} % utilisée`, blocking: false,
  });

  // VRAM — nvidia-smi mesuré ; absent = honnêtement indisponible.
  const t0 = performance.now();
  try {
    const csv = await execImpl(
      "nvidia-smi",
      ["--query-gpu=name,memory.used,memory.total,utilization.gpu", "--format=csv,noheader,nounits"],
      3000,
    );
    const gpu = parseNvidiaSmi(csv);
    const ms = Math.round(performance.now() - t0);
    if (!gpu) {
      out.push({ id: "sys:vram", label: "VRAM GPU", category: "system", status: "unavailable", detail: "Sortie nvidia-smi inexploitable", blocking: false, ms });
    } else {
      const vramPct = Math.round((gpu.usedMiB / gpu.totalMiB) * 100);
      out.push({
        id: "sys:vram", label: "VRAM GPU", category: "system",
        status: vramPct >= 95 ? "warn" : "ok",
        value: `${Math.round(gpu.usedMiB)} / ${Math.round(gpu.totalMiB)} Mio`,
        detail: `${gpu.name.slice(0, 32)} · ${gpu.utilPct} % util · ${vramPct} % VRAM`,
        blocking: false, ms,
      });
    }
  } catch {
    out.push({
      id: "sys:vram", label: "VRAM GPU", category: "system", status: "unavailable",
      detail: "nvidia-smi absent ou GPU non NVIDIA", blocking: false,
      ms: Math.round(performance.now() - t0),
    });
  }

  return out;
}

/* ── Sondes services runtime ──────────────────────────────────────────── */

export interface ServiceProbeDeps {
  llamaUrl?: string;
  ollamaUrl?: string;
  bridgeUrl?: string;
  /** fetch borné injecté (tests) — défaut : fetch global + AbortSignal.timeout. */
  fetchImpl?: (url: string) => Promise<{ ok: boolean; status: number; json?: () => Promise<unknown> }>;
}

const BRIDGE_HEALTH_DEFAULT = "http://127.0.0.1:3778/health";

async function timedJson(url: string): Promise<{ ok: boolean; ms: number }> {
  const t0 = performance.now();
  const res = await fetch(url, { signal: AbortSignal.timeout(2500), cache: "no-store" });
  return { ok: res.ok, ms: Math.round(performance.now() - t0) };
}

/**
 * Services runtime lancés par le lanceur : llama-server (moteur vocal),
 * bridge WS, Ollama (cerveau texte). Chaque état vient d'une réponse réelle.
 */
export async function collectServiceDiagnostics(deps: ServiceProbeDeps = {}): Promise<Diagnostic[]> {
  const llamaUrl = deps.llamaUrl ?? process.env.LLAMA_SERVER_URL ?? "http://127.0.0.1:8080";
  const ollamaUrl = deps.ollamaUrl ?? process.env.OLLAMA_URL ?? "http://127.0.0.1:11434";
  const bridgeUrl = deps.bridgeUrl ?? process.env.VOICE_BRIDGE_URL ?? BRIDGE_HEALTH_DEFAULT;
  const out: Diagnostic[] = [];

  // llama-server — sonde vocale existante (health + /v1/models + modalités audio).
  const llama = await probeLlamaServer(llamaUrl);
  // Le `id` du modèle peut être un chemin local complet : on n'expose que le
  // nom de fichier — la route interdit tout chemin interne (règle absolue).
  const llamaModel = llama.info?.model?.split(/[\\/]/).pop();
  out.push({
    id: "svc:llama", label: "Moteur vocal LFM3 (llama-server)", category: "service",
    status: voiceStateToDiag(llama),
    value: llama.state === "connected" ? llamaModel : undefined,
    detail: llama.state === "connected"
      ? `audio in/out · ${llama.latencyMs ?? "?"} ms`
      : llama.detail,
    blocking: false, ms: llama.latencyMs,
  });

  // Bridge WS — healthcheck HTTP dédié du sidecar.
  try {
    const { ok, ms } = await timedJson(bridgeUrl);
    out.push({
      id: "svc:bridge", label: "Bridge vocal WebSocket", category: "service",
      status: ok ? "ok" : "unavailable",
      detail: ok ? "Session vocale joignable" : `HTTP en échec (${ms} ms)`,
      blocking: false, ms,
    });
  } catch {
    out.push({
      id: "svc:bridge", label: "Bridge vocal WebSocket", category: "service",
      status: "unavailable", detail: "Sidecar non lancé ou injoignable", blocking: false,
    });
  }

  // Ollama — modèles réellement installés.
  const ollama = await probeOllama(ollamaUrl);
  const modelCount = ollama.info?.models ? ollama.info.models.split(",").filter(Boolean).length : 0;
  out.push({
    id: "svc:ollama", label: "Cerveau texte Ollama", category: "service",
    status: voiceStateToDiag(ollama),
    value: ollama.state === "connected" ? `${modelCount} modèle(s)` : undefined,
    detail: ollama.state === "connected" ? `${ollama.latencyMs ?? "?"} ms` : ollama.detail,
    blocking: false, ms: ollama.latencyMs,
  });

  return out;
}
