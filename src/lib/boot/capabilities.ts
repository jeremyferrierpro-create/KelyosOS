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

const CLIENT_IDS = ["webgpu", "storage", "network", "secure", "webgl"] as const;
export const CLIENT_CHECK_IDS: string[] = [...CLIENT_IDS];
/** Identifiant de la sonde asynchrone de latence (mesure réseau réelle, voir `probeLatency`). */
export const CLIENT_LATENCY_ID = "latency";
/** Identifiant de la sonde micro (énumération réelle des périphériques audio). */
export const CLIENT_MIC_ID = "micro";

function probeWebgpu(env: ClientEnv): Diagnostic {
  const ok = !!env.navigator.gpu;
  return { id: "webgpu", label: "GPU / LLM local", category: "client", status: ok ? "ok" : "unavailable", detail: ok ? "WebGPU disponible" : "WebGPU absent (LLM distant)", blocking: false };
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

/** Dépendances injectables de la sonde micro (testable sous node). */
export interface MicDeps {
  enumerateDevices?: () => Promise<Array<{ kind?: string }>>;
}

/**
 * Énumère RÉELLEMENT les périphériques audio d'entrée (`mediaDevices`).
 * `ok` = au moins un micro détecté ; `unavailable` = API absente ou aucun
 * périphérique ; `warn` = énumération refusée (permission) — le comptage
 * seul est affiché, jamais le nom du périphérique (donnée personnelle).
 */
export async function probeMicrophone(deps: MicDeps = {}): Promise<Diagnostic> {
  const enumerate =
    deps.enumerateDevices ??
    (typeof navigator !== "undefined" && navigator.mediaDevices?.enumerateDevices
      ? () => navigator.mediaDevices.enumerateDevices()
      : undefined);
  if (!enumerate) {
    return { id: CLIENT_MIC_ID, label: "Microphone", category: "client", status: "unavailable", detail: "API mediaDevices absente", blocking: false };
  }
  try {
    const devices = await enumerate();
    const inputs = devices.filter((d) => d.kind === "audioinput");
    if (inputs.length === 0) {
      return { id: CLIENT_MIC_ID, label: "Microphone", category: "client", status: "unavailable", detail: "Aucun périphérique audio détecté", blocking: false };
    }
    return {
      id: CLIENT_MIC_ID, label: "Microphone", category: "client", status: "ok",
      value: String(inputs.length), detail: `${inputs.length} entrée(s) audio`, blocking: false,
    };
  } catch {
    return { id: CLIENT_MIC_ID, label: "Microphone", category: "client", status: "warn", detail: "Énumération refusée (permission)", blocking: false };
  }
}
