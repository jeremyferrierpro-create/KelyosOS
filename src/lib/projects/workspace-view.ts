/**
 * Feature 039 (C-118) — T012 : modèle de RENDU PUR du panneau d'atelier.
 *
 * Le vitest de ce dépôt est en environnement `node` (pas de DOM, pas de
 * testing-library). La DÉCISION de l'écran — quel libellé, et surtout **le bouton
 * d'écriture apparaît-il ou non** — vit donc ici, dans un module pur testé, et le
 * composant React (`WorkspaceRootPanel.tsx`) n'est qu'un projecteur de ce modèle. C'est
 * le patron déjà établi du dépôt (`projects-view.ts` rend les cartes d'espaces, pas un
 * composant qui décide).
 *
 * Règle cardinale (FR-017) : **sans portée d'écriture, AUCUN bouton**. Et sur un état
 * autre que `missing`, AUCUN bouton non plus — on ne provisionne pas ce qui est déjà
 * provisionné, refusé, ou illisible. Quand le bouton est absent faute de portée, on le
 * DIT (cas limite : « jamais un bouton qui échoue en 403 »).
 */
import { canProvision, workspaceStatusLabel, type WorkspaceStateView } from "./workspace-client";

export interface WorkspaceRenderModel {
  /** Libellé fidèle à l'état LU (jamais une déduction) — FR-015/FR-016. */
  readonly label: string;
  /** Vrai UNIQUEMENT si l'atelier est `missing` ET que l'opérateur porte `project:write`. */
  readonly showProvisionForm: boolean;
  /** Explication QUAND le bouton est absent faute de portée ; sinon `null`. */
  readonly hint: string | null;
}

/** La portée de provisionnement — jugée en base par la route ; ici lue de l'état de session. */
export const WORKSPACE_PROVISION_SCOPE = "project:write";

export interface WorkspaceViewOptions {
  readonly canWrite: boolean;
}

export function projectWorkspaceView(
  view: WorkspaceStateView,
  opts: WorkspaceViewOptions,
): WorkspaceRenderModel {
  const label = workspaceStatusLabel(view);
  const provisionable = canProvision(view); // vrai seulement sur `missing`

  if (provisionable && opts.canWrite) {
    return { label, showProvisionForm: true, hint: null };
  }
  if (provisionable && !opts.canWrite) {
    // On DIT pourquoi le bouton est absent plutôt que de laisser un bouton qui 403.
    return {
      label,
      showProvisionForm: false,
      hint: `Portée « ${WORKSPACE_PROVISION_SCOPE} » requise pour provisionner cet atelier.`,
    };
  }
  // `provisioned` / `refused` / `unreadable` : aucun bouton d'écriture, jamais (FR-017).
  return { label, showProvisionForm: false, hint: null };
}
