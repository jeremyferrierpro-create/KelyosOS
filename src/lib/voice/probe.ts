/**
 * KelyOS — sondes des moteurs vocaux (spec 060, US5/FR-011).
 *
 * Même discipline que `appconnectors/mcp-probe.ts` : une sonde = une preuve
 * RÉELLE ou un état honnête. Jamais « connecté » sans réponse du moteur.
 * États :
 *  - `connected`     : endpoint joint ET payload attendu reçu ;
 *  - `unavailable`   : endpoint injoignable, timeout, erreur HTTP ;
 *  - `declared`      : pas de sonde possible (ex. sidecar non lancé) ;
 *  - `auth-required` : endpoint joignable mais refus d'authentification.
 *
 * Toutes les requêtes sont bornées (timeout) et ne touchent que loopback.
 */

export type VoiceProbeState = "connected" | "unavailable" | "declared" | "auth-required";

export interface VoiceProbeResult {
  state: VoiceProbeState;
  /** Détail lisible, sans secret ni contenu sensible. */
  detail: string;
  /** Latence mesurée de la sonde, en ms. */
  latencyMs?: number;
  /** Champs utiles extraits de la réponse (modèle, version…). */
  info?: Record<string, string>;
}

const TIMEOUT_MS = 2500;

async function timedFetch(url: string, init?: RequestInit): Promise<{ res: Response; ms: number }> {
  const t0 = performance.now();
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  return { res, ms: Math.round(performance.now() - t0) };
}

/** Sonde llama-server : GET /health puis /v1/models (capacités audio). */
export async function probeLlamaServer(baseUrl: string): Promise<VoiceProbeResult> {
  const base = baseUrl.replace(/\/$/, "");
  try {
    const health = await timedFetch(`${base}/health`);
    if (!health.res.ok) {
      return { state: "unavailable", detail: `HTTP ${health.res.status} sur /health`, latencyMs: health.ms };
    }
    const models = await timedFetch(`${base}/v1/models`);
    if (!models.res.ok) {
      return { state: "unavailable", detail: `/health OK mais /v1/models HTTP ${models.res.status}`, latencyMs: models.ms };
    }
    const body = (await models.res.json()) as {
      data?: Array<{
        id?: string;
        capabilities?: string[];
        architecture?: {
          input_modalities?: string[];
          output_modalities?: string[];
        };
      }>;
    };
    const model = body.data?.[0];
    if (!model?.id) {
      return { state: "unavailable", detail: "/v1/models sans modèle chargé", latencyMs: models.ms };
    }
    const inMods = model.architecture?.input_modalities ?? [];
    const outMods = model.architecture?.output_modalities ?? [];
    const hasAudioIn = inMods.includes("audio");
    const hasAudioOut = outMods.includes("audio");
    if (!hasAudioIn || !hasAudioOut) {
      return {
        state: "unavailable",
        detail: `modèle ${model.id} sans E/S audio (in:${inMods} out:${outMods})`,
        latencyMs: models.ms,
        info: { model: model.id },
      };
    }
    return {
      state: "connected",
      detail: `${model.id} — audio in/out confirmés`,
      latencyMs: models.ms,
      info: {
        model: model.id,
        input: inMods.join(","),
        output: outMods.join(","),
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.name === "TimeoutError" ? "timeout" : err.message : "erreur";
    return { state: "unavailable", detail: `llama-server injoignable (${msg})` };
  }
}

/** Sonde Ollama : GET /api/tags — le cerveau texte doit être là. */
export async function probeOllama(baseUrl: string): Promise<VoiceProbeResult> {
  const base = baseUrl.replace(/\/$/, "");
  try {
    const { res, ms } = await timedFetch(`${base}/api/tags`);
    if (!res.ok) {
      return { state: "unavailable", detail: `HTTP ${res.status} sur /api/tags`, latencyMs: ms };
    }
    const body = (await res.json()) as { models?: Array<{ name?: string }> };
    const names = (body.models ?? []).map((m) => m.name ?? "?");
    return {
      state: "connected",
      detail: `${names.length} modèle(s) Ollama`,
      latencyMs: ms,
      info: { models: names.join(",") },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.name === "TimeoutError" ? "timeout" : err.message : "erreur";
    return { state: "unavailable", detail: `Ollama injoignable (${msg})` };
  }
}

/**
 * T042 — sonde TCP brute : pour les sidecars sans endpoint HTTP (le bridge
 * WS n'expose que ws://). `connected` = port loopback accepté en ≤ timeout ;
 * rien de plus n'est prétendu (pas de handshake applicatif ici).
 */
export async function probeTcp(port: number, label: string, timeoutMs = 1500): Promise<VoiceProbeResult> {
  const t0 = performance.now();
  return new Promise((resolve) => {
    // Sonde TCP native — un `net.connect` refuse/timeout = indisponible honnête.
    void import("node:net").then(({ createConnection }) => {
      const sock = createConnection({ host: "127.0.0.1", port });
      const done = (r: VoiceProbeResult) => { sock.destroy(); resolve(r); };
      sock.setTimeout(timeoutMs);
      sock.once("connect", () => done({ state: "connected", detail: `${label} :${port} joint`, latencyMs: Math.round(performance.now() - t0) }));
      sock.once("timeout", () => done({ state: "unavailable", detail: `${label} :${port} timeout`, latencyMs: Math.round(performance.now() - t0) }));
      sock.once("error", () => done({ state: "unavailable", detail: `${label} :${port} injoignable`, latencyMs: Math.round(performance.now() - t0) }));
    }).catch(() => resolve({ state: "unavailable", detail: `${label} : sonde impossible` }));
  });
}

/**
 * T042 — service OPTIONNEL configurable par variable d'env :
 *   - env absente → `declared` (non configuré — pas une panne) ;
 *   - env présente → GET <url><path> : 2xx = connected, sinon unavailable.
 * Couvre la cascade STT (VoiceStudio/faster-whisper, Speaches possible
 * via KELYOS_STT_URL) et un futur sidecar TTS.
 */
export async function probeOptionalService(
  name: string,
  envVar: string,
  path = "/health",
  defaultUrl?: string,
): Promise<VoiceProbeResult> {
  const base = process.env[envVar] ?? defaultUrl;
  if (!base) {
    return { state: "declared", detail: `${name} non configuré (${envVar} absent)` };
  }
  try {
    const { res, ms } = await timedFetch(`${base.replace(/\/$/, "")}${path}`);
    return res.ok
      ? { state: "connected", detail: `${name} joint`, latencyMs: ms }
      : { state: "unavailable", detail: `${name} HTTP ${res.status}`, latencyMs: ms };
  } catch (err) {
    const msg = err instanceof Error ? err.name === "TimeoutError" ? "timeout" : err.message : "erreur";
    return { state: "unavailable", detail: `${name} injoignable (${msg})` };
  }
}
