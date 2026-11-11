/* eslint-disable @next/next/no-img-element */
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { useOS } from "@/store/useOS";
import { asset, IS_STATIC } from "@/lib/env";
import {
  upsertDiagnostic,
  progressOf,
  blockingFailures,
  overallStatus,
  summarize,
  type Diagnostic,
  type DiagnosticFrame,
  type DiagStatus,
} from "@/lib/boot/diagnostic";
import {
  collectClientDiagnostics,
  readBrowserEnv,
  probeLatency,
  probeTtsSidecar,
  CLIENT_CHECK_IDS,
  CLIENT_LATENCY_ID,
} from "@/lib/boot/capabilities";

/** Préfixe des identifiants de point de contrôle par moteur dans le flux serveur. */
const ENGINE_PREFIX = "engine:";
const isEngineId = (id: string) => id.startsWith(ENGINE_PREFIX);

/** Ordre attendu des vérifications serveur « systèmes » (miroir de la route). */
const SERVER_ORDER = [
  "runtime", "auth", "demo", "database", "schema", "migrations", "dwwm",
  "engines", "skills", "catalogue", "version",
];
const SERVER_LABELS: Record<string, string> = {
  runtime: "Noyau KelyOS", auth: "Authentification", demo: "Session démo",
  database: "Base de données", schema: "Schéma", migrations: "Migrations",
  dwwm: "Référentiel DWWM", engines: "Moteurs (catalogue)", skills: "Skills (inventaire)",
  catalogue: "Intégrité catalogue", version: "Version",
};
const CLIENT_LABELS: Record<string, string> = {
  webgpu: "GPU / LLM local", voice: "Moteur vocal", storage: "Stockage local",
  network: "Réseau", secure: "Contexte sécurisé", webgl: "Rendu WebGL",
  latency: "Latence réseau",
};

const STATUS_STYLE: Record<DiagStatus, { color: string; glow: string; glyph: string }> = {
  ok: { color: "var(--good)", glow: "rgba(52,211,153,0.55)", glyph: "✓" },
  warn: { color: "var(--warn)", glow: "rgba(251,191,36,0.55)", glyph: "!" },
  fail: { color: "var(--bad)", glow: "rgba(251,113,133,0.6)", glyph: "✕" },
  unavailable: { color: "var(--text-3)", glow: "rgba(139,147,167,0.35)", glyph: "–" },
};

type Phase = "scanning" | "ready" | "failed";

const R = 54;
const CIRC = 2 * Math.PI * R;

export default function Boot() {
  const setBooted = useOS((s) => s.setBooted);
  const settingsReduce = useOS((s) => s.settings.reduceMotion);
  const systemReduce = useReducedMotion();
  const reduce = systemReduce === true || settingsReduce;

  const [results, setResults] = useState<Diagnostic[]>([]);
  const [serverIds, setServerIds] = useState<string[]>(IS_STATIC ? [] : SERVER_ORDER);
  const [serverDone, setServerDone] = useState(IS_STATIC);
  const [clientDone, setClientDone] = useState(false);
  const [phase, setPhase] = useState<Phase>("scanning");
  const [runId, setRunId] = useState(0);
  const startedRef = useRef(-1);
  // 051 — ancre temporelle du balayage : le Boot reste lisible au minimum
  // BOOT_MIN_MS même quand le scan est instantané (cache chaud).
  const bootT0 = useRef<number>(Date.now());

  const clientIds = useMemo(() => [...CLIENT_CHECK_IDS, CLIENT_LATENCY_ID], []);
  const expected = serverIds.length + clientIds.length;
  const progress = progressOf(results, expected);
  const byId = useMemo(() => new Map(results.map((r) => [r.id, r])), [results]);
  const summary = summarize(results);
  const overall = overallStatus(results);

  // Partition : points de contrôle « systèmes » vs « moteurs du catalogue ».
  const systemServerIds = useMemo(() => serverIds.filter((id) => !isEngineId(id)), [serverIds]);
  const engineServerIds = useMemo(() => serverIds.filter(isEngineId), [serverIds]);
  const engineResults = useMemo(() => results.filter((r) => r.category === "engine"), [results]);
  const engineOk = engineResults.filter((r) => r.status === "ok").length;
  const systemSlots = [...systemServerIds, ...clientIds];

  // ── Sonde le flux NDJSON du moteur serveur (vérifications réelles) ──
  useEffect(() => {
    if (IS_STATIC) return;
    const ac = new AbortController();
    (async () => {
      try {
        const res = await fetch("/api/runtime/diagnostic", { cache: "no-store", signal: ac.signal });
        if (!res.body) throw new Error("no-body");
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line) continue;
            let frame: DiagnosticFrame;
            try {
              frame = JSON.parse(line);
            } catch {
              continue;
            }
            if (frame.t === "plan") setServerIds(frame.ids);
            else if (frame.t === "check") setResults((prev) => upsertDiagnostic(prev, frame.check));
            else if (frame.t === "done") setServerDone(true);
          }
        }
        setServerDone(true);
      } catch {
        setServerDone(true);
      }
    })();
    return () => ac.abort();
  }, [runId]);

  // ── Sondes de capacités RÉELLES du navigateur + latence réseau mesurée ──
  // 051 — la tuile `voice` disait « Moteur vocal ok » (capture+synthèse) pendant
  // que l'orbe disait « LOCAL INDISPONIBLE » : on sonde AUSSI le sidecar TTS
  // (`GET /health`, bouclage) et l'inventaire Ollama (`/api/tags`), puis on
  // fusionne dans la même tuile (upsert) — une seule vérité, pas deux.
  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const diags = collectClientDiagnostics(readBrowserEnv());
        if (!cancelled) setResults((prev) => diags.reduce((acc, d) => upsertDiagnostic(acc, d), prev));
      } catch {
        /* sondes individuelles tolérantes */
      }
      if (!IS_STATIC && !cancelled) {
        try {
          const probe = await probeTtsSidecar();
          if (!cancelled) {
            const md = !!navigator.mediaDevices?.enumerateDevices;
            const ss = !!("speechSynthesis" in window);
            // Chaîne vocale : Speaches (STT+TTS locaux) prioritaire, sidecar NeuTTS en repli.
            const localVoice = probe.voiceService || probe.ttsSidecar;
            const ok = md && ss && localVoice;
            const engine = probe.voiceService ? "Speaches (STT+TTS)" : probe.ttsSidecar ? "sidecar NeuTTS" : "";
            const detail = ok
              ? `Capture + synthèse + ${engine}${probe.ollamaModels.length > 0 ? ` · Ollama ${probe.ollamaModels.length} modèle(s) : ${probe.ollamaModels.join(", ")}` : " · Ollama 0 modèle"}`
              : localVoice
                ? `${engine} joignable — navigateur partiel`
                : "Navigateur seul — services vocaux locaux injoignables (repli assumé)";
            setResults((prev) =>
              upsertDiagnostic(prev, {
                id: "voice",
                label: "Voix locale",
                category: "client",
                status: ok ? "ok" : md && ss ? "warn" : "unavailable",
                detail,
                blocking: false,
              }),
            );
          }
        } catch {
          /* sonde tolérante : la tuile synchrone reste */
        }
        const lat = await probeLatency({
          fetchImpl: (u) => fetch(u, { cache: "no-store" }),
          now: () => performance.now(),
        });
        if (!cancelled) setResults((prev) => upsertDiagnostic(prev, lat));
      }
      if (!cancelled) setClientDone(true);
    }, IS_STATIC ? 0 : 350);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [runId]);

  // ── Décision de phase, fondée UNIQUEMENT sur l'achèvement réel + états réels ──
  useEffect(() => {
    if (!serverDone || !clientDone) return;
    if (blockingFailures(results).length > 0 || (serverIds.length > 0 && !byId.has("runtime"))) {
      setPhase("failed");
    } else {
      setPhase("ready");
    }
  }, [serverDone, clientDone, results, serverIds, byId]);

  // ── Poignée de main vers le bureau (une seule fois) ──
  // 051 — durée minimale d'affichage du Boot : le balayage peut finir en
  // < 1 s (cache chaud) et l'opérateur n'a pas le temps de lire les tuiles.
  // On retient l'écran BOOT_MIN_MS après le DÉBUT du scan, sans jamais
  // avancer la poignée de main (le bureau n'arrive ni plus tôt ni plus tard
  // que la somme scan + lecture).
  useEffect(() => {
    if (phase !== "ready") return;
    if (startedRef.current === runId) return;
    startedRef.current = runId;
    const BOOT_MIN_MS = 3000;
    const elapsed = Date.now() - bootT0.current;
    const wait = reduce ? 0 : Math.max(1100, BOOT_MIN_MS - Math.max(0, elapsed));
    const t = setTimeout(() => {
      setBooted(true);
      // Lancement automatique de la voix apres le boot (scan systeme termine).
      useOS.getState().setVoiceMode(true);
    }, wait);
    return () => clearTimeout(t);
  }, [phase, reduce, setBooted, runId]);

  const retry = useCallback(() => {
    setResults([]);
    setServerDone(IS_STATIC);
    setServerIds(IS_STATIC ? [] : SERVER_ORDER);
    setClientDone(false);
    setPhase("scanning");
    bootT0.current = Date.now();
    setRunId((n) => n + 1);
  }, []);

  const headline =
    phase === "failed"
      ? "DÉMARRAGE BLOQUÉ"
      : phase === "ready"
        ? overall === "ok"
          ? "TOUS LES SYSTÈMES SONT OPÉRATIONNELS"
          : "PRÊT — AVEC VÉRIFICATIONS RÉELLES"
        : "MOTEUR D'INTÉGRITÉ — BALAYAGE EN COURS";

  const headlineColor =
    phase === "failed" ? "var(--bad)" : phase === "ready" ? (overall === "ok" ? "var(--good)" : "var(--warn)") : "var(--accent-2)";

  const renderCell = (id: string, compact: boolean) => {
    const r = byId.get(id);
    // 051 — le Boot reflète les VRAIES valeurs : la tuile moteur affiche
    // `maturité · validation` (ex. PROVEN · PROVEN-LIVE, IMPLEMENTED · CONTRACT-PROVEN)
    // et la tuile voix affiche sidecar + modèles Ollama (voir sonde capabilities).
    const label = SERVER_LABELS[id] ?? CLIENT_LABELS[id] ?? (isEngineId(id) ? id.slice(ENGINE_PREFIX.length) : id);
    const style = r ? STATUS_STYLE[r.status] : null;
    const color = style ? style.color : "var(--accent-2)";
    const glyph = style ? style.glyph : "◌";
    const sub = r
      ? isEngineId(id)
        ? `${r.value ?? "?"} · ${(r.detail || "").split(" · ")[0] || r.status}`
        : (r.value ? `${r.value} — ${r.detail ?? r.status}` : r.detail || r.status)
      : "scan…";
    return (
      <div
        key={id}
        className={`flex items-center gap-2 rounded-xl border ${compact ? "px-2 py-1.5" : "px-2.5 py-2"} ${!r && !reduce ? "animate-pulse-soft" : ""} ${r && !reduce ? "fx-node" : ""}`}
        style={{ borderColor: r ? style!.glow : "var(--line)", background: "rgba(255,255,255,0.02)" }}
        role="listitem"
        title={r ? `${label} — ${r.value ?? ""} ${r.detail ?? ""} (${r.status})`.trim() : `${label} — scan…`}
        data-testid={`boot-cell-${id}`}
      >
        <span aria-hidden="true" className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-bold" style={{ color, border: `1px solid ${color}` }}>
          {glyph}
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-text1 ${compact ? "text-[11px]" : "text-[12px]"}`}>{label}</span>
          <span className="block truncate text-[10px] text-text3">
            {sub}
          </span>
        </span>
      </div>
    );
  };

  return (
    <motion.div
      className="fixed inset-0 z-[200] overflow-y-auto bg-bg0"
      exit={{ opacity: 0, scale: reduce ? 1 : 1.06 }}
      transition={{ duration: reduce ? 0 : 0.7 }}
    >
      {/* Fond cinématique : grille animée + halo + radar */}
      {!reduce && <div className="fx-grid pointer-events-none fixed inset-0 opacity-60" />}
      <div className="pointer-events-none fixed left-1/2 top-1/2 h-[42rem] w-[42rem] -translate-x-1/2 -translate-y-1/2 rounded-full blur-[120px]" style={{ background: "#7c6cff1f" }} />
      {!reduce && (
        <div className="pointer-events-none fixed left-1/2 top-1/2 h-[34rem] w-[34rem] -translate-x-1/2 -translate-y-1/2">
          <div className="fx-radar absolute inset-0 rounded-full opacity-70" />
        </div>
      )}
      {phase === "ready" && !reduce && (
        <div className="fx-shock pointer-events-none fixed left-1/2 top-1/2 h-[28rem] w-[28rem] rounded-full border-2" style={{ borderColor: "var(--good)" }} />
      )}

      <div className="relative mx-auto flex min-h-full w-full max-w-4xl flex-col items-center justify-center gap-6 px-6 py-10">
        {/* Logo + orbite */}
        <div className="relative grid h-28 w-28 place-items-center">
          {!reduce && (
            <div className="fx-orbit absolute inset-0">
              <span className="absolute left-1/2 top-0 h-2 w-2 -translate-x-1/2 rounded-full" style={{ background: "var(--accent-2)", boxShadow: "0 0 12px var(--accent-2)" }} />
            </div>
          )}
          <div className={`relative grid h-24 w-24 place-items-center overflow-hidden rounded-[26px] ${reduce ? "" : "fx-glow"}`} style={{ boxShadow: "0 0 60px #7c6cff66" }}>
            <img src={asset("/logo.png")} alt="Kelyos" className="h-full w-full object-contain" draggable={false} />
          </div>
        </div>

        <div className="text-center">
          <h1 className="accent-text text-4xl font-bold tracking-[0.3em]">KELYOS</h1>
          <p className="mt-1 text-xs uppercase tracking-[0.35em] text-text3">Integrity Engine</p>
        </div>

        {/* Anneau de progression RÉELLE */}
        <div className="relative h-36 w-36">
          <svg viewBox="0 0 128 128" className="h-full w-full -rotate-90">
            <circle cx="64" cy="64" r={R} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="6" />
            <circle
              cx="64" cy="64" r={R} fill="none" stroke="url(#kgrad)" strokeWidth="6" strokeLinecap="round"
              strokeDasharray={CIRC}
              strokeDashoffset={CIRC * (1 - progress / 100)}
              style={{ transition: reduce ? "none" : "stroke-dashoffset 0.45s ease" }}
            />
            <defs>
              <linearGradient id="kgrad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#7c6cff" />
                <stop offset="100%" stopColor="#22d3ee" />
              </linearGradient>
            </defs>
          </svg>
          <div className="absolute inset-0 grid place-items-center">
            <div className="text-center">
              <div className="text-2xl font-semibold tabular-nums">{summary.total}/{expected}</div>
              <div className="text-[10px] uppercase tracking-widest text-text3">{progress}%</div>
            </div>
          </div>
        </div>

        {/* Section 1 — Systèmes (infra / données / intelligence / client) */}
        <div className="w-full">
          <p className="mb-2 text-[10px] uppercase tracking-[0.3em] text-text3">Systèmes</p>
          <div className="grid w-full grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
            {systemSlots.map((id) => renderCell(id, false))}
          </div>
        </div>

        {/* Section 2 — Balayage 100 % du catalogue des moteurs */}
        {engineServerIds.length > 0 && (
          <div className="w-full">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-[10px] uppercase tracking-[0.3em] text-text3">Moteurs du catalogue</p>
              <p className="text-[10px] tabular-nums text-text2">
                {engineResults.length}/{engineServerIds.length} balayés · {engineOk} opérationnels
              </p>
            </div>
            <div className="grid w-full grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {engineServerIds.map((id) => renderCell(id, true))}
            </div>
          </div>
        )}

        {/* Bandeau de statut (accessible, live) */}
        <div className="text-center" role="status" aria-live="polite">
          <p className="text-sm font-semibold tracking-wide" style={{ color: headlineColor }}>
            {headline}
          </p>
          {phase === "ready" && (
            <p className="mt-1 text-xs text-text3">
              {summary.ok} opérationnel(s)
              {summary.warn > 0 && ` · ${summary.warn} avertissement(s)`}
              {summary.unavailable > 0 && ` · ${summary.unavailable} non disponible(s)`}
              {summary.fail > 0 && ` · ${summary.fail} échec(s)`}
            </p>
          )}
          {phase === "failed" && (
            <div className="mt-3">
              <p className="text-xs text-text3">
                Le noyau KelyOS n&apos;a pas répondu. Relancez le lanceur ou vérifiez le serveur.
              </p>
              <button
                type="button"
                onClick={retry}
                className="mt-3 rounded-lg border border-white/15 px-4 py-1.5 text-sm text-text1 hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-accent"
              >
                Réessayer
              </button>
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}
