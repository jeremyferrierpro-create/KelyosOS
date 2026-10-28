"use client";

import { useEffect, useMemo, useState } from "react";
import { useKelyos } from "@/store/useKelyos";
import { AGENTS, AGENT_LIST } from "@/lib/agents";
import { AreaChart, Bars, Ring, Sparkline } from "@/components/ui/Charts";
import Icon from "@/components/ui/Icon";
import CatalogueSection from "@/components/apps/CatalogueSection";
import {
  listOrchestratedMissions,
  cancelOrchestratedMission,
  getMissionStepJournal,
  type OrchestratedMissionDTO,
  type OrchMissionState,
  type StepJournalEntry,
} from "@/lib/cockpitClient";

function Kpi({
  icon,
  label,
  value,
  color,
  spark,
}: {
  icon: string;
  label: string;
  value: string;
  color: string;
  spark: number[];
}) {
  return (
    <div className="rounded-2xl border border-line bg-white/[0.03] p-3.5">
      <div className="flex items-center justify-between">
        <span
          className="grid h-8 w-8 place-items-center rounded-lg"
          style={{ background: `${color}22` }}
        >
          <Icon name={icon} size={16} color={color} />
        </span>
        <Sparkline data={spark} color={color} />
      </div>
      <div className="mt-2 text-[22px] font-semibold tabular-nums text-text0">{value}</div>
      <div className="text-[11px] text-text3">{label}</div>
    </div>
  );
}

export default function Dashboard() {
  const missions = useKelyos((s) => s.missions);
  const files = useKelyos((s) => s.files);
  const tokens = useKelyos((s) => s.tokens);
  const status = useKelyos((s) => s.agentStatus);
  const working = Object.values(status).filter((v) => v === "working").length;

  const [series, setSeries] = useState<number[]>(() =>
    Array.from({ length: 28 }, (_, i) => 30 + Math.sin(i / 2) * 14 + i * 0.6),
  );
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    const t = setInterval(() => {
      setSeries((s) => {
        const base = s[s.length - 1];
        const drift = (Math.random() - 0.45) * 10 + working * 6;
        const next = Math.max(8, Math.min(100, base + drift));
        return [...s.slice(1), next];
      });
    }, 1500);
    return () => clearInterval(t);
  }, [working]);

  const agentLoad = useMemo(() => {
    const counts: Record<string, number> = {};
    missions.forEach((m) =>
      m.subtasks.forEach((t) => {
        if (t.status === "done") counts[t.agentId] = (counts[t.agentId] || 0) + 1;
      }),
    );
    return AGENT_LIST.map((a) => ({
      label: a.name.slice(0, 3),
      value: counts[a.id] || 0,
      color: a.color,
    }));
  }, [missions]);

  const done = missions.filter((m) => m.status === "done").length;
  const successRate = missions.length ? done / missions.length : 1;
  const spark = (seed: number) =>
    Array.from({ length: 12 }, (_, i) => seed + Math.sin(i + seed) * 4 + i);

  return (
    <div className="h-full overflow-y-auto bg-bg1/40 p-4 scroll-thin">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-[16px] font-semibold">System Dashboard</h2>
          <p className="text-[12px] text-text3">Live view of Kelyos&apos;s agent runtime</p>
        </div>
        <div className="flex items-center gap-1.5 rounded-full bg-good/15 px-2.5 py-1 text-[11px] text-good">
          <span className="h-1.5 w-1.5 rounded-full bg-good animate-pulse-soft" />
          {working > 0 ? `${working} active` : "idle"}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Kpi icon="Target" label="Missions" value={String(missions.length)} color="#7c6cff" spark={spark(3)} />
        <Kpi icon="Zap" label="Tokens used" value={tokens > 999 ? `${(tokens / 1000).toFixed(1)}k` : String(tokens)} color="#22d3ee" spark={spark(6)} />
        <Kpi icon="FileText" label="Artifacts" value={String(files.length)} color="#34d399" spark={spark(2)} />
        <Kpi icon="Users" label="Agents" value="7" color="#f59e0b" spark={spark(5)} />
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-3">
        <div className="rounded-2xl border border-line bg-white/[0.03] p-4 lg:col-span-2">
          <div className="mb-1 flex items-center justify-between">
            <span className="text-[13px] font-medium text-text1">Agent throughput</span>
            <span className="text-[11px] text-text3">last {series.length} ticks</span>
          </div>
          {mounted && <AreaChart data={series} color="#7c6cff" height={150} />}
        </div>

        <div className="flex flex-col items-center justify-center rounded-2xl border border-line bg-white/[0.03] p-4">
          <Ring value={successRate} color="#34d399" size={96} label="success" />
          <div className="mt-2 text-center text-[11px] text-text3">
            {done}/{missions.length || 0} missions delivered
          </div>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="rounded-2xl border border-line bg-white/[0.03] p-4">
          <div className="mb-3 text-[13px] font-medium text-text1">Agent utilization</div>
          <div className="h-32">
            <Bars data={agentLoad} />
          </div>
        </div>

        <div className="rounded-2xl border border-line bg-white/[0.03] p-4">
          <div className="mb-2 text-[13px] font-medium text-text1">Recent missions</div>
          <div className="space-y-1.5">
            {missions.slice(0, 5).map((m) => (
              <div key={m.id} className="flex items-center gap-2 text-[12px]">
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{
                    background: m.status === "done" ? "#34d399" : "#22d3ee",
                  }}
                />
                <span className="flex-1 truncate text-text1">{m.title}</span>
                <span className="text-text3">{m.subtasks.length} steps</span>
              </div>
            ))}
            {missions.length === 0 && (
              <div className="py-6 text-center text-[12px] text-text3">
                No missions yet — start one from the Agents app.
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="mt-3 rounded-2xl border border-line bg-white/[0.03] p-4">
        <div className="mb-3 text-[13px] font-medium text-text1">Live agent status</div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {AGENT_LIST.map((a) => (
            <div
              key={a.id}
              className="flex flex-col items-center gap-1.5 rounded-xl bg-white/[0.02] p-2.5"
            >
              <span
                className="grid h-9 w-9 place-items-center rounded-lg"
                style={{ background: `${a.color}22` }}
              >
                <Icon name={AGENTS[a.id].icon} size={16} color={a.color} />
              </span>
              <span className="text-[11px] font-medium text-text1">{a.name}</span>
              <span
                className="text-[9px]"
                style={{
                  color:
                    status[a.id] === "working"
                      ? a.color
                      : status[a.id] === "done"
                        ? "#34d399"
                        : "#5b6275",
                }}
              >
                {status[a.id] === "working" ? "working" : status[a.id] === "done" ? "done" : "idle"}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* LOT 7 — Orchestrated Missions */}
      <OrchestratedSection />

      {/* LOT 22 — Catalogue runtime (moteurs & skills), consultation gouvernée */}
      <CatalogueSection />
    </div>
  );
}

function OrchestratedSection() {
  const [missions, setMissions] = useState<OrchestratedMissionDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  // LOT 16: which mission's step journal is expanded (null = none)
  const [expanded, setExpanded] = useState<string | null>(null);

  const refresh = () => {
    listOrchestratedMissions(10)
      .then((r) => setMissions(r.missions))
      .catch((e) => setError(e.message ?? "Erreur API"))
      .finally(() => setLoading(false));
  };

  // LOT 12: poll while any mission is non-terminal
  useEffect(() => {
    refresh();
  }, []);

  const TERMINAL = new Set(["succeeded", "partial", "failed", "blocked", "timed_out", "cancelled"]);
  const hasActiveMissions = missions.some((m) => !TERMINAL.has(m.state));

  useEffect(() => {
    if (!hasActiveMissions) return;
    const interval = setInterval(() => {
      listOrchestratedMissions(10)
        .then((r) => setMissions(r.missions))
        .catch(() => {});
    }, 3000);
    return () => clearInterval(interval);
  }, [hasActiveMissions]);

  const handleCancel = async (id: string) => {
    if (!confirm("Annuler cette mission ? Cette action est irréversible.")) return;
    setCancelling(id);
    try {
      await cancelOrchestratedMission(id);
      refresh();
    } catch (e) {
      setError((e as Error).message ?? "Échec annulation");
    } finally {
      setCancelling(null);
    }
  };

  const stateColor: Record<OrchMissionState, string> = {
    pending: "#5b6275",
    running: "#22d3ee",
    cancel_requested: "#f472b6",
    succeeded: "#34d399",
    partial: "#f59e0b",
    failed: "#ef4444",
    blocked: "#8b5cf6",
    timed_out: "#f97316",
    cancelled: "#6b7280",
  };

  return (
    <div className="mt-3 rounded-2xl border border-line bg-white/[0.03] p-4">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-[13px] font-medium text-text1">Orchestrated Missions</span>
        <span className="text-[11px] text-text3">{hasActiveMissions ? "live" : "LOT 12"}</span>
      </div>
      {loading && <div className="py-4 text-center text-[12px] text-text3">Loading…</div>}
      {error && <div className="py-4 text-center text-[12px] text-bad">{error}</div>}
      {!loading && !error && missions.length === 0 && (
        <div className="py-4 text-center text-[12px] text-text3">
          No orchestrated missions yet.
        </div>
      )}
      <div className="space-y-1.5">
        {missions.map((m) => {
          const steps = (m.declaration as { steps?: unknown[] }).steps?.length ?? 0;
          const cancellable = m.state === "pending" || m.state === "running" || m.state === "cancel_requested";
          const isOpen = expanded === m.id;
          return (
            <div key={m.id}>
              <div className="flex items-center gap-2 text-[12px]">
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ background: stateColor[m.state] ?? "#5b6275" }}
                />
                <span className="flex-1 truncate text-text1">{m.goal}</span>
                <button
                  onClick={() => setExpanded(isOpen ? null : m.id)}
                  className="shrink-0 rounded px-1.5 py-0.5 text-[10px] text-text3 hover:bg-white/5 transition-colors"
                  title={isOpen ? "Masquer les étapes" : "Afficher le journal des étapes"}
                  aria-expanded={isOpen}
                >
                  {steps} steps {isOpen ? "▴" : "▾"}
                </button>
                <span
                  className="rounded px-1.5 py-0.5 text-[10px] capitalize"
                  style={{ background: `${stateColor[m.state]}22`, color: stateColor[m.state] }}
                >
                  {m.state}
                </span>
                {cancellable && (
                  <button
                    onClick={() => handleCancel(m.id)}
                    disabled={cancelling === m.id}
                    className="shrink-0 rounded px-1.5 py-0.5 text-[10px] text-bad hover:bg-bad/10 transition-colors disabled:opacity-40"
                    title="Annuler la mission"
                  >
                    {cancelling === m.id ? "..." : "Cancel"}
                  </button>
                )}
              </div>
              {isOpen && <StepJournalPanel missionId={m.id} active={!TERMINAL.has(m.state)} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * LOT 16 — Step execution journal panel.
 * Loads steps on mount, polls while the mission is active, and renders each step's
 * state, tool, duration and sanitized error. Handles loading / empty / error states.
 */
function StepJournalPanel({ missionId, active }: { missionId: string; active: boolean }) {
  const [steps, setSteps] = useState<StepJournalEntry[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const stepColor: Record<string, string> = {
    pending: "#5b6275",
    running: "#22d3ee",
    succeeded: "#34d399",
    failed: "#ef4444",
    blocked: "#8b5cf6",
    cancelled: "#6b7280",
  };

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    const load = () =>
      getMissionStepJournal(missionId)
        .then((r) => {
          if (alive) {
            setSteps(r.steps);
            setLoading(false);
          }
        })
        .catch((e) => {
          if (alive) {
            setError(e.message ?? "Erreur journal");
            setLoading(false);
          }
        });
    load();
    // Poll while the mission is non-terminal (reuse the 3s cadence of the parent)
    if (!active) return () => { alive = false; };
    const interval = setInterval(load, 3000);
    return () => {
      alive = false;
      clearInterval(interval);
    };
  }, [missionId, active]);

  const fmtDuration = (ms: number | null) => {
    if (ms === null) return "—";
    if (ms < 1000) return `${ms}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
  };

  return (
    <div className="ml-5 mt-1.5 mb-1 rounded-xl border border-line bg-black/20 p-2.5">
      {loading && <div className="py-2 text-center text-[11px] text-text3">Chargement des étapes…</div>}
      {error && <div className="py-2 text-center text-[11px] text-bad">{error}</div>}
      {!loading && !error && steps && steps.length === 0 && (
        <div className="py-2 text-center text-[11px] text-text3">Aucune étape journalisée.</div>
      )}
      {!loading && !error && steps && steps.length > 0 && (
        <div className="space-y-1">
          {steps.map((s) => (
            <div key={s.stepId} className="flex flex-col gap-0.5">
              <div className="flex items-center gap-2 text-[11px]">
                <span className="w-4 shrink-0 tabular-nums text-text3">{s.order + 1}.</span>
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ background: stepColor[s.state] ?? "#5b6275" }}
                />
                <span className="w-28 shrink-0 truncate text-text1" title={s.tool}>{s.tool}</span>
                <span
                  className="rounded px-1.5 py-0.5 text-[9px] capitalize"
                  style={{ background: `${stepColor[s.state] ?? "#5b6275"}22`, color: stepColor[s.state] ?? "#5b6275" }}
                >
                  {s.state}
                </span>
                <span className="flex-1" />
                <span className="shrink-0 tabular-nums text-text3">{fmtDuration(s.durationMs)}</span>
              </div>
              {s.error && (
                <div
                  className="ml-6 truncate text-[10px] text-bad"
                  title={`${s.error.code}: ${s.error.message}`}
                >
                  {s.error.code} — {s.error.message}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
