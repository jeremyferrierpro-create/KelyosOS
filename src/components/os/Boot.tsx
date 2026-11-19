/* eslint-disable @next/next/no-img-element */
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { useOS } from "@/store/useOS";
import { asset, IS_STATIC } from "@/lib/env";
import {
  upsertDiagnostic,
  progressOf,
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
  probeMicrophone,
  CLIENT_CHECK_IDS,
  CLIENT_LATENCY_ID,
  CLIENT_MIC_ID,
} from "@/lib/boot/capabilities";

/** Préfixe des identifiants de point de contrôle par moteur dans le flux serveur. */
const ENGINE_PREFIX = "engine:";
const isEngineId = (id: string) => id.startsWith(ENGINE_PREFIX);

/** Ordre attendu des vérifications serveur « systèmes » (miroir de la route). */
const SERVER_ORDER = [
  "runtime", "sys:os", "sys:cpu", "sys:ram", "sys:vram",
  "auth", "demo", "database", "schema", "migrations", "dwwm",
  "svc:llama", "svc:bridge", "svc:ollama",
  "engines", "skills", "catalogue", "version",
];
const SERVER_LABELS: Record<string, string> = {
  runtime: "Noyau KelyOS", auth: "Authentification", demo: "Session démo",
  database: "Base de données", schema: "Schéma", migrations: "Migrations",
  dwwm: "Référentiel DWWM", engines: "Moteurs (catalogue)", skills: "Skills (inventaire)",
  catalogue: "Intégrité catalogue", version: "Version",
  "sys:os": "Système d'exploitation", "sys:cpu": "Processeur",
  "sys:ram": "Mémoire vive", "sys:vram": "VRAM GPU",
  "svc:llama": "Moteur vocal LFM3", "svc:bridge": "Bridge vocal WebSocket",
  "svc:ollama": "Cerveau texte Ollama",
};
const CLIENT_LABELS: Record<string, string> = {
  webgpu: "GPU / LLM local", storage: "Stockage local",
  network: "Réseau", secure: "Contexte sécurisé", webgl: "Rendu WebGL",
  latency: "Latence réseau", micro: "Microphone",
};

const STATUS_STYLE: Record<DiagStatus, { color: string; glow: string; glyph: string }> = {
  ok: { color: "var(--good)", glow: "rgba(52,211,153,0.55)", glyph: "✓" },
  warn: { color: "var(--warn)", glow: "rgba(251,191,36,0.55)", glyph: "!" },
  fail: { color: "var(--bad)", glow: "rgba(251,113,133,0.6)", glyph: "✕" },
  unavailable: { color: "var(--text-3)", glow: "rgba(139,147,167,0.35)", glyph: "–" },
};

type Phase = "scanning" | "ready";

/** Sections du POST — ordre d'affichage, cartes par famille. */
interface BootSection {
  key: string;
  title: string;
  hint: string;
  match: (id: string, r: Diagnostic | undefined) => boolean;
}
const SECTIONS: BootSection[] = [
  { key: "materiel", title: "Matériel", hint: "OS · CPU · RAM · VRAM", match: (id) => id.startsWith("sys:") },
  {
    key: "systemes", title: "Systèmes KelyOS", hint: "noyau · données · intégrité",
    match: (id, r) =>
      !id.startsWith("sys:") && !id.startsWith("svc:") && !isEngineId(id) &&
      r?.category !== "client" && !CLIENT_CHECK_IDS.includes(id) &&
      id !== CLIENT_LATENCY_ID && id !== CLIENT_MIC_ID,
  },
  { key: "services", title: "Services runtime", hint: "llama · bridge · ollama", match: (id) => id.startsWith("svc:") },
  { key: "moteurs", title: "Moteurs", hint: "catalogue complet + futurs", match: (id, r) => isEngineId(id) || id === "engines" || r?.category === "engine" },
  {
    key: "poste", title: "Poste de travail", hint: "navigateur · micro · réseau",
    match: (id, r) =>
      r?.category === "client" || CLIENT_CHECK_IDS.includes(id) ||
      id === CLIENT_LATENCY_ID || id === CLIENT_MIC_ID,
  },
];

const R = 54;
const CIRC = 2 * Math.PI * R;

export default function Boot() {
  const setBooted = useOS((s) => s.setBooted);
  const notify = useOS((s) => s.notify);
  const settingsReduce = useOS((s) => s.settings.reduceMotion);
  const systemReduce = useReducedMotion();
  const reduce = systemReduce === true || settingsReduce;

  const [results, setResults] = useState<Diagnostic[]>([]);
  const [serverIds, setServerIds] = useState<string[]>(IS_STATIC ? [] : SERVER_ORDER);
  const [serverDone, setServerDone] = useState(IS_STATIC);
  const [clientDone, setClientDone] = useState(false);
  const [phase, setPhase] = useState<Phase>("scanning");
  const [runId, setRunId] = useState(0);
  const enteredRef = useRef(-1);
  const autoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 051 — ancre temporelle du balayage : le Boot reste lisible au minimum
  // BOOT_MIN_MS même quand le scan est instantané (cache chaud).
  const bootT0 = useRef<number>(Date.now());

  const clientIds = useMemo(() => [...CLIENT_CHECK_IDS, CLIENT_LATENCY_ID, CLIENT_MIC_ID], []);
  const expected = serverIds.length + clientIds.length;
  const progress = progressOf(results, expected);
  const byId = useMemo(() => new Map(results.map((r) => [r.id, r])), [results]);
  const summary = summarize(results);
  const overall = overallStatus(results);
  const anomalies = useMemo(() => results.filter((r) => r.status === "fail"), [results]);

  // Répartit les points de contrôle attendus dans les sections du POST.
  const sections = useMemo(() => {
    return SECTIONS.map((s) => {
      const ids = [...serverIds, ...clientIds].filter((id) => {
        const r = byId.get(id);
        const pseudo: Diagnostic | undefined = r ?? {
          id, label: "", category: "infra", status: "unavailable", blocking: false,
        };
        return s.match(id, r ?? pseudo);
      });
      return { ...s, ids };
    }).filter((s) => s.ids.length > 0);
  }, [serverIds, clientIds, byId]);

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

  // ── Sondes de capacités RÉELLES du navigateur + latence + micro ──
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
        const lat = await probeLatency({
          fetchImpl: (u) => fetch(u, { cache: "no-store" }),
          now: () => performance.now(),
        });
        if (!cancelled) setResults((prev) => upsertDiagnostic(prev, lat));
        const mic = await probeMicrophone();
        if (!cancelled) setResults((prev) => upsertDiagnostic(prev, mic));
      }
      if (!cancelled) setClientDone(true);
    }, IS_STATIC ? 0 : 350);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [runId]);

  // ── Décision de phase : JAMAIS de blocage. Le POST mesure tout, puis le
  // bureau s'ouvre — au clic sur « Entrer » ou automatiquement à la fin du
  // temps de lecture ; les anomalies sont NOTIFIÉES à l'écran.
  useEffect(() => {
    if (!serverDone || !clientDone) return;
    setPhase("ready");
  }, [serverDone, clientDone]);

  /** Entrée au bureau : notification des anomalies mesurées, une seule fois. */
  const enter = useCallback(() => {
    if (enteredRef.current === runId) return;
    enteredRef.current = runId;
    if (autoTimer.current) {
      clearTimeout(autoTimer.current);
      autoTimer.current = null;
    }
    const fails = results.filter((r) => r.status === "fail");
    if (fails.length > 0) {
      const names = [...new Map(fails.map((d) => [d.id, d])).values()]
        .slice(0, 4)
        .map((d) => d.label || d.id)
        .join(", ");
      notify({
        title: "POST : anomalie(s) détectée(s)",
        body: `${fails.length} point(s) en échec — ${names}${fails.length > 4 ? "…" : ""}. Le bureau reste utilisable.`,
        icon: "AlertTriangle",
        color: "#f87171",
      });
    }
    setBooted(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId, results, notify, setBooted]);

  // Repli automatique : si l'opérateur ne clique pas, le bureau s'ouvre
  // après le temps de lecture (15 s — les 57 mesures restent lisibles ;
  // jamais de blocage, jamais d'attente infinie).
  useEffect(() => {
    if (phase !== "ready") return;
    const BOOT_MIN_MS = 15000;
    const elapsed = Date.now() - bootT0.current;
    const wait = reduce ? 800 : Math.max(1200, BOOT_MIN_MS - Math.max(0, elapsed));
    autoTimer.current = setTimeout(enter, wait);
    return () => {
      if (autoTimer.current) clearTimeout(autoTimer.current);
    };
  }, [phase, reduce, enter]);

  const retry = useCallback(() => {
    setResults([]);
    setServerDone(IS_STATIC);
    setServerIds(IS_STATIC ? [] : SERVER_ORDER);
    setClientDone(false);
    setPhase("scanning");
    bootT0.current = Date.now();
    enteredRef.current = -1;
    setRunId((n) => n + 1);
  }, []);

  const headline =
    phase === "ready"
      ? anomalies.length > 0
        ? "PRÊT — ANOMALIES SIGNALÉES"
        : overall === "ok"
          ? "SYSTÈME 100 % OPÉRATIONNEL"
          : "PRÊT — AVEC VÉRIFICATIONS RÉELLES"
      : "KELYOS BIOS — POST EN COURS";

  const headlineColor =
    phase === "ready"
      ? anomalies.length > 0
        ? "var(--warn)"
        : overall === "ok"
          ? "var(--good)"
          : "var(--warn)"
      : "var(--accent-2)";

  const labelOf = (id: string, r?: Diagnostic) =>
    r?.label || SERVER_LABELS[id] || CLIENT_LABELS[id] || (isEngineId(id) ? id.slice(ENGINE_PREFIX.length) : id);

  /** Carte de mesure : glyphe statut + libellé + valeur + détail + latence. */
  const renderCell = (id: string, compact: boolean) => {
    const r = byId.get(id);
    const label = labelOf(id, r);
    const style = r ? STATUS_STYLE[r.status] : null;
    const color = style ? style.color : "var(--accent-2)";
    const glyph = style ? style.glyph : "◌";
    const sub = r
      ? [r.value, r.detail].filter(Boolean).join(" — ") || r.status
      : "mesure…";
    return (
      <div
        key={id}
        className={`flex items-center gap-2 rounded-xl border ${compact ? "px-2 py-1.5" : "px-2.5 py-2"} ${!r && !reduce ? "animate-pulse-soft" : ""} ${r && !reduce ? "fx-node" : ""}`}
        style={{ borderColor: r ? style!.glow : "var(--line)", background: "rgba(255,255,255,0.02)" }}
        role="listitem"
        title={r ? `${label} — ${sub} (${r.status})`.trim() : `${label} — mesure…`}
        data-testid={`boot-cell-${id}`}
      >
        <span aria-hidden="true" className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-bold" style={{ color, border: `1px solid ${color}` }}>
          {glyph}
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-text1 ${compact ? "text-[11px]" : "text-[12px]"}`}>{label}</span>
          <span className="block truncate text-[10px] text-text3">
            {sub}
            {r?.ms != null && <span className="text-text3/60"> · {r.ms} ms</span>}
          </span>
        </span>
      </div>
    );
  };

  const engineCount = sections.find((s) => s.key === "moteurs")?.ids.length ?? 0;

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
        <div className="fx-shock pointer-events-none fixed left-1/2 top-1/2 h-[28rem] w-[28rem] rounded-full border-2" style={{ borderColor: anomalies.length > 0 ? "var(--warn)" : "var(--good)" }} />
      )}

      <div className="relative mx-auto flex min-h-full w-full max-w-5xl flex-col items-center gap-5 px-6 py-8">
        {/* Logo + orbe conique animé + titre POST */}
        <div className="flex items-center gap-4">
          <div className="relative grid h-16 w-16 place-items-center">
            {/* Orbe conique — signature visuelle du lanceur (conic + rotation). */}
            {!reduce && (
              <div
                className="fx-orbit absolute -inset-2 rounded-full opacity-80"
                style={{
                  background:
                    "conic-gradient(from 0deg, #7c6cff, #22d3ee, #f472b6, #7c6cff)",
                  WebkitMask: "radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2px))",
                  mask: "radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2px))",
                  filter: "drop-shadow(0 0 8px rgba(124,108,255,0.6))",
                }}
              />
            )}
            <div className={`relative grid h-16 w-16 place-items-center overflow-hidden rounded-2xl ${reduce ? "" : "fx-glow"}`} style={{ boxShadow: "0 0 50px #7c6cff66" }}>
              <img src={asset("/logo.png")} alt="Kelyos" className="h-12 w-12 object-contain" draggable={false} />
            </div>
          </div>
          <div className="text-left">
            <h1 className="accent-text text-3xl font-bold tracking-[0.3em]">KELYOS</h1>
            <p className="text-[10px] uppercase tracking-[0.35em] text-text3">BIOS · System Integrity POST — mesure temps réel</p>
          </div>
        </div>

        {/* Anneau de progression RÉELLE */}
        <div className="relative h-28 w-28">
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
              <div className="text-xl font-semibold tabular-nums">{summary.total}/{expected}</div>
              <div className="text-[10px] uppercase tracking-widest text-text3">{progress}%</div>
            </div>
          </div>
        </div>

        {/* Sections de cartes — chaque mesure apparaît dès qu'elle est réelle */}
        <div className="flex w-full flex-col gap-4">
          {sections.map((s, si) => {
            const done = s.ids.filter((id) => byId.has(id)).length;
            const compact = s.key === "moteurs";
            return (
              <motion.div
                key={s.key}
                initial={reduce ? false : { opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: reduce ? 0 : si * 0.18, duration: 0.45, ease: "easeOut" }}
              >
                <div className="mb-2 flex items-baseline justify-between px-1">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.3em] text-text2">
                    {s.title}
                    <span className="ml-2 font-normal normal-case tracking-normal text-text3">{s.hint}</span>
                  </p>
                  <p className="font-mono text-[10px] tabular-nums text-text3">
                    {done}/{s.ids.length}
                  </p>
                </div>
                <div
                  className={`grid w-full gap-1.5 ${compact ? "grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5" : "grid-cols-2 sm:grid-cols-3 md:grid-cols-4"}`}
                  role="list"
                  aria-label={s.title}
                >
                  {s.ids.map((id) => renderCell(id, compact))}
                </div>
              </motion.div>
            );
          })}
          {sections.length === 0 && (
            <p className="text-center font-mono text-xs text-text3">initialisation du plan de mesure…</p>
          )}
        </div>

        {/* Statut + entrée */}
        <div className="pb-4 text-center" role="status" aria-live="polite">
          <p className="font-mono text-sm font-semibold tracking-wide" style={{ color: headlineColor }}>
            {headline}
          </p>
          {phase === "ready" && (
            <p className="mt-1 font-mono text-[11px] text-text3">
              {summary.ok} ok
              {summary.warn > 0 && ` · ${summary.warn} avertissement(s)`}
              {summary.unavailable > 0 && ` · ${summary.unavailable} non disponible(s)`}
              {summary.fail > 0 && ` · ${summary.fail} ÉCHEC(S) — signalé(s) au bureau`}
            </p>
          )}
          <div className="mt-4 flex items-center justify-center gap-3">
            {phase === "ready" && (
              <motion.button
                type="button"
                onClick={enter}
                initial={reduce ? false : { scale: 0.94, opacity: 0 }}
                animate={reduce ? {} : { scale: 1, opacity: 1 }}
                transition={{ type: "spring", stiffness: 300, damping: 20 }}
                className="rounded-xl border border-accent/50 bg-accent-soft px-8 py-2.5 text-sm font-semibold text-text0 shadow-[0_0_30px_rgba(124,108,255,0.35)] transition hover:brightness-125 focus:outline-none focus:ring-2 focus:ring-accent"
                data-testid="boot-enter"
              >
                Entrer dans Kelyos
              </motion.button>
            )}
            {phase === "ready" && anomalies.length > 0 && (
              <button
                type="button"
                onClick={retry}
                className="rounded-lg border border-white/15 px-4 py-2 font-mono text-xs text-text1 hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-accent"
              >
                Relancer le POST
              </button>
            )}
          </div>
          {phase === "scanning" && (
            <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.3em] text-text3">
              {engineCount} moteur(s) au catalogue — mesure en cours
            </p>
          )}
        </div>
      </div>
    </motion.div>
  );
}
