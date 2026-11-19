/**
 * Spec 060 / T040 — adaptateur runtime du budget VRAM.
 *
 * Exécute la politique pure (`vram-budget.ts`) sur les vraies surfaces :
 *   - Ollama `/api/ps` (modèles chargés + VRAM par modèle),
 *   - `/api/generate` avec `keep_alive` (chargement résident / décharge),
 *   - `nvidia-smi` (mesure VRAM — `parseNvidiaSmi` réutilisé du POST).
 *
 * Honnêteté (FR-010/011) : Ollama absent → `unavailable` ; nvidia-smi absent
 * → repli sur estimations, jamais de mesure inventée. Chaque action est
 * journalisable par l'appelant ; ce module ne prétend pas à l'audit.
 */
import { execFile } from "node:child_process";
import { parseNvidiaSmi } from "@/lib/boot/system-probe";
import { getDb, isDatabaseConfigured, settings } from "@/lib/db";
import {
  applyModelOverrides,
  resolveRoleModels,
  type RoleModelEntry,
} from "./model-roles";
import {
  VRAM_ROLE_POLICY,
  assessVram,
  keepAlivePayload,
  type LoadedModel,
  type VramAssessment,
  type VramRole,
  type VramRolePolicy,
} from "./vram-budget";

const OLLAMA_URL = process.env.OLLAMA_URL ?? "http://127.0.0.1:11434";
const GPU_TOTAL_MIB = 5120; // Quadro P2000 — budget matériel documenté

type FetchLike = typeof fetch;

export interface VramRuntimeDeps {
  fetchImpl?: FetchLike;
  /** Injection pour les tests — sinon execFile nvidia-smi. */
  nvidiaSmi?: () => Promise<string | null>;
  policies?: Record<VramRole, VramRolePolicy>;
}

async function defaultNvidiaSmi(): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      "nvidia-smi",
      ["--query-gpu=memory.used,memory.total", "--format=csv,noheader,nounits"],
      { timeout: 4000, windowsHide: true },
      (err, stdout) => resolve(err ? null : stdout),
    );
  });
}

interface PsModel {
  name?: string;
  model?: string;
  size_vram?: number;
}

/** Modèles actuellement résidents dans la VRAM Ollama. */
export async function listLoadedModels(fetchImpl: FetchLike = fetch): Promise<LoadedModel[] | null> {
  try {
    const res = await fetchImpl(`${OLLAMA_URL}/api/ps`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const body = (await res.json()) as { models?: PsModel[] };
    return (body.models ?? [])
      .map((m) => ({ name: m.name ?? m.model ?? "", sizeVramBytes: m.size_vram }))
      .filter((m) => m.name.length > 0);
  } catch {
    return null;
  }
}

async function gpuSample(nvidiaSmi: () => Promise<string | null>) {
  const csv = await nvidiaSmi();
  if (!csv) return { usedMiB: null as number | null, totalMiB: GPU_TOTAL_MIB };
  const g = parseNvidiaSmi(csv);
  // parseNvidiaSmi attend 4 colonnes ; ici on n'en demande que 2 → parse manuel.
  if (g) return { usedMiB: g.usedMiB, totalMiB: g.totalMiB };
  const m = csv.trim().split(",").map((s) => parseInt(s.trim(), 10));
  if (m.length >= 2 && Number.isFinite(m[0]) && Number.isFinite(m[1])) {
    return { usedMiB: m[0], totalMiB: m[1] };
  }
  return { usedMiB: null as number | null, totalMiB: GPU_TOTAL_MIB };
}

/**
 * Mesure + décision : état VRAM courant et ordre d'éviction.
 * `requestedRole` optionnel → évalue un chargement à venir (ex. `code`).
 */
export async function assessVramRuntime(
  opts: { requestedRole?: VramRole } = {},
  deps: VramRuntimeDeps = {},
): Promise<VramAssessment & { ollama: "connected" | "unavailable" }> {
  const doFetch = deps.fetchImpl ?? fetch;
  const policies = deps.policies ?? VRAM_ROLE_POLICY;
  const [loaded, gpu] = await Promise.all([
    listLoadedModels(doFetch),
    gpuSample(deps.nvidiaSmi ?? defaultNvidiaSmi),
  ]);
  const assessment = assessVram({
    loaded: loaded ?? [],
    measuredUsedMiB: gpu.usedMiB,
    gpuTotalMiB: gpu.totalMiB,
    requestedModel: opts.requestedRole ? policies[opts.requestedRole].model : null,
    requestedRole: opts.requestedRole,
    policies,
  });
  if (loaded === null) {
    assessment.reason = `Ollama injoignable — ${assessment.reason}`;
  }
  return { ...assessment, ollama: loaded === null ? "unavailable" : "connected" };
}

/**
 * Charge (ou décharge si keep_alive=0) un modèle Ollama selon sa politique.
 * Retourne l'état HTTP — l'appelant journalise ; jamais de faux succès.
 */
export async function setModelKeepAlive(
  role: VramRole,
  keepAliveOverride?: number,
  deps: VramRuntimeDeps = {},
): Promise<{ ok: boolean; status: number; detail: string }> {
  const doFetch = deps.fetchImpl ?? fetch;
  const policy = (deps.policies ?? VRAM_ROLE_POLICY)[role];
  if (!policy.model) return { ok: false, status: 400, detail: `rôle ${role} hors Ollama (llama-server)` };
  const keepAlive = keepAliveOverride ?? policy.keepAliveSec;
  try {
    const res = await doFetch(`${OLLAMA_URL}/api/generate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: policy.model,
        keep_alive: keepAlive,
        ...(policy.cpuOnly ? { options: { num_gpu: 0 } } : {}),
      }),
      signal: AbortSignal.timeout(30_000),
    });
    return res.ok
      ? { ok: true, status: res.status, detail: `${policy.model} keep_alive=${keepAlive}` }
      : { ok: false, status: res.status, detail: `Ollama HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, status: 0, detail: `Ollama injoignable : ${e instanceof Error ? e.message : "?"}` };
  }
}

/**
 * Éviction ordonnée : décharge chaque modèle à la demande listé par
 * `assessVram` (keep_alive:0). Les résidents ne sont JAMAIS dans la liste —
 * la politique les exclut structurellement.
 */
export async function evictOnDemandModels(
  names: string[],
  deps: VramRuntimeDeps = {},
): Promise<Array<{ name: string; ok: boolean; status: number }>> {
  const doFetch = deps.fetchImpl ?? fetch;
  const out: Array<{ name: string; ok: boolean; status: number }> = [];
  for (const name of names) {
    try {
      const res = await doFetch(`${OLLAMA_URL}/api/generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: name, keep_alive: 0 }),
        signal: AbortSignal.timeout(15_000),
      });
      out.push({ name, ok: res.ok, status: res.status });
    } catch {
      out.push({ name, ok: false, status: 0 });
    }
  }
  return out;
}

/** Applique la politique au démarrage : résidents keep_alive=-1 (memory en CPU). */
export async function applyResidentPolicy(deps: VramRuntimeDeps = {}): Promise<Array<{ role: VramRole; ok: boolean; detail: string }>> {
  const out: Array<{ role: VramRole; ok: boolean; detail: string }> = [];
  for (const role of ["brain", "memory"] as const) {
    const r = await setModelKeepAlive(role, undefined, deps);
    out.push({ role, ok: r.ok, detail: r.detail });
  }
  return out;
}

/** keepAlivePayload ré-exporté pour les appelants qui construisent des requêtes. */
export { keepAlivePayload };

/**
 * T041 — politique VRAM effective : `VRAM_ROLE_POLICY` + réglages
 * `voice.model.*` validés contre le catalogue Ollama MESURÉ. Ollama ou la
 * base injoignable → politique par défaut (jamais de blocage, jamais de
 * modèle inventé).
 */
export async function loadEffectivePolicies(
  deps: VramRuntimeDeps = {},
): Promise<{ policies: Record<VramRole, VramRolePolicy>; entries: RoleModelEntry[] }> {
  const doFetch = deps.fetchImpl ?? fetch;
  const base = deps.policies ?? VRAM_ROLE_POLICY;
  let rows: Array<{ key: string; value: string }> = [];
  if (isDatabaseConfigured()) {
    try {
      const dbRows = await getDb()
        .select({ key: settings.key, value: settings.value, encrypted: settings.isEncrypted })
        .from(settings);
      rows = dbRows.filter((r) => !r.encrypted && r.value).map((r) => ({ key: r.key, value: r.value as string }));
    } catch {
      rows = [];
    }
  }
  let available = new Set<string>();
  try {
    const res = await doFetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(3000) });
    if (res.ok) {
      const body = (await res.json()) as { models?: Array<{ name?: string }> };
      available = new Set((body.models ?? []).map((m) => m.name ?? "").filter(Boolean));
    }
  } catch { /* catalogue indisponible → seuls les défauts passent */ }
  const entries = resolveRoleModels(rows, available, {
    brain: base.brain.model ?? "qwen3:1.7b",
    memory: base.memory.model ?? "nomic-embed-text",
    code: base.code.model ?? "qwen2.5-coder:3b",
  });
  return { policies: applyModelOverrides(base as unknown as Record<string, VramRolePolicy>, entries) as Record<VramRole, VramRolePolicy>, entries };
}
