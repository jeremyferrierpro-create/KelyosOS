"use client";

/**
 * specs/069 T017 — panneau Docs de l'Atelier.
 *
 * Arborescence des documents Markdown du projet courant : sélection,
 * aperçu du corps, édition humaine (PUT → version++, generated_by='user')
 * et régénération quand un générateur existe (POST …/regen — les docs de
 * REGENERABLE_DOCS côté serveur : cdc, planning, architecture, tasks,
 * verification). Le Markdown reste la source de vérité : l'aperçu
 * est un rendu texte simple, pas de HTML injecté.
 */
import { useCallback, useEffect, useState } from "react";
import { atelierApi, AtelierApiError } from "@/lib/atelier/client";
import type { DocView } from "@/lib/atelier/store";

const REGENERABLE = new Set([
  "docs/cdc.md",
  "docs/spec.md",
  "docs/planning.md",
  "docs/architecture.md",
  "docs/devis.md",
  "docs/tasks.md",
  "docs/mcd-mld.md",
  "docs/schema-sql.md",
  "docs/mentions-legales.md",
  "README.md",
  "docs/verification.md",
]);

export default function DocsPanel({ projectId, docs, onChanged }: {
  projectId: string;
  docs: DocView[];
  onChanged: () => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [doc, setDoc] = useState<DocView | null>(null);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async (path: string) => {
    setBusy(true);
    setError("");
    try {
      const d = await atelierApi.getDoc(projectId, path);
      setDoc(d);
      setDraft(d.body);
      setEditing(false);
    } catch (e) {
      setDoc(null);
      setError(e instanceof Error ? e.message : "Document illisible.");
    } finally {
      setBusy(false);
    }
  }, [projectId]);

  // Sélection par défaut : le premier doc listé (arborescence = la liste).
  useEffect(() => {
    setSelected(null);
    setDoc(null);
    if (docs.length > 0) {
      const first = docs[0].path;
      setSelected(first);
      void load(first);
    }
  }, [projectId, docs, load]);

  async function save() {
    if (!doc) return;
    setBusy(true);
    setError("");
    try {
      const updated = await atelierApi.updateDoc(projectId, doc.path, draft);
      setDoc(updated);
      setDraft(updated.body);
      setEditing(false);
      setNotice(`« ${doc.path} » enregistré (version ${updated.version}).`);
      onChanged();
    } catch (e) {
      setError(e instanceof AtelierApiError ? e.message : "Enregistrement refusé.");
    } finally {
      setBusy(false);
    }
  }

  async function regen() {
    if (!doc) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await atelierApi.regenDoc(projectId, doc.path);
      setDoc(updated);
      setDraft(updated.body);
      setEditing(false);
      setNotice(`« ${doc.path} » régénéré (version ${updated.version}, ${updated.generatedBy}).`);
      onChanged();
    } catch (e) {
      setError(e instanceof AtelierApiError ? e.message : "Régénération refusée.");
    } finally {
      setBusy(false);
    }
  }

  if (docs.length === 0) {
    return (
      <div className="grid flex-1 place-content-center gap-2 text-center">
        <p className="text-[15px] font-semibold">Aucun document</p>
        <p className="text-sm text-text2">Lancez l’étape « specify » depuis l’onglet Pipeline pour générer le CDC.</p>
      </div>
    );
  }

  return (
    <div className="grid gap-3 lg:grid-cols-[220px_minmax(0,1fr)]">
      <nav aria-label="Documents" className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-widest text-text2">Documents</h3>
        <ul className="grid gap-1">
          {docs.map((d) => (
            <li key={d.path}>
              <button
                onClick={() => { setSelected(d.path); void load(d.path); }}
                aria-current={selected === d.path}
                className={`w-full truncate rounded-lg px-2 py-1.5 text-left font-mono text-[12px] transition ${
                  selected === d.path ? "bg-orange-400/15 text-orange-200" : "text-text1 hover:bg-white/[0.06]"
                }`}
                title={`${d.path} — v${d.version} — ${d.generatedBy}`}
              >
                {d.path.replace(/^docs\//, "")}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <section aria-label="Document" className="flex min-h-0 flex-col rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h3 className="font-mono text-[13px] font-semibold">{doc?.path ?? "…"}</h3>
          {doc && (
            <span className="rounded-full border border-white/10 px-2 py-0.5 text-[11px] text-text2">
              v{doc.version} · {doc.generatedBy}
            </span>
          )}
          <div className="ml-auto flex gap-2">
            {doc && (
              <a
                href={atelierApi.pdfUrl(projectId, doc.path)}
                target="_blank"
                rel="noreferrer"
                className="rounded-full border border-white/10 px-3 py-1 text-[12px] transition hover:bg-white/[0.09]"
                title="Ouvrir le PDF KelyOS de ce document"
              >
                PDF
              </a>
            )}
            {doc && REGENERABLE.has(doc.path) && (
              <button
                onClick={() => void regen()}
                disabled={busy}
                className="rounded-full border border-white/10 px-3 py-1 text-[12px] transition hover:bg-white/[0.09] disabled:opacity-40"
              >
                Régénérer
              </button>
            )}
            {doc && !editing && (
              <button
                onClick={() => setEditing(true)}
                className="rounded-full border border-white/10 px-3 py-1 text-[12px] transition hover:bg-white/[0.09]"
              >
                Éditer
              </button>
            )}
            {editing && (
              <>
                <button onClick={() => { setDraft(doc?.body ?? ""); setEditing(false); }} className="rounded-full border border-white/10 px-3 py-1 text-[12px] text-text2">
                  Annuler
                </button>
                <button onClick={() => void save()} disabled={busy} className="rounded-full bg-gradient-to-r from-orange-400 to-amber-500 px-3 py-1 text-[12px] font-semibold text-white disabled:opacity-40">
                  Enregistrer
                </button>
              </>
            )}
          </div>
        </div>

        {error && <div role="alert" className="mb-2 rounded-xl border border-rose-400/40 bg-rose-500/10 p-2 text-[12px] text-rose-200">{error}</div>}
        {notice && <div role="status" className="mb-2 rounded-xl border border-white/10 bg-white/[0.05] p-2 text-[12px] text-text1">{notice}</div>}

        {busy && !doc ? (
          <p className="text-[12px] text-text2">Chargement…</p>
        ) : editing ? (
          <textarea
            aria-label="Corps Markdown"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="min-h-[50vh] w-full flex-1 rounded-xl border border-white/10 bg-black/50 p-3 font-mono text-[12px] leading-relaxed outline-none focus:border-orange-400/60"
          />
        ) : (
          <pre className="max-h-[65vh] flex-1 overflow-auto whitespace-pre-wrap rounded-xl border border-white/10 bg-black/40 p-3 font-mono text-[12px] leading-relaxed text-text1">
            {doc?.body ?? ""}
          </pre>
        )}
      </section>
    </div>
  );
}
