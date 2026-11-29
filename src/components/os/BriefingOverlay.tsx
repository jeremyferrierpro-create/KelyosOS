"use client";

/**
 * specs/070 T020 — overlay dédié au briefing/débriefing, HORS dock
 * (pas d'AppId : il ne passe ni par APP_MAP ni par les gardes fenêtres).
 * Lit l'artefact PERSISTÉ — le texte affiché est celui qui a été énoncé,
 * jamais régénéré. Historique par jour + export PDF.
 */
import { useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import Icon from "@/components/ui/Icon";
import { useBriefing } from "@/store/useBriefing";

const KIND_LABEL: Record<string, string> = {
  briefing: "Briefing du matin",
  debriefing: "Débriefing de fin de journée",
};

export default function BriefingOverlay() {
  const { open, setOpen, detail, history, loading, error, setCurrent, refreshHistory } = useBriefing();

  useEffect(() => {
    if (open) void refreshHistory();
  }, [open, refreshHistory]);

  // Échap ferme l'overlay.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 z-[115] flex items-center justify-center bg-black/45 p-6"
          onClick={() => setOpen(false)}
          data-testid="briefing-overlay"
        >
          <motion.div
            initial={{ opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 14, scale: 0.98 }}
            transition={{ duration: 0.18 }}
            className="glass-strong flex max-h-[82vh] w-[min(720px,92vw)] flex-col overflow-hidden rounded-2xl shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* En-tête */}
            <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <Icon name="Sunrise" size={17} className="text-accent" />
                <div>
                  <div className="text-[14px] font-semibold text-text0">
                    {detail ? (KIND_LABEL[detail.kind] ?? "Briefing") : "Briefing"}
                  </div>
                  <div className="text-[11px] text-text3">
                    {detail ? `${detail.localDate} · v${detail.version}` : "chargement…"}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {detail?.status === "ready" && (
                  <a
                    href={`/api/voice/briefings/${detail.id}/pdf`}
                    className="rounded-lg px-2.5 py-1.5 text-[12px] text-text1 hover:bg-white/10"
                    title="Exporter en PDF"
                  >
                    Exporter PDF
                  </a>
                )}
                <button
                  onClick={() => setOpen(false)}
                  className="rounded-lg p-1.5 text-text2 hover:bg-white/10"
                  aria-label="Fermer"
                >
                  <Icon name="X" size={16} />
                </button>
              </div>
            </div>

            {/* Corps */}
            <div className="flex-1 overflow-y-auto px-5 py-4">
              {loading && <div className="py-8 text-center text-[13px] text-text3">Chargement du briefing…</div>}
              {error && <div className="py-8 text-center text-[13px] text-rose-300">{error}</div>}
              {!loading && !error && !detail && (
                <div className="py-8 text-center text-[13px] text-text3">
                  Aucun briefing pour ce jour — demandez-en un à la voix (« refais le briefing »).
                </div>
              )}
              {detail && (
                <>
                  {/* Texte parlé — celui qui a été énoncé */}
                  {detail.spoken && (
                    <p className="mb-4 text-[15px] leading-relaxed text-text0">{detail.spoken}</p>
                  )}
                  {/* Sections */}
                  <div className="space-y-3">
                    {(detail.sections ?? []).map((s) => (
                      <div key={s.key} className="rounded-xl border border-line bg-white/[0.03] p-3.5">
                        <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-text3">
                          {s.title}
                          {!s.ok && <span className="rounded bg-rose-400/15 px-1.5 py-0.5 text-rose-300 normal-case">indisponible</span>}
                        </div>
                        <p className="text-[13.5px] leading-relaxed text-text1">
                          {s.ok && s.text ? s.text : <span className="italic text-text3">{s.error ?? "section non synthétisée"}</span>}
                        </p>
                      </div>
                    ))}
                  </div>
                  {/* Rapport des sources */}
                  {detail.sources && detail.sources.length > 0 && (
                    <div className="mt-4 flex flex-wrap gap-1.5">
                      {detail.sources.map((s) => (
                        <span
                          key={s.key}
                          title={s.error ?? s.label}
                          className={`rounded-full px-2 py-0.5 text-[10.5px] ${
                            s.ok ? "bg-emerald-400/10 text-emerald-300" : "bg-rose-400/10 text-rose-300"
                          }`}
                        >
                          {s.label}{s.ok ? "" : " ✕"}
                        </span>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Historique */}
            {history.length > 0 && (
              <div className="border-t border-line px-5 py-3">
                <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-text3">Historique</div>
                <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                  {history.map((h) => (
                    <button
                      key={h.id}
                      onClick={() => setCurrent(h.id)}
                      className={`rounded-lg px-2.5 py-1 text-[11.5px] ${
                        h.id === detail?.id ? "bg-accent text-white" : "bg-white/[0.06] text-text2 hover:bg-white/10"
                      }`}
                      title={`${h.kind} · v${h.version} · ${h.localDate}`}
                    >
                      {h.localDate.slice(5)} {h.kind === "debriefing" ? "·débrief" : ""}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
