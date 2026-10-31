"use client";

import { useCallback, useEffect, useState } from "react";
import Icon from "@/components/ui/Icon";
import { displayServerMessage } from "@/lib/session/auth-display";
import { useSession } from "@/lib/session/useSession";
import type { PdpReadiness, PdpChecklistItem } from "@/lib/pdp/readiness";

/**
 * PDP — l'état de PRÉPARATION au dépôt chez une Plateforme de Dématérialisation Partenaire.
 *
 * Cet écran ne TRANSMET rien. Il relit le verdict du serveur (`/api/company/pdp/readiness`, seule
 * source) et dit, case par case, ce qui reste à réunir pour qu'un Factur-X déjà émis puisse un jour
 * être déposé chez une PDP : une immatriculation RÉELLE et un compte bancaire compatible. Tant que
 * le verdict n'est pas `ready`, le bouton d'envoi n'existe pas — on ne propose jamais une action
 * que le runtime refuserait, et on ne maquille pas un « en préparation » en « opérationnel ».
 */

const messageOf = (err: unknown) => displayServerMessage(err instanceof Error ? err.message : String(err));

const STATE_STYLE: Record<PdpChecklistItem["state"], { tag: string; icon: string; color: string; word: string }> = {
  ok: { tag: "text-good", icon: "CheckCircle2", color: "#34d399", word: "Réuni" },
  missing: { tag: "text-warn", icon: "CircleDashed", color: "#fbbf24", word: "Manquant" },
  invalid: { tag: "text-bad", icon: "CircleAlert", color: "#f87171", word: "À corriger" },
};

export default function Pdp() {
  const [readiness, setReadiness] = useState<PdpReadiness | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mode = useSession((s) => s.state?.mode ?? "none");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/company/pdp/readiness", { credentials: "same-origin" });
      const json = (await res.json().catch(() => null)) as
        | { ok?: boolean; data?: { readiness?: PdpReadiness }; error?: { message?: string } }
        | null;
      if (!res.ok || json?.ok !== true || !json.data?.readiness) {
        throw new Error(json?.error?.message || "Le runtime a refusé la requête.");
      }
      setReadiness(json.data.readiness);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <Icon name="CloudUpload" size={16} color="#c084fc" />
        <span className="text-[13px] font-medium text-text0">Dépôt PDP — préparation</span>
        {mode === "demo" && (
          <span className="ml-2 rounded bg-warn/15 px-1.5 py-0.5 text-[10px] text-warn">
            Compte démo — créez un opérateur
          </span>
        )}
        <button
          onClick={() => void load()}
          disabled={loading}
          aria-label="Recharger l'état PDP"
          className="ml-auto rounded-lg p-1.5 text-text3 hover:bg-white/10 hover:text-text0 disabled:opacity-40"
        >
          <Icon name="RefreshCw" size={14} />
        </button>
      </div>

      <div aria-live="polite" className="min-h-0">
        {error && (
          <div role="alert" className="border-b border-line bg-bad/10 px-4 py-2 text-[11.5px] text-bad">
            {error}
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto scroll-thin px-4 py-4 text-[12px]">
        <p className="rounded-lg border border-line bg-bg0/40 px-3 py-2 text-[11.5px] text-text2">
          Kelyos sait <strong className="text-text0">émettre</strong>{" "}le Factur-X (PDF/A-3 + XML CII,
          norme EN&nbsp;16931), format obligatoire de l&apos;e-facture 2026. Le <strong>dépôt</strong> chez
          une PDP — qui relaye vers le Portail Public de Facturation — demande une immatriculation réelle
          et un compte bancaire compatible. Ce panneau <strong>prépare</strong>{" "}cette évolution&nbsp;; il
          n&apos;envoie rien tant que les préconditions ne sont pas réunies.
        </p>

        {loading && !readiness && <div className="text-text3">Chargement de l&apos;état de préparation…</div>}

        {readiness && (
          <>
            <div
              className={`rounded-lg px-3 py-2 text-[11.5px] ${
                readiness.ready ? "bg-good/10 text-good" : "bg-warn/10 text-warn"
              }`}
            >
              {readiness.headline}
            </div>

            <ul className="space-y-2">
              {readiness.items.map((item) => {
                const s = STATE_STYLE[item.state];
                return (
                  <li key={item.key} className="flex items-start gap-2 rounded-lg border border-line bg-bg0/30 px-3 py-2">
                    <Icon name={s.icon} size={15} color={s.color} className="mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-text0">{item.label}</span>
                        <span className={`rounded px-1.5 py-0.5 text-[10px] ${s.tag}`}>{s.word}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-text3">{item.detail}</div>
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="rounded-lg border border-line bg-bg0/30 px-3 py-2 text-[11px] text-text3">
              <div className="mb-1 flex items-center gap-1.5 text-text2">
                <Icon name="Lock" size={12} />
                Transmission non activée
              </div>
              Le contrat de transport (<code className="text-text2">pdp/transport.ts</code>) est posé, son
              implémentation d&apos;aujourd&apos;hui est volontairement inerte&nbsp;: elle refuse au motif nommé{' '}
              <code className="text-text2">pdp_not_configured</code>{" "}plutôt que de simuler un envoi. Renseigner
              l&apos;entreprise réelle (Réglages › Entreprise) et un IBAN fermera les cases restantes.
            </div>
          </>
        )}
      </div>
    </div>
  );
}
