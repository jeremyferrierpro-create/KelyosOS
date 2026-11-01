"use client";

import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useKelyos, type GovernedCancelOutcome, type GovernedContinuationProposalOutcome, type GovernedContinuationAcceptOutcome } from "@/store/useKelyos";
import { AGENTS, AGENT_LIST } from "@/lib/agents";
import type { Mission, Subtask } from "@/lib/types";
import AgentAvatar from "@/components/ui/AgentAvatar";
import Markdown from "@/components/ui/Markdown";
import Icon from "@/components/ui/Icon";
import AgentGraph from "./AgentGraph";

const EXAMPLES = [
  "Research and compare the top 3 CRMs for a startup",
  "Build a landing page for a habit-tracking app",
  "Plan and write a 6-email onboarding sequence",
];

function StatusChip({ status }: { status: Subtask["status"] }) {
  const map = {
    queued: { label: "Queued", color: "#5b6275", icon: "Clock" },
    running: { label: "Working", color: "#22d3ee", icon: "Loader" },
    done: { label: "Done", color: "#34d399", icon: "Check" },
    failed: { label: "Failed", color: "#fb7185", icon: "X" },
  }[status];
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
      style={{ background: `${map.color}22`, color: map.color }}
    >
      <Icon
        name={map.icon}
        size={10}
        className={status === "running" ? "animate-spin-slow" : ""}
      />
      {map.label}
    </span>
  );
}

function MissionView({ mission }: { mission: Mission }) {
  return (
    <div className="space-y-3">
      {mission.subtasks.map((t, i) => {
        const ag = AGENTS[t.agentId];
        return (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className="relative pl-7"
          >
            {/* connector */}
            {i < mission.subtasks.length - 1 && (
              <span className="absolute left-[11px] top-7 h-[calc(100%+0.75rem)] w-px bg-line" />
            )}
            <span
              className="absolute left-1.5 top-1 h-3.5 w-3.5 rounded-full border-2"
              style={{
                borderColor: ag.color,
                background:
                  t.status === "done"
                    ? ag.color
                    : t.status === "running"
                      ? `${ag.color}66`
                      : "var(--bg-1)",
              }}
            />
            <div
              className="rounded-2xl border p-3"
              style={{
                borderColor: t.status === "running" ? `${ag.color}55` : "var(--line)",
                background:
                  t.status === "running" ? `${ag.color}0d` : "rgba(255,255,255,0.02)",
              }}
            >
              <div className="flex items-center gap-2.5">
                <AgentAvatar id={t.agentId} size={30} status={t.status === "running" ? "working" : t.status === "done" ? "done" : "idle"} />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-text0">{t.title}</div>
                  <div className="text-[11px] text-text3">
                    {ag.name} · {ag.role}
                  </div>
                </div>
                <StatusChip status={t.status} />
              </div>
              {t.output && (
                <div className="mt-2.5 max-h-56 overflow-y-auto rounded-xl bg-black/20 p-3 scroll-thin">
                  <Markdown text={t.output} />
                  {t.status === "running" && <span className="caret" />}
                </div>
              )}
            </div>
          </motion.div>
        );
      })}

      {mission.status === "done" && (
        <div className="ml-7 rounded-2xl border border-good/30 bg-good/5 p-3">
          <div className="mb-1 flex items-center gap-2 text-[12px] font-semibold text-good">
            <Icon name="CircleCheck" size={14} /> Mission complete
          </div>
          <Markdown text={mission.result} />
        </div>
      )}
    </div>
  );
}

export default function Agents() {
  const missions = useKelyos((s) => s.missions);
  const activeMissionId = useKelyos((s) => s.activeMissionId);
  const status = useKelyos((s) => s.agentStatus);
  const bus = useKelyos((s) => s.bus);
  const runMission = useKelyos((s) => s.runMission);
  const runGovernedMission = useKelyos((s) => s.runGovernedMission);
  const runGovernedOrchestrated = useKelyos((s) => s.runGovernedOrchestrated);
  const cancelGovernedOrchestrated = useKelyos((s) => s.cancelGovernedOrchestrated);
  const proposeGovernedContinuation = useKelyos((s) => s.proposeGovernedContinuation);
  const acceptGovernedContinuation = useKelyos((s) => s.acceptGovernedContinuation);

  const [prompt, setPrompt] = useState("");
  const [view, setView] = useState<"pipeline" | "graph">("pipeline");
  // Feature 003 (LOT 19) — issue réelle de la dernière commande d'annulation.
  const [cancelOutcome, setCancelOutcome] = useState<GovernedCancelOutcome | null>(null);
  const [cancelling, setCancelling] = useState(false);
  // Feature 004 (LOT 20) — proposition de reprise contrôlée et issue d'acceptation,
  // toutes deux retournées telles quelles par le kernel (aucune réinterprétation UI).
  const [continuation, setContinuation] = useState<GovernedContinuationProposalOutcome | null>(null);
  const [continuationAccept, setContinuationAccept] = useState<GovernedContinuationAcceptOutcome | null>(null);
  const [proposing, setProposing] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const busFeedRef = useRef<HTMLDivElement>(null);
  const running = activeMissionId != null;
  const mission = missions[0];

  useEffect(() => {
    busFeedRef.current?.scrollTo({ top: busFeedRef.current.scrollHeight });
  }, [bus]);

  const launch = (p: string) => {
    const t = p.trim();
    if (!t || running) return;
    setPrompt("");
    runMission(t);
  };

  // Phase 4: explicit trigger of the governed kernel path (real read-only tool +
  // persistence). Coexists with the simulated dispatch; never a silent fallback.
  const launchGoverned = (p: string) => {
    const t = p.trim();
    if (!t || running) return;
    setPrompt("");
    runGovernedMission(t);
  };

  // Feature 003 (LOT 19): explicit trigger of the MULTI-STEP governed orchestration
  // (Operator Core) — deterministic read-only plan, real journal, honest rendering.
  // Same guards as the other launchers: busy lock + disabled buttons prevent doubles.
  const launchGovernedOrchestrated = (p: string) => {
    const t = p.trim();
    if (!t || running) return;
    setPrompt("");
    setCancelOutcome(null);
    setContinuation(null);
    setContinuationAccept(null);
    void runGovernedOrchestrated(t);
  };

  // Feature 003 (LOT 19): cancel the running orchestrated mission through the kernel
  // cancel route. The REAL outcome (accepted / refused / error) is displayed as-is —
  // a refusal is never presented as a cancellation success.
  const cancelOrchestrated = async () => {
    if (!mission?.orchestrated || !mission.remoteId || mission.status !== "running") return;
    setCancelling(true);
    try {
      setCancelOutcome(await cancelGovernedOrchestrated(mission.remoteId));
    } finally {
      setCancelling(false);
    }
  };

  // Feature 004 (LOT 20): request the kernel's continuation PROPOSAL for a finished,
  // non-succeeded orchestrated mission. Read-only — computed from persisted mission +
  // step journal. Ineligibility (409) is displayed as returned, never hidden.
  const proposeContinuation = async () => {
    if (!mission?.orchestrated || !mission.remoteId) return;
    setProposing(true);
    setContinuationAccept(null);
    try {
      setContinuation(await proposeGovernedContinuation(mission.remoteId));
    } finally {
      setProposing(false);
    }
  };

  // Feature 004 (LOT 20): explicit operator acceptance — the kernel creates the child
  // mission through the SAME governed submit path (202). No overrides are fabricated
  // here: the replayed plan is exactly the declared one, dangling `$ref` included;
  // their honest failure (REF_NOT_FOUND) is warned about, never silently "fixed".
  const acceptContinuationPlan = async () => {
    if (!mission?.orchestrated || !mission.remoteId) return;
    setAccepting(true);
    try {
      setContinuationAccept(await acceptGovernedContinuation(mission.remoteId));
    } finally {
      setAccepting(false);
    }
  };

  // Reprise contrôlée : uniquement une mission orchestrée identifiée côté kernel,
  // terminal NON réussie (le store rend partial/failed/blocked/timed_out/cancelled ↦ failed).
  const continuable =
    !!mission?.orchestrated && !!mission.remoteId && mission.status === "failed" && !running;

  return (
    <div className="flex h-full bg-bg1/40">
      {/* roster */}
      <div className="hidden w-44 shrink-0 flex-col border-r border-line p-3 sm:flex">
        <div className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-text3">
          The Team
        </div>
        <div className="space-y-1.5">
          {AGENT_LIST.map((a) => (
            <div key={a.id} className="flex items-center gap-2.5 rounded-xl p-1.5">
              <AgentAvatar id={a.id} size={30} status={status[a.id]} />
              <div className="min-w-0">
                <div className="text-[12px] font-medium text-text0">{a.name}</div>
                <div className="truncate text-[10px] text-text3">{a.role}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* main */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="border-b border-line p-3">
          <div className="flex items-center gap-2 rounded-2xl bg-white/[0.05] p-1.5">
            <Icon name="Wand2" size={16} className="ml-2 text-text3" />
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && launch(prompt)}
              disabled={running}
              placeholder={running ? "Team is working…" : "Give the team a mission…"}
              className="flex-1 bg-transparent px-1 py-1.5 text-[13px] text-text0 outline-none placeholder:text-text3 disabled:opacity-60"
            />
            <button
              onClick={() => launchGoverned(prompt)}
              disabled={running || !prompt.trim()}
              title="Exécuter via le noyau gouverné (outil réel en lecture seule + persistance)"
              className="flex items-center gap-1.5 rounded-xl border border-line px-3 py-1.5 text-[12px] font-medium text-text1 hover:bg-white/5 disabled:opacity-40"
            >
              <Icon name="Workflow" size={14} />
              Noyau
            </button>
            <button
              onClick={() => launchGovernedOrchestrated(prompt)}
              disabled={running || !prompt.trim()}
              data-testid="orchestrated-launch"
              title="Lancer une mission orchestrée réelle via l'Operator Core (noyau gouverné multi-étapes, plan déterministe en lecture seule, journal d'étapes)"
              className="flex items-center gap-1.5 rounded-xl border border-accent/40 bg-accent/10 px-3 py-1.5 text-[12px] font-medium text-text0 hover:bg-accent/20 disabled:opacity-40"
            >
              <Icon name="Network" size={14} />
              Orchestré
            </button>
            <button
              onClick={() => launch(prompt)}
              disabled={running || !prompt.trim()}
              className="flex items-center gap-1.5 rounded-xl accent-grad px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-40"
            >
              {running ? (
                <Icon name="Loader" size={14} className="animate-spin-slow" />
              ) : (
                <Icon name="Play" size={14} />
              )}
              {running ? "Running" : "Dispatch"}
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
          {mission ? (
            <>
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-[14px] font-semibold text-text0">{mission.title}</div>
                  <div className="text-[11px] text-text3">
                    {mission.governed
                      ? mission.orchestrated
                        ? "Operator Core · orchestré réel (non simulé)"
                        : "Noyau gouverné · réel"
                      : mission.engine === "local"
                        ? "Local LLM"
                        : mission.engine === "real"
                          ? "Live LLM"
                          : "Simulated"}{" "}
                    ·{" "}
                    {mission.subtasks.length} steps
                    {missions.length > 1 && ` · ${missions.length} this session`}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {/* Feature 003 (LOT 19): real cancel command, only while the
                      orchestrated mission is non-terminal and kernel-identified. */}
                  {mission.orchestrated && mission.status === "running" && mission.remoteId && (
                    <button
                      onClick={cancelOrchestrated}
                      disabled={cancelling}
                      data-testid="orchestrated-cancel"
                      title="Demander l'annulation réelle de cette mission orchestrée au kernel (issue démontrée ou incertaine, jamais simulée)"
                      className="flex items-center gap-1.5 rounded-lg border border-warn/40 px-2.5 py-1.5 text-[11px] text-warn hover:bg-warn/10 disabled:opacity-40"
                    >
                      <Icon
                        name={cancelling ? "Loader" : "Ban"}
                        size={12}
                        className={cancelling ? "animate-spin-slow" : ""}
                      />
                      {cancelling ? "Annulation…" : "Annuler"}
                    </button>
                  )}
                  {/* Feature 004 (LOT 20): reprise contrôlée — lecture seule d'une
                      proposition calculée par le kernel depuis les preuves persistées. */}
                  {continuable && (
                    <button
                      onClick={proposeContinuation}
                      disabled={proposing}
                      data-testid="orchestrated-continuation"
                      title="Demander au kernel une proposition de reprise (calculée sur la mission + le journal persistés ; aucune exécution déclenchée)"
                      className="flex items-center gap-1.5 rounded-lg border border-accent/40 px-2.5 py-1.5 text-[11px] text-accent hover:bg-accent/10 disabled:opacity-40"
                    >
                      <Icon
                        name={proposing ? "Loader" : "RotateCcw"}
                        size={12}
                        className={proposing ? "animate-spin-slow" : ""}
                      />
                      {proposing ? "Calcul…" : "Proposer une reprise"}
                    </button>
                  )}
                  {mission.status === "done" && !running && (
                    <button
                      onClick={() => launch(mission.prompt)}
                      className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-[11px] text-text1 hover:bg-white/5"
                      title="Replay this mission"
                    >
                      <Icon name="RotateCcw" size={12} /> Replay
                    </button>
                  )}
                  <div className="flex gap-0.5 rounded-lg bg-white/5 p-0.5">
                    {(["pipeline", "graph"] as const).map((v) => (
                      <button
                        key={v}
                        onClick={() => setView(v)}
                        className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] capitalize ${
                          view === v ? "bg-accent text-white" : "text-text2 hover:text-text0"
                        }`}
                      >
                        <Icon name={v === "graph" ? "Workflow" : "ListTree"} size={12} />
                        {v}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              {/* Feature 003 (LOT 19): real cancel outcome, displayed verbatim.
                  A refusal (terminal mission, auth, unknown id) is never rendered
                  as a cancellation success. */}
              {cancelOutcome && (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="cancel-outcome"
                  className="mb-3 rounded-xl border p-2.5 text-[11px]"
                  style={{
                    borderColor:
                      cancelOutcome.kind === "accepted" ? "#22d3ee55" : "#fb718555",
                    background:
                      cancelOutcome.kind === "accepted" ? "#22d3ee0d" : "#fb71850d",
                    color: cancelOutcome.kind === "accepted" ? "#22d3ee" : "#fb7185",
                  }}
                >
                  {cancelOutcome.kind === "accepted"
                    ? `Annulation acceptée par le kernel — état ${cancelOutcome.state}. ${cancelOutcome.message} L'issue finale (annulée/incertaine) sera rendue par la relecture, jamais comme un succès.`
                    : `Annulation refusée — code ${cancelOutcome.code} : ${cancelOutcome.message}`}
                </div>
              )}
              {/* Feature 004 (LOT 20): continuation proposal panel — the kernel's
                  computation displayed verbatim: reused steps (with their journal
                  proof), replayed steps, and honest warnings (dangling $ref). An
                  ineligibility or kernel refusal is rendered as returned, never as
                  a success. Acceptance is an explicit operator click. */}
              {continuation && (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="continuation-proposal"
                  className="mb-3 rounded-xl border border-accent/40 bg-accent/5 p-3 text-[11px] text-text1"
                >
                  {continuation.kind === "accepted" ? (
                    continuation.proposal.proposal.eligible ? (
                      <div className="space-y-1.5">
                        <div className="font-semibold text-text0">
                          Proposition de reprise — parent {continuation.proposal.parentMissionId.slice(0, 8)} ({continuation.proposal.proposal.parentState})
                        </div>
                        <div>
                          Étapes réutilisées (preuve au journal, non ré-exécutées) :{" "}
                          {continuation.proposal.proposal.reusedStepIds.join(", ") || "aucune"}
                        </div>
                        <div>
                          Étapes à rejouer :{" "}
                          {continuation.proposal.proposal.replaySteps.map((s) => `${s.id} (${s.tool})`).join(", ")}
                        </div>
                        {Object.keys(continuation.proposal.proposal.droppedDependsOn).length > 0 && (
                          <div className="text-text3">
                            Dépendances retirées (étapes déjà prouvées) :{" "}
                            {Object.entries(continuation.proposal.proposal.droppedDependsOn)
                              .map(([k, v]) => `${k}←${v.join("/")}`)
                              .join(", ")}
                          </div>
                        )}
                        {continuation.proposal.proposal.danglingRefs.length > 0 && (
                          <div className="text-warn">
                            Références pendantes $ref vers des étapes non ré-exécutées :{" "}
                            {continuation.proposal.proposal.danglingRefs.join(", ")} — l&apos;échec
                            REF_NOT_FOUND sera rendu honnêtement sauf correction explicite
                            (l&apos;UI ne devine aucun correctif).
                          </div>
                        )}
                        <button
                          onClick={acceptContinuationPlan}
                          disabled={accepting}
                          data-testid="orchestrated-continuation-accept"
                          className="mt-1 flex items-center gap-1.5 rounded-lg border border-good/40 px-2.5 py-1.5 text-[11px] text-good hover:bg-good/10 disabled:opacity-40"
                        >
                          <Icon
                            name={accepting ? "Loader" : "Check"}
                            size={12}
                            className={accepting ? "animate-spin-slow" : ""}
                          />
                          {accepting ? "Création de la mission enfant…" : "Accepter la reprise (mission enfant gouvernée)"}
                        </button>
                      </div>
                    ) : (
                      <div>
                        Reprise refusée par le kernel — motif{" "}
                        <code>{continuation.proposal.proposal.reason}</code> (parent{" "}
                        {continuation.proposal.proposal.parentState}). Aucune exécution automatique.
                      </div>
                    )
                  ) : (
                    <div className="text-rose-400">
                      Proposition refusée — code {continuation.code} : {continuation.message}
                    </div>
                  )}
                </div>
              )}
              {/* Feature 004 (LOT 20): acceptance outcome, displayed as returned. */}
              {continuationAccept && (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="continuation-outcome"
                  className="mb-3 rounded-xl border p-2.5 text-[11px]"
                  style={{
                    borderColor:
                      continuationAccept.kind === "accepted" ? "#34d39955" : "#fb718555",
                    background:
                      continuationAccept.kind === "accepted" ? "#34d3990d" : "#fb71850d",
                    color: continuationAccept.kind === "accepted" ? "#34d399" : "#fb7185",
                  }}
                >
                  {continuationAccept.kind === "accepted"
                    ? `Reprise acceptée — ${continuationAccept.message} L'enfant est piloté par le même noyau gouverné ; son issue sera rendue par relecture, jamais simulée.`
                    : `Reprise refusée — code ${continuationAccept.code} : ${continuationAccept.message}`}
                </div>
              )}
              {view === "graph" ? (
                <AgentGraph mission={mission} />
              ) : (
                <MissionView mission={mission} />
              )}
            </>
          ) : (
            <div className="grid h-full place-items-center">
              <div className="max-w-sm text-center">
                <div className="mx-auto mb-4 flex w-fit gap-1.5">
                  {AGENT_LIST.slice(0, 7).map((a) => (
                    <AgentAvatar key={a.id} id={a.id} size={28} />
                  ))}
                </div>
                <h3 className="text-[15px] font-semibold">Your AI team is ready</h3>
                <p className="mt-1 text-[12px] text-text2">
                  Hand them a goal and watch Atlas plan it, the specialists build
                  it, and Echo review it — live.
                </p>
                <div className="mt-4 space-y-2">
                  {EXAMPLES.map((e) => (
                    <button
                      key={e}
                      onClick={() => launch(e)}
                      className="block w-full rounded-xl border border-line bg-white/[0.03] p-2.5 text-left text-[12px] text-text1 hover:border-accent/50 hover:bg-accent/10"
                    >
                      {e}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* activity bus */}
      <div className="hidden w-52 shrink-0 flex-col border-l border-line md:flex">
        <div className="border-b border-line px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-text3">
          Activity
        </div>
        <div ref={busFeedRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 scroll-thin">
          <AnimatePresence initial={false}>
            {bus.slice(-40).map((m) => {
              const ag = m.from === "system" ? null : AGENTS[m.from];
              return (
                <motion.div
                  key={m.id}
                  initial={{ opacity: 0, x: 10 }}
                  animate={{ opacity: 1, x: 0 }}
                  className="flex gap-2 text-[11px]"
                >
                  <span
                    className="mt-0.5 h-2 w-2 shrink-0 rounded-full"
                    style={{ background: ag?.color || "#5b6275" }}
                  />
                  <div className="min-w-0">
                    <span className="font-medium text-text1">{ag?.name || "System"}</span>{" "}
                    <span className="text-text3">{m.text}</span>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
          {bus.length === 0 && (
            <div className="pt-6 text-center text-[11px] text-text3">
              Agent chatter shows up here.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
