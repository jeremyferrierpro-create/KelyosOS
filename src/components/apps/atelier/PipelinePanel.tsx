"use client";

/**
 * specs/069 T022 — le stepper du pipeline Atelier.
 *
 * Six étapes fixes (specify → deliver), la « saisie » du brief est un
 * préalable HORS stepper (elle crée le projet, elle n'est pas une étape).
 * Chaque ligne montre l'état réel, l'artefact produit et la raison de
 * blocage quand elle existe — jamais un état optimiste inventé.
 *
 * Reprise gouvernée : `blocked`/`failed` → bouton « Relancer » qui
 * appelle `runStep` (transition atomique depuis `blocked`/`failed`).
 * Le polling 3 s vit dans `Atelier.tsx` et ne tourne que si `running`.
 */
import { PIPELINE_STEPS, type StepKey, type StepState } from "@/lib/atelier/pipeline-steps";
import type { ProjectDetail } from "@/lib/atelier/client";

const STEP_LABELS: Record<StepKey, string> = {
  specify: "Spécifier",
  plan: "Planifier",
  tasks: "Tâches",
  generate: "Générer",
  verify: "Vérifier",
  deliver: "Livrer",
};

const STEP_DESC: Record<StepKey, string> = {
  specify: "docs/cdc.md",
  plan: "docs/planning.md + docs/architecture.md",
  tasks: "docs/tasks.md",
  generate: "code scaffoldé",
  verify: "docs/verification.md",
  deliver: "PDF · ZIP · GitHub",
};

const STATE_STYLE: Record<StepState, string> = {
  pending: "border-white/10 text-text2",
  running: "border-sky-400/50 text-sky-200",
  done: "border-emerald-400/50 text-emerald-200",
  blocked: "border-amber-400/50 text-amber-200",
  failed: "border-rose-400/50 text-rose-200",
};

export default function PipelinePanel({
  detail,
  anyRunning,
  onRunStep,
}: {
  detail: ProjectDetail;
  anyRunning: boolean;
  onRunStep: (key: StepKey) => void;
}) {
  const { project, steps } = detail;

  function runnable(key: StepKey): boolean {
    const idx = PIPELINE_STEPS.indexOf(key);
    const prevDone = steps
      .filter((s) => {
        const j = PIPELINE_STEPS.indexOf(s.key as StepKey);
        // Les sous-étapes `generate.*` (spec 081) ne sont PAS des étapes
        // canoniques : indexOf = -1, elles ne bloquent pas le stepper.
        return j >= 0 && j < idx;
      })
      .every((s) => s.state === "done");
    const self = steps.find((s) => s.key === key);
    return prevDone && self !== undefined && self.state !== "done" && self.state !== "running";
  }

  const current = steps.find((s) => s.state === "running" || s.state === "blocked" || s.state === "failed");

  return (
    <section aria-label="Pipeline" data-testid="pipeline-panel" className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <span className="rounded-full border border-white/10 px-3 py-1 text-text2">stage : <span className="font-mono text-text0">{project.stage}</span></span>
        {current && (
          <span className={`rounded-full border px-3 py-1 ${STATE_STYLE[current.state as StepState]}`}>
            étape courante : {STEP_LABELS[current.key as StepKey] ?? current.key} ({current.state})
          </span>
        )}
      </div>

      {/* La saisie du brief est un préalable, pas une étape du stepper. */}
      <details className="rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2 text-[12px] text-text2">
        <summary className="cursor-pointer font-medium text-text1">Saisie — brief du projet</summary>
        <dl className="mt-2 grid gap-1">
          <div><dt className="inline font-semibold">Idée : </dt><dd className="inline">{project.brief.idea}</dd></div>
          <div><dt className="inline font-semibold">Domaine : </dt><dd className="inline">{project.brief.domain}</dd></div>
          <div><dt className="inline font-semibold">Style : </dt><dd className="inline">{project.brief.style} · {project.brief.colors}</dd></div>
          <div><dt className="inline font-semibold">Objectif : </dt><dd className="inline">{project.brief.goal}</dd></div>
          {project.brief.constraints && <div><dt className="inline font-semibold">Contraintes : </dt><dd className="inline">{project.brief.constraints}</dd></div>}
        </dl>
      </details>

      <ol className="grid gap-2">
        {PIPELINE_STEPS.map((key) => {
          const s = steps.find((x) => x.key === key);
          if (!s) return null;
          const state = s.state as StepState;
          return (
            <li key={s.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 px-3 py-2">
              <span className={`w-24 shrink-0 rounded-full border px-2.5 py-0.5 text-center text-[11px] font-semibold uppercase tracking-wide ${STATE_STYLE[state]}`}>
                {state}
              </span>
              <span className="text-[13px] font-medium">{STEP_LABELS[key]}</span>
              <span className="font-mono text-[11px] text-text2">{key}</span>
              <span className="hidden text-[11px] text-text2 md:inline">{STEP_DESC[key]}</span>
              {s.attempts > 1 && <span className="text-[11px] text-text2">×{s.attempts}</span>}
              {s.blockedReason && <span className="text-[11px] text-amber-200" data-testid={`blocked-${key}`}>{s.blockedReason}</span>}
              {s.artifactRef && <span className="truncate font-mono text-[11px] text-text2">→ {s.artifactRef}</span>}
              <button
                onClick={() => onRunStep(key)}
                disabled={!runnable(key) || anyRunning}
                className="ml-auto rounded-full border border-white/10 px-3 py-1 text-[12px] transition hover:bg-white/[0.09] disabled:opacity-30"
                data-testid={`run-${key}`}
              >
                {state === "failed" || state === "blocked" ? "Relancer" : "Lancer"}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
