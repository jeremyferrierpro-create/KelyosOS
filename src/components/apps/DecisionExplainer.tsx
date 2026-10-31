"use client";

/**
 * KelyOS — Feature 010 (#02) · Explication d'une décision d'admission, LECTURE SEULE.
 *
 * Rend la trace DE DÉCISION produite par le noyau (module pur `decision.ts`) via la route
 * gouvernée `POST /api/cockpit/decision/explain`. Explique POURQUOI une invocation d'outil
 * est `allowed` / `denied` / `blocked_awaiting_approval`, facteur par facteur, dans l'ordre
 * canonique, avec l'ancre d'explicabilité (SHA-256).
 *
 * Aucune mutation, aucune exécution, aucun contournement : un simple panneau INFORMATIF
 * adossé au résultat gouverné (précédent #24 `MissionAudit`). Contenu déjà assaini côté
 * serveur (ni `args`, ni empreinte d'arguments, ni identifiants internes #09).
 */

import { useEffect, useState } from "react";
import Icon from "@/components/ui/Icon";
import { fetchDecisionExplain, type DecisionTraceView, type DecisionFactorView } from "@/lib/decisionClient";
import { useSession } from "@/lib/session/useSession";

const OUTCOME_META: Record<string, { label: string; color: string; icon: "CircleCheck" | "CircleAlert" | "Clock" }> = {
  allowed: { label: "Autorisé", color: "#34d399", icon: "CircleCheck" },
  denied: { label: "Refusé", color: "#fb7185", icon: "CircleAlert" },
  blocked_awaiting_approval: { label: "En attente d'approbation", color: "#f59e0b", icon: "Clock" },
};

const FACTOR_LABEL: Record<string, string> = {
  engine_resolution: "Résolution moteur",
  scope: "Scopes",
  risk_tier: "Palier de risque",
  approval: "Approbation",
};

const STATUS_COLOR: Record<string, string> = {
  pass: "#34d399",
  fail: "#ef4444",
  "n/a": "#5b6275",
};

function shortHash(h: string): string {
  return h.length > 16 ? `${h.slice(0, 8)}…${h.slice(-4)}` : h;
}

export default function DecisionExplainer({ tool, missionId }: { tool: string; missionId?: string }) {
  const [trace, setTrace] = useState<DecisionTraceView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Feature 023 (P058) — même règle que l'audit : une trace lue sous une autre identité est
  // RELUE sous la nouvelle, et le refus du serveur est rendu mot pour mot.
  const epoch = useSession((s) => s.epoch);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setTrace(null);
    fetchDecisionExplain({ tool, missionId })
      .then((t) => alive && setTrace(t))
      .catch((e) => alive && setError(e?.message ?? "Échec de lecture de la décision."))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [tool, missionId, epoch]);

  if (loading) {
    return (
      <div data-testid="decision-explainer" className="mt-2 flex items-center gap-2 text-[11px] text-text3" role="status" aria-live="polite">
        <Icon name="Loader" size={12} className="animate-spin-slow" /> Explication de la décision…
      </div>
    );
  }
  if (error) {
    return (
      <div data-testid="decision-explainer" className="mt-2 text-[11px] text-bad" role="alert" aria-live="assertive">
        Explication indisponible — {error}
      </div>
    );
  }
  if (!trace) return null;

  const meta = OUTCOME_META[trace.outcome] ?? OUTCOME_META.denied;

  return (
    <div data-testid="decision-explainer" className="mt-2 rounded-xl border border-line bg-black/20 p-2.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-text3">
          <Icon name="Workflow" size={12} /> Décision d&apos;admission (lecture seule)
        </span>
        <span
          data-testid="decision-outcome"
          className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
          style={{ background: `${meta.color}22`, color: meta.color }}
          role="status"
          aria-live="polite"
        >
          <Icon name={meta.icon} size={10} />
          {meta.label}
        </span>
      </div>

      <ol className="space-y-1">
        {trace.factors.map((f: DecisionFactorView) => (
          <li key={f.code} data-testid="decision-factor" className="flex items-start gap-2 text-[11px]">
            <span
              className="mt-0.5 h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ background: STATUS_COLOR[f.status] ?? "#5b6275" }}
            />
            <span className="w-32 shrink-0 text-text1">{FACTOR_LABEL[f.code] ?? f.code}</span>
            <span className="truncate text-text3" title={f.reason}>
              {f.reason}
              {f.scopesMissing && f.scopesMissing.length > 0 ? ` · manquant : ${f.scopesMissing.join(", ")}` : ""}
            </span>
          </li>
        ))}
      </ol>

      <div className="mt-2 flex items-center justify-between gap-2 border-t border-line pt-1.5 text-[10px] text-text3">
        <span className="font-mono" title={trace.tool}>{trace.tool}</span>
        <span data-testid="decision-hash" className="font-mono" title={trace.traceHash}>
          SHA-256 {shortHash(trace.traceHash)}
        </span>
      </div>
    </div>
  );
}
