"use client";

/**
 * specs/069 T015 — panneau Brief de l'Atelier.
 *
 * Le brief est le SEUL intrant de création : six champs bornés (validés côté
 * serveur par `briefSchema`, revérifiés ici pour un refus immédiat), puis
 * `POST /api/atelier/projects`. Aucun brouillon n'est persisté — un projet
 * n'existe qu'une fois son brief accepté.
 */
import { useState } from "react";
import { atelierApi, type ProjectListItem } from "@/lib/atelier/client";
import type { Brief } from "@/lib/atelier/brief";

const EMPTY: Brief = { idea: "", domain: "", style: "", colors: "", goal: "", constraints: "" };

const FIELD =
  "w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-[13px] outline-none placeholder:text-text3 focus:border-orange-400/60";

export default function BriefPanel({
  projects,
  currentId,
  onCreated,
  onSelect,
  onError,
}: {
  projects: ProjectListItem[];
  currentId: string | null;
  onCreated: (projectId: string) => void;
  onSelect: (projectId: string) => void;
  onError: (message: string) => void;
}) {
  const [form, setForm] = useState<Brief>(EMPTY);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const set = (k: keyof Brief) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit() {
    if (!name.trim()) {
      onError("Nommez le projet (1–120 caractères).");
      return;
    }
    setBusy(true);
    onError("");
    try {
      const project = await atelierApi.createProject(name.trim(), {
        ...form,
        constraints: form.constraints ?? "",
      });
      setForm(EMPTY);
      setName("");
      onCreated(project.id);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Création refusée.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
      <section aria-label="Nouveau projet" className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <h3 className="mb-3 text-[12px] font-semibold uppercase tracking-widest text-text2">
          Nouveau projet — brief
        </h3>
        <div className="grid gap-3">
          <label className="grid gap-1 text-[12px] text-text2">
            Nom du projet
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Site vitrine Coiffure" className={FIELD} />
          </label>
          <label className="grid gap-1 text-[12px] text-text2">
            Idée (20–2000)
            <textarea value={form.idea} onChange={set("idea")} rows={3} maxLength={2000} placeholder="Site vitrine pour un salon de coiffure…" className={FIELD} />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-[12px] text-text2">
              Domaine (2–80)
              <input value={form.domain} onChange={set("domain")} maxLength={80} placeholder="Coiffure" className={FIELD} />
            </label>
            <label className="grid gap-1 text-[12px] text-text2">
              Style (2–80)
              <input value={form.style} onChange={set("style")} maxLength={80} placeholder="Épuré, chaleureux" className={FIELD} />
            </label>
            <label className="grid gap-1 text-[12px] text-text2">
              Couleurs (2–120)
              <input value={form.colors} onChange={set("colors")} maxLength={120} placeholder="Noir, or, blanc" className={FIELD} />
            </label>
            <label className="grid gap-1 text-[12px] text-text2">
              Objectif (20–2000)
              <input value={form.goal} onChange={set("goal")} maxLength={2000} placeholder="Prendre des rendez-vous en ligne" className={FIELD} />
            </label>
          </div>
          <label className="grid gap-1 text-[12px] text-text2">
            Contraintes (optionnel, 0–1000)
            <textarea value={form.constraints ?? ""} onChange={set("constraints")} rows={2} maxLength={1000} placeholder="Pas de paiement en ligne, mobile-first…" className={FIELD} />
          </label>
          <div>
            <button
              onClick={() => void submit()}
              disabled={busy}
              className="rounded-full bg-gradient-to-r from-orange-400 to-amber-500 px-4 py-2 text-[12px] font-semibold text-white disabled:opacity-40"
            >
              {busy ? "Création…" : "Créer le projet"}
            </button>
          </div>
        </div>
      </section>

      <section aria-label="Projets" className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <h3 className="mb-3 text-[12px] font-semibold uppercase tracking-widest text-text2">Projets</h3>
        {projects.length === 0 ? (
          <p className="text-[12px] text-text2">Aucun projet — créez le premier brief à gauche.</p>
        ) : (
          <ul className="grid gap-2">
            {projects.map((p) => (
              <li key={p.id}>
                <button
                  onClick={() => onSelect(p.id)}
                  aria-current={currentId === p.id}
                  className={`w-full rounded-xl border px-3 py-2 text-left text-[12px] transition ${
                    currentId === p.id
                      ? "border-orange-400/60 bg-orange-400/10"
                      : "border-white/10 hover:bg-white/[0.06]"
                  }`}
                >
                  <span className="block font-semibold">{p.name}</span>
                  <span className="block text-text2">
                    {p.stage} · {p.stepsDone}/{p.stepsTotal} étapes · {p.docsCount} doc{p.docsCount > 1 ? "s" : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
