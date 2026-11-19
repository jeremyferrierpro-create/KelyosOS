"use client";

/**
 * KelyOS — specs/066 T011 : section « Routines » du Dashboard.
 *
 * Liste les automatisations du principal authentifié (GET /api/routines)
 * et permet exécution immédiate, activation/désactivation et suppression.
 * La création reste vocale (« crée une routine… ») — ici c'est la
 * supervision, pas un second formulaire.
 *
 * Honnêteté : 401/403 → notice nommée (jamais une liste vide fictive) ;
 * action refusée → message de la route affiché tel quel.
 */
import { useCallback, useEffect, useState } from "react";
import Icon from "@/components/ui/Icon";

interface Routine {
  id: string;
  label: string;
  actionId: string;
  triggerKind: string;
  triggerTime: string | null;
  enabled: boolean;
  lastRunAt: string | null;
  createdAt: string;
}

type LoadState = "loading" | "ready" | "unauthorized" | "unavailable";

const RUN_LABEL: Record<string, string> = {
  ok: "exécutée",
  approval_pending: "en attente d'approbation #09",
  refused: "refusée",
  failed: "échouée",
  skipped: "ignorée (déjà jouée)",
};

export default function RoutinesSection() {
  const [routines, setRoutines] = useState<Routine[] | null>(null);
  const [state, setState] = useState<LoadState>("loading");
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const res = await fetch("/api/routines", { credentials: "same-origin" });
      const env = (await res.json().catch(() => null)) as {
        ok?: boolean;
        data?: { routines?: Routine[] };
        error?: { message?: string };
      } | null;
      if (res.status === 401 || res.status === 403) {
        setState("unauthorized");
        return;
      }
      if (!res.ok || !env?.ok) {
        setState("unavailable");
        setError(env?.error?.message ?? `HTTP ${res.status}`);
        return;
      }
      setRoutines(env.data?.routines ?? []);
      setState("ready");
    } catch {
      setState("unavailable");
      setError("Service routines injoignable.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const act = useCallback(
    async (id: string, req: () => Promise<Response>, okMsg: (env: { data?: { run?: string } }) => string) => {
      setBusyId(id);
      setNotice(null);
      try {
        const res = await req();
        const env = (await res.json().catch(() => null)) as {
          ok?: boolean;
          data?: { run?: string };
          error?: { message?: string };
        } | null;
        if (!res.ok || !env?.ok) {
          setNotice(env?.error?.message ?? `Action refusée (HTTP ${res.status}).`);
          if (res.status === 401 || res.status === 403) setState("unauthorized");
          return;
        }
        setNotice(okMsg(env ?? {}));
        await load();
      } finally {
        setBusyId(null);
      }
    },
    [load],
  );

  const patch = (id: string, body: Record<string, unknown>) =>
    fetch(`/api/routines/${id}`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  const remove = (id: string, label: string) => {
    if (!confirm(`Supprimer la routine « ${label} » ?`)) return;
    void act(id, () => fetch(`/api/routines/${id}`, { method: "DELETE", credentials: "same-origin" }), () => "Routine supprimée.");
  };

  const fmtDate = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "jamais";

  return (
    <section className="rounded-2xl border border-line bg-white/[0.03] p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-[13px] font-semibold text-text0">
          <Icon name="CalendarClock" size={15} color="#f59e0b" />
          Routines
        </h3>
        <button
          type="button"
          onClick={() => void load()}
          className="rounded-md border border-line px-2 py-1 text-[10px] text-text2 hover:text-text0"
        >
          Actualiser
        </button>
      </div>

      {notice && <p className="mb-2 rounded-md border border-accent/40 bg-accent/10 px-2 py-1 text-[11px] text-accent">{notice}</p>}

      {state === "loading" && <p className="text-[11px] text-text3">Chargement des routines…</p>}
      {state === "unauthorized" && (
        <p className="text-[11px] text-warn">
          Session sans droits voix — connectez-vous avec un compte autorisé pour voir vos routines.
        </p>
      )}
      {state === "unavailable" && (
        <p className="text-[11px] text-bad">Routines indisponibles{error ? ` : ${error}` : "."}</p>
      )}
      {state === "ready" && routines && routines.length === 0 && (
        <p className="text-[11px] text-text3">
          Aucune routine. Créez-en une à la voix : « crée une routine qui … à 7h » ou « au lancement ».
        </p>
      )}
      {state === "ready" && routines && routines.length > 0 && (
        <ul className="flex flex-col gap-2">
          {routines.map((r) => (
            <li
              key={r.id}
              className={`flex items-center gap-3 rounded-xl border px-3 py-2 ${
                r.enabled ? "border-line bg-white/[0.02]" : "border-line/50 bg-white/[0.01] opacity-60"
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12px] font-medium text-text0">{r.label}</div>
                <div className="text-[10px] text-text3">
                  {r.actionId} ·{" "}
                  {r.triggerKind === "at_launch" ? "au lancement" : `chaque jour à ${r.triggerTime ?? "—"}`} ·
                  dernière exécution : {fmtDate(r.lastRunAt)}
                </div>
              </div>
              <button
                type="button"
                disabled={busyId === r.id}
                onClick={() =>
                  void act(r.id, () => patch(r.id, { runNow: true }), (env) =>
                    `Exécution : ${RUN_LABEL[env.data?.run ?? ""] ?? env.data?.run ?? "terminée"}.`,
                  )
                }
                className="rounded-md border border-line px-2 py-1 text-[10px] text-text2 hover:text-text0 disabled:opacity-40"
                title="Exécuter maintenant"
              >
                ▶
              </button>
              <button
                type="button"
                disabled={busyId === r.id}
                onClick={() =>
                  void act(r.id, () => patch(r.id, { enabled: !r.enabled }), () =>
                    r.enabled ? "Routine désactivée." : "Routine activée.",
                  )
                }
                className={`rounded-md border px-2 py-1 text-[10px] disabled:opacity-40 ${
                  r.enabled ? "border-emerald-500/40 text-emerald-300" : "border-line text-text3"
                }`}
                title={r.enabled ? "Désactiver" : "Activer"}
              >
                {r.enabled ? "activée" : "inactive"}
              </button>
              <button
                type="button"
                disabled={busyId === r.id}
                onClick={() => remove(r.id, r.label)}
                className="rounded-md border border-line px-2 py-1 text-[10px] text-bad/80 hover:text-bad disabled:opacity-40"
                title="Supprimer"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
