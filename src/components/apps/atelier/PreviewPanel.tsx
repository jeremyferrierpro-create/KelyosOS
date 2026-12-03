"use client";

/**
 * specs/082 — panneau Preview de l'Atelier.
 *
 * État RÉEL servi par GET …/preview (processus + sonde HTTP côté
 * serveur) : jamais d'iframe ni de badge inventé. `installing`/
 * `starting` → polling 5 s ; `running` → iframe `url` + bouton stop ;
 * `error`/`stopped` → raison nommée + bouton lancer/reprendre.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { atelierApi, type PreviewStatus } from "@/lib/atelier/client";

const POLL_MS = 5000;

export default function PreviewPanel({ projectId }: { projectId: string }) {
  const [status, setStatus] = useState<PreviewStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    try {
      const s = await atelierApi.getPreview(projectId);
      setStatus(s);
      setError("");
      return s;
    } catch (e) {
      setError(e instanceof Error ? e.message : "État de preview illisible.");
      return null;
    }
  }, [projectId]);

  useEffect(() => {
    void load();
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [load]);

  // Polling tant que la machine avance — arrêt net sur running/error/stopped.
  useEffect(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    if (status && (status.state === "installing" || status.state === "starting")) {
      timer.current = setInterval(() => { void load(); }, POLL_MS);
    }
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [status?.state, load]); // eslint-disable-line react-hooks/exhaustive-deps

  async function act(action: "start" | "stop" | "restart") {
    setBusy(true);
    setError("");
    try {
      const s = await atelierApi.previewAction(projectId, action);
      setStatus(s);
      void load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action de preview refusée.");
      void load();
    } finally {
      setBusy(false);
    }
  }

  const state = status?.state ?? "stopped";
  const label: Record<string, string> = {
    stopped: "Arrêtée",
    installing: "Installation des dépendances…",
    starting: "Démarrage du serveur…",
    running: `En ligne — port ${status?.port}`,
    error: "Erreur",
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <span className={`inline-block h-2.5 w-2.5 rounded-full ${
          state === "running" ? "bg-emerald-400" : state === "error" ? "bg-red-400" : state === "stopped" ? "bg-zinc-500" : "bg-amber-400 animate-pulse"
        }`} />
        <div className="flex-1">
          <p className="text-[13px] font-semibold text-text">{label[state]}</p>
          {status?.detail && <p className="text-[12px] text-red-300/90">{status.detail}</p>}
          {status?.installMs != null && state !== "stopped" && (
            <p className="text-[11px] text-text2">install : {(status.installMs / 1000).toFixed(1)} s</p>
          )}
        </div>
        {state === "running" ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void act("stop")}
            className="rounded-lg border border-white/15 px-3 py-1.5 text-[12px] text-text2 hover:bg-white/[0.06] disabled:opacity-50"
          >
            Arrêter
          </button>
        ) : state === "stopped" || state === "error" ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void act(state === "error" ? "restart" : "start")}
            className="rounded-lg bg-gradient-to-r from-orange-400 to-amber-500 px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50"
          >
            {state === "error" ? "Reprendre" : "Lancer la preview"}
          </button>
        ) : null}
      </div>

      {error && <p className="rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-[12px] text-red-200">{error}</p>}

      {state === "running" && status?.url && (
        <iframe
          src={status.url}
          title="Preview du projet généré"
          className="h-[70vh] w-full rounded-2xl border border-white/10 bg-white"
        />
      )}
      {state !== "running" && (
        <p className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-[12px] text-text2">
          La preview installe les dépendances puis lance <code>npm run dev</code> sur un port dédié.
          L&apos;état affiché est sondé en temps réel — jamais simulé.
        </p>
      )}
    </div>
  );
}
