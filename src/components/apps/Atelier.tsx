"use client";

/**
 * specs/069 T016 — l'Atelier : usine à projet web (app id stable `production`).
 *
 * Coquille à onglets : Brief (création) · Pipeline (6 étapes) · Docs
 * (Markdown éditable) · Code · Livraison (réservés aux phases 4-7) ·
 * Activité (l'ancien hub Production, lecture seule, conservé tel quel).
 *
 * L'en-tête projet n'affiche que des COMPTEURS RÉELS lus depuis
 * `GET /api/atelier/projects/[id]` : étapes done/total et docs générés —
 * jamais un pourcentage inventé. Le polling (3 s) ne tourne que lorsqu'une
 * étape est `running` : l'UI ne martèle pas l'API pour rien.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { atelierApi, type ProjectDetail, type ProjectListItem } from "@/lib/atelier/client";
import { PIPELINE_STEPS, type StepKey } from "@/lib/atelier/pipeline-steps";
import BriefPanel from "./atelier/BriefPanel";
import CodePanel from "./atelier/CodePanel";
import DeliverPanel from "./atelier/DeliverPanel";
import DocsPanel from "./atelier/DocsPanel";
import PipelinePanel from "./atelier/PipelinePanel";
import PreviewPanel from "./atelier/PreviewPanel";
import Production from "./Production";

const STEP_LABELS: Record<StepKey, string> = {
  specify: "Spécifier",
  plan: "Planifier",
  tasks: "Tâches",
  generate: "Générer",
  verify: "Vérifier",
  deliver: "Livrer",
};

type Tab = "brief" | "pipeline" | "docs" | "code" | "preview" | "deliver" | "activity";

export default function Atelier() {
  const [projects, setProjects] = useState<ProjectListItem[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [tab, setTab] = useState<Tab>("brief");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const refreshList = useCallback(async () => {
    try {
      setProjects(await atelierApi.listProjects());
    } catch {
      /* liste indisponible : l'erreur est dite par le détail, pas inventée ici */
    }
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    try {
      setDetail(await atelierApi.getProject(id));
      setError("");
    } catch (e) {
      setDetail(null);
      setError(e instanceof Error ? e.message : "Projet illisible.");
    }
  }, []);

  useEffect(() => {
    void refreshList();
  }, [refreshList]);

  // Polling borné : uniquement tant qu'une étape est `running`.
  useEffect(() => {
    const running = detail?.steps.some((s) => s.state === "running") ?? false;
    if (running && currentId) {
      pollRef.current = setInterval(() => void loadDetail(currentId), 3000);
    }
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = null;
    };
  }, [detail, currentId, loadDetail]);

  function selectProject(id: string) {
    setCurrentId(id);
    setNotice("");
    void loadDetail(id);
    setTab("pipeline");
  }

  async function runStep(key: StepKey) {
    if (!currentId) return;
    setError("");
    setNotice("");
    try {
      await atelierApi.runStep(currentId, key);
      setNotice(`Étape « ${STEP_LABELS[key]} » lancée.`);
      await loadDetail(currentId);
      void refreshList();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Lancement refusé.");
      await loadDetail(currentId);
    }
  }

  const stepsDone = detail?.steps.filter((s) => s.state === "done").length ?? 0;
  const stepsTotal = detail?.steps.length ?? PIPELINE_STEPS.length;
  const docsTotal = detail?.docs.length ?? 0;
  const filesTotal = detail?.files.length ?? 0;
  const anyRunning = detail?.steps.some((s) => s.state === "running") ?? false;

  const TABS: Array<{ id: Tab; label: string }> = [
    { id: "brief", label: "Brief" },
    { id: "pipeline", label: "Pipeline" },
    { id: "docs", label: "Docs" },
    { id: "code", label: "Code" },
    { id: "preview", label: "Preview" },
    { id: "deliver", label: "Livraison" },
    { id: "activity", label: "Activité" },
  ];

  return (
    <div data-testid="atelier-app" className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto bg-[#05060a] p-5 text-text0">
      <header className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-orange-400 to-amber-500 text-lg font-bold text-white shadow-lg">⚒</div>
          <div>
            <h1 className="text-[19px] font-bold leading-tight">Atelier</h1>
            <p className="text-[11px] text-text2">Usine à projet web — brief → CDC → plan → code → livraison</p>
          </div>
        </div>
        {detail && (
          <div className="ml-auto flex flex-wrap items-center gap-2 text-[12px]">
            <span className="rounded-full border border-white/10 px-3 py-1 text-text1">
              {detail.project.name}
            </span>
            <span className="rounded-full border border-white/10 px-3 py-1 text-text2" data-testid="atelier-counters">
              {stepsDone}/{stepsTotal} étapes · {docsTotal} docs · {filesTotal} fichiers
            </span>
            {anyRunning && <span className="rounded-full border border-sky-400/40 px-3 py-1 text-sky-200">étape en cours…</span>}
          </div>
        )}
      </header>

      <nav role="tablist" aria-label="Sections Atelier" className="flex flex-wrap gap-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-full px-3 py-1.5 text-[12px] transition ${
              tab === t.id ? "bg-gradient-to-r from-orange-400 to-amber-500 font-semibold text-white" : "text-text2 hover:bg-white/[0.06]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {error && <div role="alert" className="rounded-2xl border border-rose-400/40 bg-rose-500/10 p-3 text-[12px] text-rose-200">{error}</div>}
      {notice && <div role="status" className="rounded-2xl border border-white/10 bg-white/[0.05] p-3 text-[12px] text-text1">{notice}</div>}

      {tab === "brief" && (
        <BriefPanel
          projects={projects}
          currentId={currentId}
          onCreated={(id) => { void refreshList(); selectProject(id); }}
          onSelect={selectProject}
          onError={setError}
        />
      )}

      {tab === "pipeline" && (
        detail ? (
          <PipelinePanel detail={detail} anyRunning={anyRunning} onRunStep={(key) => void runStep(key)} />
        ) : (
          <p className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-[13px] text-text2">
            Sélectionnez ou créez un projet (onglet Brief) pour voir son pipeline.
          </p>
        )
      )}

      {tab === "docs" &&
        (detail ? (
          <DocsPanel projectId={detail.project.id} docs={detail.docs} onChanged={() => { void loadDetail(detail.project.id); void refreshList(); }} />
        ) : (
          <p className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-[13px] text-text2">
            Sélectionnez un projet pour voir ses documents.
          </p>
        ))}

      {tab === "code" &&
        (detail ? (
          <CodePanel detail={detail} onError={setError} />
        ) : (
          <p className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-[13px] text-text2">
            Sélectionnez un projet pour voir son code généré.
          </p>
        ))}

      {tab === "preview" &&
        (detail ? (
          <PreviewPanel projectId={detail.project.id} />
        ) : (
          <p className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-[13px] text-text2">
            Sélectionnez un projet pour prévisualiser le code généré.
          </p>
        ))}

      {tab === "deliver" &&
        (detail ? (
          <DeliverPanel
            projectId={detail.project.id}
            deliveredAt={detail.project.deliveredAt}
            onChanged={() => { void loadDetail(detail.project.id); void refreshList(); }}
          />
        ) : (
          <p className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-[13px] text-text2">
            Sélectionnez un projet pour gérer sa livraison.
          </p>
        ))}

      {tab === "activity" && <Production />}
    </div>
  );
}
