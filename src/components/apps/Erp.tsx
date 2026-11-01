"use client";

import { useEffect, useState } from "react";
import Icon from "@/components/ui/Icon";
import { useSession } from "@/lib/session/useSession";
import { useNav } from "@/lib/navigation/useNav";
import Facturation from "@/components/apps/Facturation";
import Pdp from "@/components/apps/Pdp";
import Reception from "@/components/apps/Reception";

/**
 * ERP — l'application « entreprise ». La Facturation n'en est qu'UNE fonction ; s'y ajoute la
 * préparation du dépôt chez une PDP. Le registre conserve l'`AppId` `erp` (stabilité des cibles
 * de navigation et des sélecteurs `data-dock-item='erp'`) ; seul le libellé visible a changé —
 * « Facturation » descend d'un cran et devient un onglet de l'ERP, conformément au retour client.
 *
 * Discipline additive : aucune portée nouvelle, aucun nouveau thème. Le module actif ne change rien
 * aux routes gouvernées que chaque fonction appelle déjà sous son propre périmètre.
 */

type Module = "facturation" | "pdp" | "reception";

const MODULES: Array<{ id: Module; label: string; icon: string }> = [
  { id: "facturation", label: "Facturation", icon: "Receipt" },
  { id: "reception", label: "Réception", icon: "Inbox" },
  { id: "pdp", label: "PDP", icon: "CloudUpload" },
];

export default function Erp() {
  const [module, setModule] = useState<Module>("facturation");
  const mode = useSession((s) => s.state?.mode ?? "none");
  const { navTarget } = useNav();

  // Une cible de navigation (contact ou espace) ouvre toujours le module Facturation : c'est là
  // qu'un repère se lit. Sans cette règle, une cible arrivée pendant que PDP est actif n'aurait
  // aucun lecteur — le bandeau de l'autre application resterait sans effet.
  useEffect(() => {
    if (navTarget && (navTarget.kind === "contact" || navTarget.kind === "project")) {
      setModule("facturation");
    }
  }, [navTarget]);

  return (
    <div className="flex h-full flex-col bg-bg1/40">
      <div role="tablist" aria-label="Modules de l'ERP" className="flex items-center gap-1 border-b border-line px-3 py-1.5">
        <span className="mr-1 flex items-center gap-1.5 px-1 text-[12px] font-medium text-text1">
          <Icon name="Building2" size={14} color="#c084fc" />
          ERP
        </span>
        {MODULES.map((m) => (
          <button
            key={m.id}
            role="tab"
            aria-selected={module === m.id}
            data-testid={`erp-module-${m.id}`}
            onClick={() => setModule(m.id)}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] ${
              module === m.id ? "bg-accent/20 text-accent" : "text-text3 hover:bg-white/10 hover:text-text0"
            }`}
          >
            <Icon name={m.icon} size={12} />
            {m.label}
          </button>
        ))}
        {mode === "demo" && (
          <span className="ml-2 rounded bg-warn/15 px-1.5 py-0.5 text-[10px] text-warn">
            Compte démo — créez un opérateur
          </span>
        )}
      </div>

      <div className="min-h-0 flex-1">
        {module === "facturation" ? (
          <Facturation embedded />
        ) : module === "reception" ? (
          <Reception />
        ) : (
          <Pdp />
        )}
      </div>
    </div>
  );
}
