/** KelyOS — Sondes de capacités RÉELLES du client (navigateur). LOT UX-STARTUP.
 *
 * Complète le balayage serveur en vérifiant ce qui n'existe QUE dans le
 * navigateur : WebGPU (LLM local), motorisation vocale, stockage local,
 * connectivité, contexte sécurisé, WebGL. Chaque sonde teste une capacité
 * réellement présente/absente — aucune supposition.
 *
 * 051 (10/11/2026) — la sonde `voice` disait « Capture + synthèse présentes »
 * sans jamais interroger le sidecar TTS : le Boot affichait « Moteur vocal ok »
 * pendant que l'orbe disait « LOCAL INDISPONIBLE ». Désormais la sonde vocale
 * interroge AUSSI le sidecar (`GET /health`, bouclage uniquement) et le dit :
 * `ok` = capture + synthèse + sidecar joignable ; `warn` = navigateur seul ;
 * `unavailable` = rien. Aucune valeur sensible ne transite (booléens + libellé).
 *
 * La fonction `collectClientDiagnostics` est PURE (elle reçoit un environnement
 * injectable) pour rester testable sous Vitest `node`. `readBrowserEnv` fabrique
 * cet environnement depuis le vrai navigateur (exécuté uniquement dans le navigateur). */
import type { Diagnostic } from "./diagnostic";

export interface ClientEnv {
  navigator: {
    gpu?: unknown;
    mediaDevices?: { enumerateDevices?: unknown };
    speechSynthesis?: unknown;
    onLine?: boolean;
  };
  isSecureContext?: boolean;
  hasWebGL?: boolean;
  storage?: { setItem: (k: string, v: string) => void; removeItem: (k: string) => void };
  /** Disponibilité RÉELLE du sidecar TTS local (sonde `GET /health`, bouclage uniquement).
   * Injecté pour rester testable sous node : `true` = WAV local joignable,
   * `false` = sidecar KO (repli navigateur assumé), `undefined` = non sondé. */
  ttsSidecar?: boolean;
  /** Modèles Ollama réellement installés (noms issus de `/api/tags`). */
  ollamaModels?: string[];
}

const CLIENT_IDS = ["webgpu", "voice", "storage", "network", "secure", "webgl"] as const;
export const CLIENT_CHECK_IDS: string[] = [...CLIENT_IDS];
/** Identifiant de la sonde asynchrone de latence (mesure réseau réelle, voir `probeLatency`). */
export const CLIENT_LATENCY_ID = "latency";

function probeWebgpu(env: ClientEnv): Diagnostic {
  const ok = !!env.navigator.gpu;
  return { id: "webgpu", label: "GPU / LLM local", category: "client", status: ok ? "ok" : "unavailable", detail: ok ? "WebGPU disponible" : "WebGPU absent (LLM distant)", blocking: false };
}

function probeVoice(env: ClientEnv): Diagnostic {
  const md = !!env.navigator.mediaDevices?.enumerateDevices;
  const ss = !!env.navigator.speechSynthesis;
  const sidecar = env.ttsSidecar;
  // 051 — le Boot disait « Moteur vocal ok » pendant que l'orbe disait
  // « LOCAL INDISPONIBLE » : désormais la voix LOCALE (sidecar) est sondée.
  if (md && ss && sidecar === true) {
    const n = env.ollamaModels?.length ?? 0;
    return { id: "voice", label: "Voix locale", category: "client", status: "ok", detail: `Capture + synthèse + sidecar TTS${n > 0 ? ` · Ollama ${n} modèle(s)` : ""}`, blocking: false };
  }
  if (md && ss && sidecar === false) {
    return { id: "voice", label: "Voix locale", category: "client", status: "warn", detail: "Navigateur seul — sidecar TTS injoignable (repli assumé)", blocking: false };
  }
  if (md && ss) {
    return { id: "voice", label: "Voix locale", category: "client", status: "warn", detail: "Capture + synthèse présentes — sidecar non sondé", blocking: false };
  }
  if (md || ss) return { id: "voice", label: "Voix locale", category: "client", status: "warn", detail: "Partiel", blocking: false };
  return { id: "voice", label: "Voix locale", category: "client", status: "unavailable", detail: "Non disponible", blocking: false };
}

function probeStorage(env: ClientEnv): Diagnostic {
  try {
    if (!env.storage) throw new Error("no-storage");
    const k = "__kelyos_probe__";
    env.storage.setItem(k, "1");
    env.storage.removeItem(k);
    return { id: "storage", label: "Stockage local", category: "client", status: "ok", detail: "Écriture vérifiée", blocking: false };
  } catch {
    return { id: "storage", label: "Stockage local", category: "client", status: "fail", detail: "Indisponible (navigation privée ?)", blocking: false };
  }
}

function probeNetwork(env: ClientEnv): Diagnostic {
  const on = env.navigator.onLine !== false;
  return { id: "network", label: "Réseau", category: "client", status: on ? "ok" : "warn", detail: on ? "En ligne" : "Hors-ligne", blocking: false };
}

function probeSecure(env: ClientEnv): Diagnostic {
  const ok = env.isSecureContext !== false;
  return { id: "secure", label: "Contexte sécurisé", category: "client", status: ok ? "ok" : "warn", detail: ok ? "HTTPS / localhost" : "Non sécurisé", blocking: false };
}

function probeWebgl(env: ClientEnv): Diagnostic {
  const ok = !!env.hasWebGL;
  return { id: "webgl", label: "Rendu WebGL", category: "client", status: ok ? "ok" : "unavailable", detail: ok ? "Accéléré" : "Logiciel", blocking: false };
}

/** Réduit un environnement (réel ou injecté) en diagnostics client. */
export function collectClientDiagnostics(env: ClientEnv): Diagnostic[] {
  return [
    probeWebgpu(env),
    probeVoice(env),
    probeStorage(env),
    probeNetwork(env),
    probeSecure(env),
    probeWebgl(env),
  ];
}

/** Fabrique l'environnement depuis le vrai navigateur. Appelé côté client uniquement. */
export function readBrowserEnv(): ClientEnv {
  let hasWebGL = false;
  try {
    const canvas = document.createElement("canvas");
    hasWebGL = !!(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    hasWebGL = false;
  }
  return {
    navigator: navigator as unknown as ClientEnv["navigator"],
    isSecureContext: typeof window !== "undefined" ? window.isSecureContext : false,
    hasWebGL,
    storage: typeof localStorage !== "undefined" ? localStorage : undefined,
    // Sonde synchrone : le sidecar est interrogé en ASYNC par `probeTtsSidecar`
    // (Boot) — ici on ne prétend pas le connaître (undefined = non sondé).
    ttsSidecar: undefined,
    ollamaModels: undefined,
  };
}

/**
 * 051 — sonde ASYNC du sidecar TTS + inventaire Ollama (vraies valeurs, bouclage
 * uniquement). Le Boot l'appelle après les sondes synchrones et fusionne le
 * résultat dans la tuile `voice` (upsert). Aucun secret ne transite : booléens
 * + compteurs + noms de modèles (déjà publics via `/api/tags`).
 */
export interface TtsOllamaProbe {
  ttsSidecar: boolean;
  /** Speaches (STT faster-whisper + TTS Kokoro) joignable sur :8000. */
  voiceService: boolean;
  ollamaModels: string[];
}

export async function probeTtsSidecar(
  fetchImpl: (url: string, init?: RequestInit) => Promise<{ ok: boolean } & { json?: () => Promise<unknown> }> = (u, i) => fetch(u, i) as Promise<{ ok: boolean } & { json?: () => Promise<unknown> }>,
  ttsBase = "http://127.0.0.1:8765",
  ollamaBase = "http://127.0.0.1:11434",
  voiceBase = "http://127.0.0.1:8000",
): Promise<TtsOllamaProbe> {
  let ttsSidecar = false;
  try {
    const res = await fetchImpl(`${ttsBase}/health`, { method: "GET" });
    ttsSidecar = res.ok;
  } catch {
    ttsSidecar = false;
  }
  let voiceService = false;
  try {
    const res = await fetchImpl(`${voiceBase}/health`, { method: "GET" });
    voiceService = res.ok;
  } catch {
    voiceService = false;
  }
  let ollamaModels: string[] = [];
  try {
    const res = await fetchImpl(`${ollamaBase}/api/tags`, { method: "GET" });
    if (res.ok && res.json) {
      const body = (await res.json().catch(() => null)) as { models?: Array<{ name?: string }> } | null;
      const names = (body?.models ?? []).map((m) => m?.name).filter((n): n is string => typeof n === "string" && n.length > 0);
      ollamaModels = names;
    }
  } catch {
    ollamaModels = [];
  }
  return { ttsSidecar, voiceService, ollamaModels };
}

/** Dépendances injectables de la sonde de latence (testable sous node, sans réseau). */
export interface LatencyDeps {
  fetchImpl: (url: string) => Promise<{ ok: boolean }>;
  now: () => number;
}

/**
 * Mesure RÉELLE l'aller-retour réseau vers un endpoint de service (par défaut la
 * santé runtime). Aucun seuil simulé : le nombre de millisecondes est celui observé.
 * Sous le seuil de confort (800 ms) → ok ; au-delà ou réponse dégradée → warn ;
 * endpoint injoignable → fail.
 */
export async function probeLatency(deps: LatencyDeps, url = "/api/runtime/health"): Promise<Diagnostic> {
  const t0 = deps.now();
  try {
    const res = await deps.fetchImpl(url);
    const ms = Math.max(0, Math.round(deps.now() - t0));
    const status: Diagnostic["status"] = res.ok ? (ms <= 800 ? "ok" : "warn") : "warn";
    return {
      id: CLIENT_LATENCY_ID, label: "Latence réseau", category: "client", status,
      value: `${ms} ms`, detail: res.ok ? "Aller-retour serveur mesuré" : "Réponse serveur dégradée",
      blocking: false, ms,
    };
  } catch {
    return { id: CLIENT_LATENCY_ID, label: "Latence réseau", category: "client", status: "fail", detail: "Serveur injoignable", blocking: false };
  }
}
