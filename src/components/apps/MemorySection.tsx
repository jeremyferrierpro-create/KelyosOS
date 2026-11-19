"use client";

/**
 * specs/068 FR-007 (T013) — section « Mémoire » des Réglages.
 *
 * Ce que cet écran fait, et ce qu'il ne fait PAS :
 *  - il LIT le coffre (`GET /api/voice/memory`, portée `voice:read`) : chaque
 *    fait affiché porte sa provenance RÉELLE (`source`/`trust`/`createdAt`
 *    viennent de la base, jamais déduits côté client) ;
 *  - il montre les compteurs persistés (`autoExtracted`, `dropped`,
 *    `consolidated`) — FR-008, honnêteté : zéros si rien n'a été compté ;
 *  - `untrusted` est BADGÉ « non fiable » — ces faits sont exclus du
 *    rappel par défaut, l'écran ne prétend pas le contraire ;
 *  - « Oublier » = `DELETE /api/voice/memory` → révocation douce
 *    (`revoked_at`), JAMAIS de suppression — confirmé explicitement ;
 *  - aucun appel en arrière-plan : une seule lecture au montage de
 *    l'onglet, comme les autres sections des Réglages.
 */

import { useCallback, useEffect, useState } from "react";
import Icon from "@/components/ui/Icon";
import { IS_STATIC } from "@/lib/env";

interface MemoryFact {
  id: string;
  category: string;
  fact: string;
  sensitive: boolean;
  source: string;
  trust: string;
  createdAt: string;
  updatedAt: string;
}
interface MemoryStats {
  autoExtracted: number;
  dropped: number;
  consolidated: number;
}

type Status = "loading" | "ready" | "error" | "static";

/** Provenance lisible — la valeur `source` est stockée, le libellé est ici. */
const SOURCE_LABEL: Record<string, string> = {
  "auto-extract": "automatique",
  action: "action",
  voice: "dit",
  texte: "texte",
  outil: "outil",
  observation: "observé",
};

const CATEGORY_LABEL: Record<string, string> = {
  fait: "Fait", preference: "Préférence", projet: "Projet",
  contact: "Contact", contrainte: "Contrainte",
};

export default function MemorySection() {
  const [status, setStatus] = useState<Status>("loading");
  const [facts, setFacts] = useState<MemoryFact[]>([]);
  const [stats, setStats] = useState<MemoryStats>({ autoExtracted: 0, dropped: 0, consolidated: 0 });
  const [error, setError] = useState<string | null>(null);
  const [forgetting, setForgetting] = useState<string | null>(null);

  const load = useCallback(async () => {
    setStatus("loading");
    setError(null);
    try {
      const res = await fetch("/api/voice/memory", { headers: { accept: "application/json" } });
      const json = (await res.json().catch(() => null)) as
        | { ok?: boolean; data?: { facts?: MemoryFact[]; stats?: MemoryStats }; error?: { message?: string } }
        | null;
      if (!res.ok || !json?.data) {
        setError(json?.error?.message ?? `Erreur ${res.status}`);
        setStatus("error");
        return;
      }
      setFacts(Array.isArray(json.data.facts) ? json.data.facts : []);
      setStats(json.data.stats ?? { autoExtracted: 0, dropped: 0, consolidated: 0 });
      setStatus("ready");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    if (IS_STATIC) { setStatus("static"); return; }
    void load();
  }, [load]);

  const forget = useCallback(async (f: MemoryFact) => {
    if (!window.confirm(`Oublier ce souvenir ?\n\n« ${f.fact.slice(0, 120)} »\n\nIl ne sera plus rappelé — la révocation est douce et auditable.`)) return;
    setForgetting(f.id);
    try {
      const res = await fetch("/api/voice/memory", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: f.id }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        setError(j?.error?.message ?? `Oubli refusé (${res.status})`);
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setForgetting(null);
    }
  }, [load]);

  if (status === "static") {
    return <p className="px-1 py-2 text-[12px] text-text3">Mémoire indisponible en mode statique.</p>;
  }
  if (status === "loading") {
    return <p className="px-1 py-2 text-[12px] text-text3">Chargement du coffre mémoire…</p>;
  }
  if (status === "error") {
    return (
      <div className="px-1 py-2">
        <p className="text-[12px] text-bad">{error ?? "Coffre mémoire illisible."}</p>
        <button onClick={() => void load()} className="mt-1 text-[11px] text-accent hover:underline">Réessayer</button>
      </div>
    );
  }

  return (
    <div className="space-y-3 px-1 py-2">
      <div className="flex flex-wrap gap-2 text-[11px] text-text2">
        <span className="rounded-md border border-line bg-bg2 px-2 py-1">extraits auto : <b>{stats.autoExtracted}</b></span>
        <span className="rounded-md border border-line bg-bg2 px-2 py-1">abandonnés : <b>{stats.dropped}</b></span>
        <span className="rounded-md border border-line bg-bg2 px-2 py-1">consolidés : <b>{stats.consolidated}</b></span>
      </div>

      {facts.length === 0 ? (
        <p className="text-[12px] text-text3">Aucun souvenir pour l'instant — les faits extraits des échanges et des actions gouvernées apparaîtront ici.</p>
      ) : (
        <ul className="space-y-2">
          {facts.map((f) => (
            <li key={f.id} className="rounded-xl border border-line bg-white/[0.02] p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="text-[13px] text-text0">{f.fact}</p>
                <button
                  onClick={() => void forget(f)}
                  disabled={forgetting === f.id}
                  className="shrink-0 rounded-lg border border-line px-2 py-1 text-[11px] text-text2 hover:bg-white/5 disabled:opacity-40"
                  title="Oublier (révocation douce)"
                >
                  {forgetting === f.id ? "…" : "Oublier"}
                </button>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                <span className="rounded border border-line px-1.5 py-0.5 text-text3">{CATEGORY_LABEL[f.category] ?? f.category}</span>
                <span className="rounded border border-line px-1.5 py-0.5 text-text3">{SOURCE_LABEL[f.source] ?? f.source}</span>
                {f.trust === "untrusted" && (
                  <span className="rounded border border-warn/40 bg-warn/10 px-1.5 py-0.5 text-warn" title="Dérivé d'une source externe — exclu du rappel par défaut">
                    non fiable
                  </span>
                )}
                {f.sensitive && <span className="rounded border border-line px-1.5 py-0.5 text-text3">sensible</span>}
                <span className="text-text3">{new Date(f.createdAt).toLocaleDateString("fr-FR")}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="text-[11px] text-bad">{error}</p>}
      <p className="flex items-center gap-1 text-[10px] text-text3">
        <Icon name="Info" size={11} /> L&apos;oubli est une révocation douce et auditable — jamais de suppression.
      </p>
    </div>
  );
}
