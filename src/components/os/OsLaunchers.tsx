"use client";

import { useState } from "react";
import Icon from "@/components/ui/Icon";
import { OS_DOCK_TARGETS, type OsAppKind, type OsAppTarget } from "@/lib/voice/os-apps";
import {
  decideOsLaunch,
  executeOsLaunch,
  proposeOsAppOpen,
  type OsLaunchProposal,
} from "@/lib/voice/os-launcher";

/**
 * specs/065 FR-006 (révisé 17/11) — lanceurs des applications EXTERNES
 * du poste, affichés DANS l'espace dock « Outils » (plus d'espace
 * « Poste » séparé — décision propriétaire).
 *
 * Chaque cible affichée est une entrée `OS_APP_TARGETS` auditée
 * `installed === true` (T102). Le clic n'ouvre RIEN directement : il crée
 * une proposition #09 `os.app.open`, la confirmation se fait DANS le menu
 * (approve/deny explicites), puis `/api/os/execute` rejoue portées +
 * deny-list côté serveur. Aucun lancement dock sans consentement.
 *
 * `OsLauncherItems` = contenu seul (cibles + carte de confirmation +
 * notice) — le conteneur menu appartient à l'espace dock hôte.
 */

const KIND_ICON: Record<OsAppKind, string> = {
  browser: "Globe",
  ide: "Code2",
  design: "Palette",
  api: "Braces",
  system: "Settings",
  autre: "Server",
};
const KIND_COLOR: Record<OsAppKind, string> = {
  browser: "#38bdf8",
  ide: "#34d399",
  design: "#f472b6",
  api: "#f59e0b",
  system: "#9aa3b8",
  autre: "#7c6cff",
};

const BASE = 42;
const SESSION_REF = "dock-os-launchers";

interface PendingLaunch {
  target: OsAppTarget;
  proposal: OsLaunchProposal;
}

export default function OsLauncherItems() {
  const [pending, setPending] = useState<PendingLaunch | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  /** Clic sur une cible : proposition #09 — JAMAIS de lancement direct. */
  const askLaunch = async (target: OsAppTarget) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    const r = await proposeOsAppOpen(target.aliases[0]);
    setBusy(false);
    if (!r.ok || !r.proposal) {
      setNotice(`Proposition refusée : ${r.ok ? "réponse incomplète" : r.reason}`);
      return;
    }
    setPending({ target, proposal: r.proposal });
  };

  /** Décision humaine explicite dans le menu. */
  const resolve = async (approve: boolean) => {
    if (!pending || busy) return;
    setBusy(true);
    setNotice(null);
    const d = await decideOsLaunch(pending.proposal.missionId, pending.proposal.approvalId, approve ? "approve" : "deny");
    if (!d.ok) {
      setBusy(false);
      setNotice(`Décision impossible : ${d.reason}`);
      setPending(null);
      return;
    }
    if (!approve) {
      setBusy(false);
      setPending(null);
      setNotice(`${pending.target.label} — lancement refusé.`);
      return;
    }
    const x = await executeOsLaunch(pending.proposal, SESSION_REF);
    setBusy(false);
    setNotice(x.ok ? `${pending.target.label} — lancement demandé (${x.detail || "ok"}).` : `${pending.target.label} — échec : ${x.reason}`);
    setPending(null);
  };

  if (pending) {
    return (
      <div className="mx-1 mt-1 flex flex-col gap-2 rounded-lg border border-accent/40 bg-accent/5 p-2" data-testid="dock-os-confirm">
        <div className="text-[11px] font-medium text-text0">
          Lancer {pending.target.label} sur le poste ?
        </div>
        <div className="text-[10px] leading-snug text-text3">
          Approbation #09 requise — proposition : {pending.proposal.summary}
        </div>
        <div className="flex gap-1.5">
          <button
            data-testid="dock-os-confirm-yes"
            onClick={() => void resolve(true)}
            disabled={busy}
            className="flex-1 rounded-md bg-emerald-500/80 px-2 py-1 text-[11px] font-medium text-black hover:bg-emerald-400 disabled:opacity-40"
          >
            {busy ? "…" : "Lancer"}
          </button>
          <button
            data-testid="dock-os-confirm-no"
            onClick={() => void resolve(false)}
            disabled={busy}
            className="flex-1 rounded-md bg-white/10 px-2 py-1 text-[11px] text-text0 hover:bg-white/20 disabled:opacity-40"
          >
            Annuler
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="mx-1 mt-1 border-t border-line pt-1.5 text-[9px] font-medium uppercase tracking-wide text-text3" data-testid="dock-os-section">
        Applications externes
      </div>
      {OS_DOCK_TARGETS.map((t) => {
        const asize = BASE * 0.7;
        const color = KIND_COLOR[t.kind];
        return (
          <button
            key={t.id}
            data-dock-item={`os-${t.id}`}
            data-testid={`dock-os-app-${t.id}`}
            onClick={() => void askLaunch(t)}
            disabled={busy}
            className="group/item flex items-center gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-white/10 disabled:opacity-50"
            title={`${t.label} — lancement sous approbation #09`}
            aria-label={`Lancer ${t.label} sur le poste (approbation requise)`}
            role="menuitem"
          >
            <span
              className="grid place-items-center rounded-lg border border-white/10"
              style={{ width: asize, height: asize, background: `linear-gradient(150deg, ${color}30, ${color}10)` }}
            >
              <Icon name={KIND_ICON[t.kind]} size={asize * 0.48} color={color} strokeWidth={2} />
            </span>
            <span className="whitespace-nowrap text-[11px] text-text0">{t.label}</span>
          </button>
        );
      })}
      <div className="px-1.5 pb-1 text-[10px] leading-snug text-text3">
        Chaque lancement demande une approbation #09 — rien ne s&apos;ouvre sans consentement.
      </div>
      {notice && (
        <div className="px-1.5 pb-1 text-[10px] leading-snug text-amber-300/90" data-testid="dock-os-notice">
          {notice}
        </div>
      )}
    </>
  );
}
