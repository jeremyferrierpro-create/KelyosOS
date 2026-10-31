"use client";

/**
 * Feature 023 (P058) — le seul point par lequel un écran DEMANDE une navigation.
 *
 * Le hook fait deux choses, et refuse la troisième :
 *   - `go(to, kind, id, label)` construit la cible avec l'**epoch de session courant** puis
 *     ouvre l'application. Une cible invalide rend `false` : on n'ouvre pas une fenêtre qui
 *     ne pourrait rien honorer (D1) ;
 *   - `take(appId)` consomme l'intention UNE fois, et seulement sous la même identité (D4).
 *
 * Ce qu'il ne fait pas : écrire, filtrer ou décider à la place de l'écran cible. La cible
 * ne porte qu'un UUID ; c'est la route gouvernée de l'écran qui dit ce que l'objet est.
 */
import { useCallback } from "react";
import type { AppId } from "@/lib/apps";
import { useSession } from "@/lib/session/useSession";
import { useOS } from "@/store/useOS";
import { buildNavTarget, type NavTargetKind } from "./target";

export function useNav() {
  const epoch = useSession((s) => s.epoch);
  const navTarget = useOS((s) => s.navTarget);
  const openApp = useOS((s) => s.openApp);
  const consumeNavTarget = useOS((s) => s.consumeNavTarget);

  const go = useCallback(
    (to: AppId, kind: NavTargetKind, id: string, label: string): boolean => {
      const target = buildNavTarget({ to, kind, id, label, epoch });
      if (!target) return false;
      openApp(to, target);
      return true;
    },
    [epoch, openApp],
  );

  const take = useCallback((appId: AppId) => consumeNavTarget(appId, epoch), [consumeNavTarget, epoch]);

  return { epoch, navTarget, go, take };
}
