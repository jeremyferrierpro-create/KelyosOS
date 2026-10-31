"use client";

/**
 * KelyOS — Feature 011 (#05) · Rappel de mémoire sémantique, LECTURE SEULE.
 *
 * Consomme la route gouvernée `POST /api/memory/recall` (qui délègue au RAG #22) pour
 * retrouver les souvenirs pertinents, projetés en entrées typées (type + étiquettes +
 * score). Aucune mutation, aucun enregistrement, aucune exécution : un panneau SOBRE
 * adossé à l'app Notes. Contenu déjà assaini côté serveur (ni `tenantId`, ni `embedding`).
 *
 * Feature 023 (P058) — un souvenir lu sous une identité ne s'affiche pas sous une autre :
 * un changement d'epoch de session vide la requête, les résultats et l'erreur.
 */

import { useEffect, useState } from "react";
import Icon from "@/components/ui/Icon";
import { fetchMemoryRecall, type MemoryEntryView } from "@/lib/memoryClient";
import { useSession } from "@/lib/session/useSession";

const KIND_LABEL: Record<string, string> = {
  note: "Note",
  fact: "Fait",
  preference: "Préférence",
  episode: "Épisode",
};

const KIND_COLOR: Record<string, string> = {
  note: "#5b9cff",
  fact: "#34d399",
  preference: "#f59e0b",
  episode: "#a78bfa",
};

export default function MemoryPanel() {
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState<MemoryEntryView[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const epoch = useSession((s) => s.epoch);

  useEffect(() => {
    // Purge inconditionnelle : au premier rendu il n'y a rien à garder, et à chaque changement
    // d'identité tout ce qui précède appartient à quelqu'un d'autre.
    setQuery("");
    setEntries(null);
    setError(null);
  }, [epoch]);

  const recall = async () => {
    const q = query.trim();
    if (!q) return;
    setLoading(true);
    setError(null);
    try {
      const view = await fetchMemoryRecall(q);
      setEntries(view.entries);
    } catch (e) {
      setEntries(null);
      setError(e instanceof Error ? e.message : "Rappel indisponible.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div data-testid="memory-panel" className="border-b border-line bg-bg1/30 px-3 py-2">
      <div className="flex items-center gap-2">
        <Icon name="Brain" size={13} color="#a78bfa" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && recall()}
          placeholder="Se souvenir de… (recherche sémantique)"
          aria-label="Recherche sémantique en mémoire"
          className="min-w-0 flex-1 bg-transparent text-[12px] text-text1 outline-none placeholder:text-text3"
        />
        <button
          onClick={recall}
          disabled={loading || !query.trim()}
          className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-text2 hover:bg-white/10 hover:text-text0 disabled:opacity-40"
          title="Rappeler les souvenirs pertinents"
        >
          {loading ? <Icon name="Loader" size={12} className="animate-spin-slow" /> : <Icon name="Search" size={12} />}
          Rappeler
        </button>
      </div>

      {error && (
        <div className="mt-1.5 text-[11px] text-bad" role="alert" aria-live="assertive">
          {error}
        </div>
      )}

      {entries && entries.length === 0 && (
        <div data-testid="memory-empty" className="mt-1.5 text-[11px] text-text3">
          Aucun souvenir pertinent (rien n&apos;est inventé).
        </div>
      )}

      {entries && entries.length > 0 && (
        <ul className="mt-1.5 space-y-1.5">
          {entries.map((e, i) => {
            const color = KIND_COLOR[e.kind] ?? "#5b9cff";
            return (
              <li key={`${e.documentId}-${e.chunkIndex}-${i}`} data-testid="memory-entry" className="rounded-lg border border-line bg-black/20 p-1.5">
                <div className="mb-0.5 flex items-center gap-1.5">
                  <span
                    data-testid="memory-kind"
                    className="rounded-full px-1.5 py-0.5 text-[9px] font-medium"
                    style={{ background: `${color}22`, color }}
                  >
                    {KIND_LABEL[e.kind] ?? e.kind}
                  </span>
                  <span className="font-mono text-[9px] text-text3">score {e.score.toFixed(3)}</span>
                  {e.tags.map((t) => (
                    <span key={t} className="text-[9px] text-text3">#{t}</span>
                  ))}
                </div>
                <p className="line-clamp-3 text-[11.5px] leading-snug text-text1">{e.text}</p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
