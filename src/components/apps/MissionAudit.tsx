"use client";

/**
 * KelyOS — Feature 009 (#24) · Vue d'audit d'une mission, STRICTEMENT LECTURE SEULE.
 *
 * Reconstruit et VÉRIFIE visuellement la chaîne de vie réelle d'une mission du noyau
 * (`kernel_mission_events`, alimenté par l'Operator Core), servie par la route
 * gouvernée `GET /api/cockpit/missions/:id/audit`. Rend :
 *   - les transitions ORDONNÉES avec contrôle de continuité ;
 *   - le VERDICT HONNÊTE (`consistent` + `issues` typées) — une incohérence est
 *     signalée, jamais masquée ;
 *   - l'ANCRE d'intégrité (empreinte SHA-256 de la chaîne) ;
 *   - les décisions d'approbation #09 (assainies) et le terminal résumé.
 *
 * Aucune mutation : aucun bouton n'écrit, ne relance, ne re-exécute. Le contenu est
 * déjà assaini côté serveur (ni empreinte d'arguments, ni identifiants internes, ni
 * `result` d'outil). Intégration « dedans, pas autour » (précédent LOT 22) : un
 * panneau additif sous un résultat gouverné, pas un écran de navigation nouveau.
 */

import { useEffect, useState } from "react";
import Icon from "@/components/ui/Icon";
import { fetchMissionAudit, type AuditTrailView, type AuditIssueView } from "@/lib/auditClient";
import { useSession } from "@/lib/session/useSession";
import { displayServerMessage } from "@/lib/session/auth-display";

const STATE_COLOR: Record<string, string> = {
  queued: "#5b6275",
  running: "#22d3ee",
  awaiting_approval: "#f59e0b",
  completed: "#34d399",
  failed: "#ef4444",
  cancelled: "#6b7280",
};

const ISSUE_LABEL: Record<string, string> = {
  gap: "Rupture de continuité",
  illegal_transition: "Transition illégale",
  state_divergence: "Divergence d'état",
  missing_correlation: "Corrélation absente",
  empty_journal: "Journal vide",
};

function shortHash(h: string): string {
  return h.length > 16 ? `${h.slice(0, 8)}…${h.slice(-4)}` : h;
}

function fmtTime(iso: string): string {
  const d = Date.parse(iso);
  return Number.isNaN(d) ? iso : new Date(d).toLocaleTimeString("fr-FR", { hour12: false });
}

export default function MissionAudit({ missionId }: { missionId: string }) {
  const [trail, setTrail] = useState<AuditTrailView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Feature 023 (P058) — l'epoch de session entre dans la lecture : une chaîne reconstruite
  // sous une autre identité n'est pas réaffichée, elle est RELUE ou refusée (401 affiché tel quel).
  const epoch = useSession((s) => s.epoch);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setTrail(null);
    fetchMissionAudit(missionId)
      .then((t) => alive && setTrail(t))
      .catch((e) => alive && setError(displayServerMessage(e?.message ?? "Échec de lecture de l'audit.")))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [missionId, epoch]);

  if (loading) {
    return (
      <div data-testid="mission-audit" className="mt-2 flex items-center gap-2 text-[11px] text-text3" role="status" aria-live="polite">
        <Icon name="Loader" size={12} className="animate-spin-slow" /> Reconstruction de l&apos;audit…
      </div>
    );
  }
  if (error) {
    return (
      <div data-testid="mission-audit" className="mt-2 text-[11px] text-bad" role="alert" aria-live="assertive">
        Audit indisponible — {error}
      </div>
    );
  }
  if (!trail) return null;

  return (
    <div data-testid="mission-audit" className="mt-2 rounded-xl border border-line bg-black/20 p-2.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-text3">
          <Icon name="Workflow" size={12} /> Audit de mission (lecture seule)
        </span>
        <VerdictBadge consistent={trail.verdict.consistent} count={trail.verdict.issues.length} />
      </div>

      {/* Journal ordonné + verdict */}
      {trail.entries.length === 0 ? (
        <div className="py-1 text-[11px] text-text3">Aucun événement de cycle de vie.</div>
      ) : (
        <ol className="space-y-0.5">
          {trail.entries.map((e) => (
            <li key={e.seq} data-testid="audit-entry" className="flex items-center gap-2 text-[11px]">
              <span className="w-4 shrink-0 tabular-nums text-text3">{e.seq + 1}.</span>
              <span className="shrink-0 tabular-nums text-text3" title={e.at}>{fmtTime(e.at)}</span>
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ background: STATE_COLOR[e.toState] ?? "#5b6275" }}
              />
              <span className="w-20 shrink-0 truncate text-text1" title={e.type}>{e.type}</span>
              <span className="truncate font-mono text-[10px] text-text3">
                {e.fromState ?? "∅"} → <span style={{ color: STATE_COLOR[e.toState] ?? "#aeb4c2" }}>{e.toState}</span>
              </span>
            </li>
          ))}
        </ol>
      )}

      {/* Incohérences signalées, jamais masquées */}
      {trail.verdict.issues.length > 0 && (
        <ul className="mt-2 space-y-0.5">
          {trail.verdict.issues.map((i: AuditIssueView, idx) => (
            <li key={idx} data-testid="audit-issue" className="flex items-start gap-1.5 text-[10px] text-warn">
              <Icon name="CircleAlert" size={11} className="mt-0.5 shrink-0" />
              <span>
                <strong>{ISSUE_LABEL[i.code] ?? i.code}</strong>
                {typeof i.seq === "number" ? ` (ligne ${i.seq + 1})` : ""} — {i.detail}
              </span>
            </li>
          ))}
        </ul>
      )}

      {/* Enrichissement #09 (additif) */}
      {trail.approvals.length > 0 && (
        <div className="mt-2 border-t border-line pt-1.5">
          <div className="mb-1 text-[10px] text-text2">Décisions d&apos;approbation (#09)</div>
          <ul className="space-y-0.5">
            {trail.approvals.map((p, idx) => (
              <li key={idx} className="flex items-center gap-2 text-[10px] text-text3">
                <span className="rounded bg-white/5 px-1.5 py-0.5 font-mono">{p.tool}</span>
                <span className="rounded bg-white/5 px-1.5 py-0.5">palier {p.risk}</span>
                <span
                  className="rounded px-1.5 py-0.5"
                  style={{
                    background: p.status === "approved" ? "#34d39922" : p.status === "denied" ? "#ef444422" : "#5b627522",
                    color: p.status === "approved" ? "#34d399" : p.status === "denied" ? "#ef4444" : "#aeb4c2",
                  }}
                >
                  {p.status}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Terminal résumé + ancre d'intégrité */}
      <div className="mt-2 flex items-center justify-between gap-2 border-t border-line pt-1.5 text-[10px] text-text3">
        <span>
          Terminal : <span style={{ color: STATE_COLOR[trail.terminal.state] ?? "#aeb4c2" }}>{trail.terminal.state}</span>
          {trail.terminal.code ? ` · ${trail.terminal.code}` : ""}
        </span>
        <span data-testid="audit-hash" className="font-mono" title={trail.attestationHash}>
          SHA-256 {shortHash(trail.attestationHash)}
        </span>
      </div>
    </div>
  );
}

function VerdictBadge({ consistent, count }: { consistent: boolean; count: number }) {
  const color = consistent ? "#34d399" : "#fb7185";
  return (
    <span
      data-testid="audit-verdict"
      className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
      style={{ background: `${color}22`, color }}
      role="status"
      aria-live="polite"
    >
      <Icon name={consistent ? "CircleCheck" : "CircleAlert"} size={10} />
      {consistent ? "Chaîne cohérente" : `${count} anomalie${count > 1 ? "s" : ""}`}
    </span>
  );
}
