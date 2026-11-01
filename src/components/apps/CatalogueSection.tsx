"use client";

/**
 * KelyOS — LOT 22 · Section « Catalogue » du Dashboard (moteurs & skills).
 *
 * Héberge la consultation des catalogues RUNTIME RÉELS à l'INTÉRIEUR du cockpit
 * existant (pas de nouvelle application, pas de nouvelle navigation, pas de
 * tableau de bord parallèle — LOT 22 §2/§9). Elle réutilise le panneau déjà
 * établi du Dashboard (précédent : `OrchestratedSection`, LOT 7), ses cartes,
 * ses tokens visuels et son composant `Icon`.
 *
 * Contenu STRICTEMENT INFORMATIF :
 *   - Moteurs : les entrées réelles de /api/runtime/engines — les 28 moteurs
 *     audités + le KelyOS Integrity Engine (prouvé, ADR-0003 réversibilité).
 *     Statuts réels, dépendances, limitations. Aucun bouton d'exécution, aucune
 *     auto-exécution.
 *   - Skills : inventaire de /api/runtime/catalogue/skills projeté SANITISÉ (ni
 *     chemin ni script). Aucune action, aucun contournement de gouvernance.
 */

import { useEffect, useMemo, useState } from "react";
import Icon from "@/components/ui/Icon";
import {
  fetchEngines,
  fetchSkills,
  filterEngines,
  filterSkills,
  engineStatuses,
  skillCategories,
  engineTone,
  skillAvailability,
  TONE_LABEL,
  TONE_COLOR,
  type EngineView,
  type SkillView,
} from "@/lib/catalogueClient";

type Tab = "engines" | "skills";

export default function CatalogueSection() {
  const [tab, setTab] = useState<Tab>("engines");

  const [engines, setEngines] = useState<EngineView[] | null>(null);
  const [engineErr, setEngineErr] = useState<string | null>(null);
  const [engineLoading, setEngineLoading] = useState(false);

  const [skills, setSkills] = useState<SkillView[] | null>(null);
  const [skillErr, setSkillErr] = useState<string | null>(null);
  const [skillLoading, setSkillLoading] = useState(false);

  // Chargement paresseux par onglet : ne requêter que la vue affichée.
  useEffect(() => {
    if (tab === "engines" && engines === null && !engineLoading && !engineErr) {
      setEngineLoading(true);
      fetchEngines()
        .then((r) => setEngines(r))
        .catch((e) => setEngineErr(e?.message ?? "Erreur de chargement des moteurs."))
        .finally(() => setEngineLoading(false));
    }
    if (tab === "skills" && skills === null && !skillLoading && !skillErr) {
      setSkillLoading(true);
      fetchSkills()
        .then((r) => setSkills(r))
        .catch((e) => setSkillErr(e?.message ?? "Erreur de chargement des skills."))
        .finally(() => setSkillLoading(false));
    }
  }, [tab, engines, skills, engineLoading, skillLoading, engineErr, skillErr]);

  return (
    <div data-testid="catalogue-section" className="mt-3 rounded-2xl border border-line bg-white/[0.03] p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium text-text1">Catalogue runtime</span>
        <div className="flex gap-0.5 rounded-lg bg-white/5 p-0.5" role="tablist" aria-label="Catalogue">
          {(["engines", "skills"] as Tab[]).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`rounded-md px-2.5 py-1 text-[11px] capitalize ${
                tab === t ? "bg-accent text-white" : "text-text2 hover:text-text0"
              }`}
            >
              {t === "engines" ? "Moteurs" : "Skills"}
            </button>
          ))}
        </div>
      </div>
      {tab === "engines" ? (
        <EnginesPanel
          engines={engines}
          loading={engineLoading}
          error={engineErr}
          onRetry={() => {
            setEngineErr(null);
            setEngines(null);
          }}
        />
      ) : (
        <SkillsPanel
          skills={skills}
          loading={skillLoading}
          error={skillErr}
          onRetry={() => {
            setSkillErr(null);
            setSkills(null);
          }}
        />
      )}
    </div>
  );
}

/* ───────────────────────── Moteurs ───────────────────────── */

function EnginesPanel({
  engines,
  loading,
  error,
  onRetry,
}: {
  engines: EngineView[] | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("ALL");

  const statuses = useMemo(() => (engines ? engineStatuses(engines) : []), [engines]);
  const shown = useMemo(
    () => (engines ? filterEngines(engines, { query, status }) : []),
    [engines, query, status],
  );

  if (loading) return <PanelState role="status" text="Chargement des moteurs…" spin />;
  if (error) return <PanelState role="alert" text={error} tone="#fb7185" onRetry={onRetry} />;
  if (engines && engines.length === 0)
    return <PanelState role="status" text="Aucun moteur dans le catalogue runtime." />;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="engine-search">
          Rechercher un moteur
        </label>
        <input
          id="engine-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Rechercher (nom, id, responsabilité)…"
          className="min-w-[180px] flex-1 rounded-lg border border-line bg-white/5 px-2.5 py-1.5 text-[12px] text-text0 outline-none placeholder:text-text3 focus:border-accent/60"
        />
        <label className="sr-only" htmlFor="engine-status">
          Filtrer par statut
        </label>
        <select
          id="engine-status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded-lg border border-line bg-white/5 px-2 py-1.5 text-[12px] text-text1 outline-none focus:border-accent/60"
        >
          <option value="ALL">Tous statuts</option>
          {statuses.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      <p className="mb-2 text-[11px] text-text3" role="status" aria-live="polite" data-testid="engine-status-caption">
        {shown.length} moteur{shown.length > 1 ? "s" : ""} affiché{shown.length > 1 ? "s" : ""} sur{" "}
        {engines?.length ?? 0} (catalogue runtime — 28 audités + moteur d&apos;intégrité prouvé, candidats fictifs 29–60 exclus).
      </p>

      {shown.length === 0 ? (
        <PanelState role="status" text="Aucun moteur ne correspond à la recherche." />
      ) : (
        <ul className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
          {shown.map((e) => (
            <EngineCard key={e.id} engine={e} />
          ))}
        </ul>
      )}
    </div>
  );
}

function EngineCard({ engine }: { engine: EngineView }) {
  const tone = engineTone(engine.implementationStatus);
  const color = TONE_COLOR[tone];
  return (
    <li data-testid="engine-card" className="rounded-xl border border-line bg-black/20 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium text-text0">{engine.name}</div>
          <div className="truncate font-mono text-[10px] text-text3">{engine.id}</div>
        </div>
        <span
          className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium"
          style={{ background: `${color}22`, color }}
        >
          {TONE_LABEL[tone]}
        </span>
      </div>

      {engine.description && <p className="mt-1.5 text-[11px] leading-snug text-text2">{engine.description}</p>}

      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] text-text3">
        <span className="rounded bg-white/5 px-1.5 py-0.5">{engine.family}</span>
        <span className="rounded bg-white/5 px-1.5 py-0.5">validation : {engine.validationStatus}</span>
        <span className="rounded bg-white/5 px-1.5 py-0.5">{engine.toolCount} outils</span>
        <span className="rounded bg-white/5 px-1.5 py-0.5">{engine.skillCount} skills</span>
      </div>

      {engine.dependencies.length > 0 && (
        <div className="mt-2 text-[10px] text-text3">
          <span className="text-text2">Dépend de : </span>
          {engine.dependencies.join(", ")}
        </div>
      )}
      {engine.limitations.length > 0 && (
        <div className="mt-1 text-[10px] text-text3">
          <span className="text-text2">Limites : </span>
          {engine.limitations.join(" · ")}
        </div>
      )}
    </li>
  );
}

/* ───────────────────────── Skills ───────────────────────── */

function SkillsPanel({
  skills,
  loading,
  error,
  onRetry,
}: {
  skills: SkillView[] | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("ALL");

  const categories = useMemo(() => (skills ? skillCategories(skills) : []), [skills]);
  const shown = useMemo(
    () => (skills ? filterSkills(skills, { query, category }) : []),
    [skills, query, category],
  );

  if (loading) return <PanelState role="status" text="Chargement des skills…" spin />;
  if (error) return <PanelState role="alert" text={error} tone="#fb7185" onRetry={onRetry} />;
  if (skills && skills.length === 0)
    return <PanelState role="status" text="Aucun skill dans le catalogue." />;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="skill-search">
          Rechercher un skill
        </label>
        <input
          id="skill-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Rechercher (nom, id, description)…"
          className="min-w-[180px] flex-1 rounded-lg border border-line bg-white/5 px-2.5 py-1.5 text-[12px] text-text0 outline-none placeholder:text-text3 focus:border-accent/60"
        />
        <label className="sr-only" htmlFor="skill-category">
          Filtrer par catégorie
        </label>
        <select
          id="skill-category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="rounded-lg border border-line bg-white/5 px-2 py-1.5 text-[12px] text-text1 outline-none focus:border-accent/60"
        >
          <option value="ALL">Toutes catégories</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      <p className="mb-2 text-[11px] text-text3" role="status" aria-live="polite" data-testid="skill-status-caption">
        {shown.length} skill{shown.length > 1 ? "s" : ""} — ressources de développement, sans droits
        propres, jamais exécutées par cette vue.
      </p>

      {shown.length === 0 ? (
        <PanelState role="status" text="Aucun skill ne correspond à la recherche." />
      ) : (
        <ul className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
          {shown.map((s) => (
            <SkillCard key={s.id} skill={s} />
          ))}
        </ul>
      )}
    </div>
  );
}

function SkillCard({ skill }: { skill: SkillView }) {
  const av = skillAvailability(skill);
  return (
    <li data-testid="skill-card" className="rounded-xl border border-line bg-black/20 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium text-text0">{skill.name}</div>
          <div className="truncate font-mono text-[10px] text-text3">{skill.id}</div>
        </div>
        <span className="shrink-0 rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-text3">
          {skill.category}
        </span>
      </div>

      {skill.description && <p className="mt-1.5 text-[11px] leading-snug text-text2">{skill.description}</p>}

      {/* Distinction honnête : disponibilité fichier / validation contenu / mobilisable. */}
      <div className="mt-2 flex flex-wrap gap-1.5 text-[10px]">
        <Badge ok={av.filePresent} label={av.filePresent ? "fichier présent" : "fichier absent"} />
        <Badge ok={av.contentValid} label={av.contentValid ? "contenu validé" : "contenu non validé"} />
        <Badge ok={av.usableByEngine} label={av.usableByEngine ? "mobilisable" : "non mobilisé"} />
      </div>

      {skill.engineRefs.length > 0 ? (
        <div className="mt-2 text-[10px] text-text3">
          <span className="text-text2">Moteurs reliés : </span>
          {skill.engineRefs.join(", ")}
        </div>
      ) : null}

      {av.note && (
        <div className="mt-1.5 flex items-start gap-1.5 text-[10px] text-warn">
          <Icon name="CircleAlert" size={11} className="mt-0.5 shrink-0" />
          <span>{av.note}</span>
        </div>
      )}
    </li>
  );
}

function Badge({ ok, label }: { ok: boolean; label: string }) {
  const color = ok ? "#34d399" : "#5b6275";
  return (
    <span className="rounded-full px-1.5 py-0.5" style={{ background: `${color}1f`, color }}>
      {label}
    </span>
  );
}

/* ───────────────────────── États partagés ───────────────────────── */

function PanelState({
  text,
  role,
  tone = "#5b6275",
  spin,
  onRetry,
}: {
  text: string;
  role: "status" | "alert";
  tone?: string;
  spin?: boolean;
  onRetry?: () => void;
}) {
  return (
    <div
      role={role}
      aria-live={role === "alert" ? "assertive" : "polite"}
      className="flex flex-col items-center justify-center gap-2 py-6 text-center text-[12px]"
      style={{ color: tone }}
    >
      <span className="flex items-center gap-2">
        {spin && <Icon name="Loader" size={13} className="animate-spin-slow" />}
        {text}
      </span>
      {onRetry && (
        <button
          onClick={onRetry}
          className="rounded-lg border border-line px-2.5 py-1 text-[11px] text-text1 hover:bg-white/5"
        >
          Réessayer
        </button>
      )}
    </div>
  );
}
