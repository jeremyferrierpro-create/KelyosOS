"use client";

import { useCallback, useEffect, useState } from "react";
import type { GovernedProject } from "@/lib/projectsClient";
import { ProjectClientError } from "@/lib/projectsClient";
import { WORKSPACE_PROVISION_SCOPE, projectWorkspaceView } from "@/lib/projects/workspace-view";
import type { WorkspaceStateView } from "@/lib/projects/workspace-client";
import { fetchWorkspaceState, provisionWorkspace } from "@/lib/projects/workspaceClient";
import { useSession } from "@/lib/session/useSession";
import { displayServerMessage } from "@/lib/session/auth-display";

// Un refus serveur (409/422/404) se lit TEL QUEL — c'est une information contractuelle
// (FR-016), pas un détail à gommer. Seule l'authentification connue a un libellé produit.
const messageOf = (err: unknown) => displayServerMessage(err instanceof Error ? err.message : String(err));

interface Props {
  project: GovernedProject;
}

/**
 * Atelier — panneau ADDITIF rendu sous la carte d'un espace (feature 039, T012/T013).
 *
 * Additif au sens strict, calqué sur `ProductionSection` : **aucune `AppId` nouvelle,
 * aucun onglet retiré, aucune navigation réécrite** (FR-017). Il s'accroche à un espace
 * déjà listé par `Workspaces`.
 *
 * Ce panneau ne DÉDUIT JAMAIS un état : il LIT la projection serveuse (`fetchWorkspaceState`
 * → `parseWorkspaceState`, fail-closed) et rend le modèle calculé par la fonction PURE
 * `projectWorkspaceView`. Le bouton de provisionnement n'apparaît que si l'atelier est
 * `missing` ET que l'opérateur porte `project:write` — sinon on DIT pourquoi il est absent
 * (cas limite : « jamais un bouton qui échoue en 403 »). Un succès relit l'état ; un refus
 * affiche le motif serveur tel quel. Aucun `alert` générique, aucun « provisionné » supposé.
 */
export default function WorkspaceRootPanel({ project }: Props) {
  const scopes = useSession((s) => s.state?.scopes);
  const epoch = useSession((s) => s.epoch);
  const canWrite = Boolean(scopes && scopes.includes(WORKSPACE_PROVISION_SCOPE));

  const [view, setView] = useState<WorkspaceStateView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [folder, setFolder] = useState("");
  const [pending, setPending] = useState(false); // étape de confirmation explicite (FR-016)
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setView(await fetchWorkspaceState(project.id));
    } catch (err) {
      // 404/403/illisible : on affiche le refus, on ne rend PAS un « absent » mensonger.
      setError(messageOf(err));
      setView(null);
    } finally {
      setLoading(false);
    }
  }, [project.id]);

  useEffect(() => {
    void load();
  }, [load, epoch]);

  async function submitProvision() {
    setBusy(true);
    setError(null);
    try {
      setView(await provisionWorkspace(project.id, folder.trim()));
      setPending(false);
      setFolder("");
    } catch (err) {
      const code = err instanceof ProjectClientError ? err.code : undefined;
      setError(messageOf(err));
      // Un `already_provisioned` ou un succès partiel : on relit l'état RÉEL plutôt que
      // de le deviner — la relècture rendra `provisioned`, jamais un état fabriqué.
      if (code === "conflict" || code === "unprocessable") void load();
    } finally {
      setBusy(false);
    }
  }

  const model = view ? projectWorkspaceView(view, { canWrite }) : null;

  return (
    <section
      aria-label={`Atelier de l'espace ${project.name}`}
      data-testid={`workspace-root-panel-${project.id}`}
      className="mt-2 rounded-lg border border-line bg-bg0/40 p-2.5"
    >
      <div className="text-[10.5px] font-medium uppercase tracking-wide text-text3">Atelier</div>

      {loading ? (
        <div className="mt-1 text-[11.5px] text-text2" data-testid={`workspace-root-loading-${project.id}`}>
          Lecture de l&apos;état de l&apos;atelier…
        </div>
      ) : error && !model ? (
        <div className="mt-1 text-[11.5px] text-bad" data-testid={`workspace-root-error-${project.id}`}>
          {error}
        </div>
      ) : model ? (
        <div className="mt-1">
          <div className="text-[12px] text-text0" data-testid={`workspace-root-state-${project.id}`}>
            {model.label}
          </div>

          {model.hint && (
            <div className="mt-1 text-[11px] text-text3" data-testid={`workspace-root-hint-${project.id}`}>
              {model.hint}
            </div>
          )}

          {error && <div className="mt-1 text-[11px] text-bad">{error}</div>}

          {model.showProvisionForm &&
            (pending ? (
              // Confirmation explicite AVANT écriture (FR-016) : on nomme la cible voulue.
              <div className="mt-1.5 flex flex-col gap-1.5">
                <div className="text-[11px] text-text1">
                  Créer l&apos;atelier sous le dossier&nbsp;
                  <span className="font-mono text-text0">{folder.trim()}</span>&nbsp;? Le chemin
                  résolu est décidé par le serveur, pas par cet écran.
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => void submitProvision()}
                    disabled={busy}
                    data-testid={`workspace-provision-confirm-${project.id}`}
                    className="rounded-lg bg-accent/20 px-3 py-1 text-[11.5px] text-accent hover:bg-accent/30 disabled:opacity-40"
                  >
                    {busy ? "Provisionnement…" : "Confirmer"}
                  </button>
                  <button
                    onClick={() => setPending(false)}
                    disabled={busy}
                    className="rounded-lg px-3 py-1 text-[11.5px] text-text2 hover:bg-white/10"
                  >
                    Annuler
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-1.5 flex items-center gap-2">
                <label htmlFor={`ws-folder-${project.id}`} className="sr-only">
                  Nom du dossier d&apos;atelier
                </label>
                <input
                  id={`ws-folder-${project.id}`}
                  value={folder}
                  onChange={(e) => setFolder(e.target.value)}
                  placeholder="nom-du-dossier"
                  className="min-w-0 flex-1 rounded-lg border border-line bg-bg0/60 px-2.5 py-1 text-[11.5px] text-text0 outline-none focus:border-accent"
                />
                <button
                  onClick={() => setPending(true)}
                  disabled={!folder.trim()}
                  data-testid={`workspace-provision-btn-${project.id}`}
                  className="shrink-0 rounded-lg bg-accent/20 px-3 py-1 text-[11.5px] text-accent hover:bg-accent/30 disabled:opacity-40"
                >
                  Provisionner
                </button>
              </div>
            ))}
        </div>
      ) : null}
    </section>
  );
}
