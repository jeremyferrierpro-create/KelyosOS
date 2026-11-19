"use client";

/**
 * KelyOS — section « Orbe vocale » des Paramètres (spec 060, moteur d'orbes).
 *
 * Catalogue complet des orbes du moteur : aperçu couleur, sélection de
 * l'orbe active, et SUPPRESSION logique — une orbe retirée disparaît de
 * l'interface et du catalogue, reste restaurable (jamais effacée du
 * binaire). La suppression de l'orbe active rebascule sur le défaut.
 */
import { ORB_CATALOGUE, type OrbDef } from "@/lib/orbs/catalogue";
import { useOrbs } from "@/store/useOrbs";
import Icon from "@/components/ui/Icon";

function OrbCard({ orb }: { orb: OrbDef }) {
  const activeOrbId = useOrbs((s) => s.activeOrbId);
  const selectOrb = useOrbs((s) => s.selectOrb);
  const removeOrb = useOrbs((s) => s.removeOrb);
  const active = activeOrbId === orb.id;

  return (
    <div
      className={`group flex items-center gap-3 rounded-xl border p-2.5 transition ${
        active ? "border-accent bg-accent/10" : "border-line bg-white/[0.02] hover:bg-white/[0.05]"
      }`}
      data-testid={`orb-card-${orb.id}`}
    >
      <button
        onClick={() => selectOrb(orb.id)}
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
        title={`Utiliser ${orb.label}`}
      >
        <span
          className="h-9 w-9 shrink-0 rounded-full border border-white/20 shadow-inner"
          style={{ background: `radial-gradient(circle at 35% 35%, ${orb.swatch}, ${orb.swatch}88 60%, #00000055)` }}
        />
        <span className="min-w-0">
          <span className="flex items-center gap-1.5 text-[12px] font-medium text-text0">
            {orb.label}
            {active && <Icon name="Check" size={12} className="text-accent" />}
          </span>
          <span className="block truncate text-[10px] text-text3">
            {orb.family} — {orb.description}
          </span>
        </span>
      </button>
      <button
        onClick={() => removeOrb(orb.id)}
        className="shrink-0 rounded-lg p-1.5 text-text3 opacity-0 transition hover:bg-bad/15 hover:text-bad group-hover:opacity-100"
        title={`Supprimer ${orb.label} du catalogue`}
        aria-label={`Supprimer l'orbe ${orb.label}`}
        data-testid={`orb-remove-${orb.id}`}
      >
        <Icon name="Trash" size={14} />
      </button>
    </div>
  );
}

export default function OrbsSection() {
  const removedIds = useOrbs((s) => s.removedIds);
  const restoreOrb = useOrbs((s) => s.restoreOrb);
  const restoreAll = useOrbs((s) => s.restoreAll);
  const activeOrbId = useOrbs((s) => s.activeOrbId);

  const available = ORB_CATALOGUE.filter((o) => !removedIds.includes(o.id));
  const removed = ORB_CATALOGUE.filter((o) => removedIds.includes(o.id));

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-line bg-white/[0.03] p-4">
        <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-text3">
          Orbe vocale — catalogue
        </div>
        <div className="mb-3 text-[11px] text-text3">
          L'orbe réagit aux états vocaux (écoute, réflexion, parole) et au niveau
          sonore. Active : <span className="text-text1">{activeOrbId}</span> —
          {available.length} orbe{available.length > 1 ? "s" : ""} dans le catalogue.
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {available.map((o) => (
            <OrbCard key={o.id} orb={o} />
          ))}
        </div>
        {available.length === 0 && (
          <div className="py-4 text-center text-[12px] text-text3">
            Toutes les orbes ont été retirées — restaurez-en une pour réafficher
            l'orbe du bureau.
          </div>
        )}
      </div>

      {removed.length > 0 && (
        <div className="rounded-2xl border border-line bg-white/[0.03] p-4">
          <div className="mb-1 flex items-center justify-between">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-text3">
              Orbes retirées ({removed.length})
            </div>
            <button
              onClick={restoreAll}
              className="text-[11px] text-accent hover:underline"
              data-testid="orbs-restore-all"
            >
              Tout restaurer
            </button>
          </div>
          <div className="text-[11px] text-text3">
            Retirées du catalogue et de l'interface — jamais effacées du moteur.
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {removed.map((o) => (
              <button
                key={o.id}
                onClick={() => restoreOrb(o.id)}
                className="flex items-center gap-1.5 rounded-lg border border-line bg-white/[0.03] px-2.5 py-1.5 text-[11px] text-text1 hover:bg-white/[0.08]"
                data-testid={`orb-restore-${o.id}`}
                title={`Restaurer ${o.label}`}
              >
                <span
                  className="h-3 w-3 rounded-full border border-white/20"
                  style={{ background: o.swatch }}
                />
                {o.label}
                <Icon name="RotateCcw" size={11} className="text-text3" />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
