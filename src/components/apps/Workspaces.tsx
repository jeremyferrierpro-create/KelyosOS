"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Icon from "@/components/ui/Icon";
import {
  deleteWorkspaceProject,
  ensureWorkspaceProject,
  listWorkspaceProjects,
  updateWorkspaceProject,
  type GovernedProject,
} from "@/lib/projectsClient";
import { buildProjectsView, validateProjectName } from "@/lib/projects/projects-view";
import ProductionSection from "@/components/apps/ProductionSection";
import WorkspaceRootPanel from "@/components/apps/WorkspaceRootPanel";
import { useNav } from "@/lib/navigation/useNav";
import { NAV_KIND_LABEL } from "@/lib/navigation/target";
import { displayServerMessage } from "@/lib/session/auth-display";

// Libellé produit sur un échec d'authentification connu ; les autres messages serveur passent TEL QUELS.
const messageOf = (err: unknown) => displayServerMessage(err instanceof Error ? err.message : String(err));

/**
 * Espaces — le Projet/Workspace rendu VISIBLE et ÉDITABLE.
 *
 * Toutes les opérations passent par les routes gouvernées : la session vient du cookie
 * HttpOnly et le tenant de la session, jamais de cette interface. Un refus est affiché
 * tel quel (message du serveur) au lieu d'être présenté comme « aucun espace ».
 *
 * ADDITIF (feature 019, T029) : la section « Production » s'accroche ici, sous la carte d'un
 * espace déjà listé. Aucune `AppId` nouvelle, aucun `case` de registry : la production n'est
 * pas une application de plus, c'est ce que l'espace DEVIENT quand on le regarde de près.
 *
 * Feature 023 (P058) : un espace peut être CIBLÉ par une autre application (une facture
 * rattachée, par exemple). Le repère ouvre la production de cet espace — il ne filtre rien,
 * n'écrit rien, et se retire d'un clic.
 */
export default function Workspaces() {
  const [projects, setProjects] = useState<GovernedProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [savingId, setSavingId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  // Feature 023 (P058) — l'espace ciblé par une autre application (repère, jamais un filtre).
  const { epoch, navTarget, go, take } = useNav();
  const [focus, setFocus] = useState<{ id: string; label: string } | null>(null);
  const [navNotice, setNavNotice] = useState<string | null>(null);
  // Jeton de requête : une réponse d'une session précédente ne repeuple jamais la liste.
  const requestRef = useRef(0);
  // Dernière epoch PURGÉE : la purge ne se rejoue pas sur un simple remontage d'effet.
  const purgedEpochRef = useRef(epoch);

  const view = useMemo(() => buildProjectsView(projects), [projects]);

  const load = useCallback(async () => {
    const token = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const next = await listWorkspaceProjects();
      if (token !== requestRef.current) return;
      setProjects(next);
    } catch (err) {
      if (token === requestRef.current) setError(messageOf(err));
    } finally {
      if (token === requestRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, epoch]);

  useEffect(() => {
    // Changement d'identité : les espaces lus, l'édition en cours et le repère appartenaient
    // à la session précédente — ils ne restent pas à l'écran (FR-011).
    //
    // La purge n'agit qu'à un VRAI changement d'epoch, jamais au montage : sous React
    // StrictMode (dev) les effets rejouent une seconde fois, et une purge de montage
    // effacerait le repère que la consommation de la cible vient de poser — une intention ne
    // se consomme qu'UNE fois, rien ne pourrait la restaurer.
    if (purgedEpochRef.current === epoch) return;
    purgedEpochRef.current = epoch;
    setProjects([]);
    setEditingId(null);
    setEditName("");
    setEditDescription("");
    setConfirmId(null);
    setName("");
    setFocus(null);
    setNavNotice(null);
    setError(null);
    setFeedback(null);
  }, [epoch]);

  // Consommation de la cible : une fois, sous la même identité.
  useEffect(() => {
    if (!navTarget) return;
    const target = take("workspaces");
    if (!target) return;
    setError(null);
    setFeedback(null);
    if (target.kind === "project") {
      setEditingId(null);
      setConfirmId(null);
      setFocus({ id: target.id, label: target.label });
      setNavNotice(`Espace ciblé depuis une autre application : ${target.label}.`);
      return;
    }
    setNavNotice(
      `Cible reçue (${NAV_KIND_LABEL[target.kind]}) : les espaces ne savent pas l'afficher — aucune donnée n'a été modifiée.`,
    );
  }, [navTarget, take]);

  const create = async () => {
    const check = validateProjectName(name, projects);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setCreating(true);
    setError(null);
    setFeedback(null);
    try {
      const { project, created } = await ensureWorkspaceProject({ name: check.value });
      setProjects((prev) =>
        created ? [project, ...prev] : prev.map((p) => (p.id === project.id ? project : p)),
      );
      setName("");
      setFeedback(
        created ? `Espace « ${project.name} » créé.` : `L'espace « ${project.name} » existait déjà.`,
      );
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setCreating(false);
    }
  };

  const startEdit = (p: GovernedProject) => {
    setEditingId(p.id);
    setEditName(p.name);
    setEditDescription(p.description ?? "");
    setConfirmId(null);
    setError(null);
    setFeedback(null);
  };

  const save = async (id: string) => {
    const check = validateProjectName(editName, projects, id);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setSavingId(id);
    setError(null);
    try {
      const updated = await updateWorkspaceProject(id, {
        name: check.value,
        description: editDescription.trim() || null,
      });
      setProjects((prev) => prev.map((p) => (p.id === id ? updated : p)));
      setEditingId(null);
      setFeedback("Espace mis à jour.");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSavingId(null);
    }
  };

  const toggleArchive = async (p: GovernedProject) => {
    setSavingId(p.id);
    setError(null);
    try {
      const updated = await updateWorkspaceProject(p.id, {
        status: p.status === "archived" ? "active" : "archived",
      });
      setProjects((prev) => prev.map((x) => (x.id === p.id ? updated : x)));
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSavingId(null);
    }
  };

  const remove = async (id: string) => {
    setSavingId(id);
    setError(null);
    try {
      await deleteWorkspaceProject(id);
      setProjects((prev) => prev.filter((p) => p.id !== id));
      setConfirmId(null);
      setEditingId(null);
      setFeedback("Espace supprimé.");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="flex h-full flex-col bg-bg1/40">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <Icon name="Layers" size={16} color="#f472b6" />
        <span className="text-[13px] font-medium text-text0">Espaces de travail</span>
        <span className="text-[11px] text-text3">{view.headline}</span>
        <button
          onClick={() => void load()}
          disabled={loading}
          aria-label="Recharger les espaces"
          className="ml-auto rounded-lg p-1.5 text-text3 hover:bg-white/10 hover:text-text0 disabled:opacity-40"
        >
          <Icon name="RefreshCw" size={14} />
        </button>
      </div>

      <div className="border-b border-line px-4 py-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
          className="flex items-center gap-2"
        >
          <label htmlFor="workspace-name" className="sr-only">
            Nom du nouvel espace
          </label>
          <input
            id="workspace-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nom du nouvel espace (ex. Réunion Client – Phase 2)"
            maxLength={200}
            className="min-w-0 flex-1 rounded-lg border border-line bg-bg0/60 px-3 py-1.5 text-[12.5px] text-text0 outline-none placeholder:text-text3 focus:border-accent"
          />
          <button
            type="submit"
            disabled={creating || loading}
            className="flex items-center gap-1.5 rounded-lg bg-accent/20 px-3 py-1.5 text-[12px] font-medium text-accent hover:bg-accent/30 disabled:opacity-40"
          >
            <Icon name="Plus" size={14} />
            {creating ? "Création…" : "Créer"}
          </button>
        </form>
        <p className="mt-1.5 text-[10.5px] text-text3">
          Le slug d&apos;URL est dérivé du nom côté serveur ; il n&apos;est jamais choisi ici.
        </p>
      </div>

      {error && (
        <div role="alert" className="border-b border-line bg-bad/10 px-4 py-2 text-[11.5px] text-bad">
          {error}
        </div>
      )}
      <div aria-live="polite" className="min-h-0">
        {navNotice && !error && (
          <div
            data-testid="workspaces-nav-banner"
            className="flex flex-wrap items-center gap-2 border-b border-line bg-accent/10 px-4 py-2 text-[11.5px] text-accent"
          >
            <span>{navNotice}</span>
            <button
              type="button"
              onClick={() => {
                setFocus(null);
                setNavNotice(null);
              }}
              className="rounded px-1.5 py-0.5 underline hover:bg-white/10"
            >
              Retirer le repère
            </button>
          </div>
        )}
        {feedback && !error && (
          <div className="border-b border-line bg-good/10 px-4 py-2 text-[11.5px] text-good">
            {feedback}
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        {loading && projects.length === 0 && (
          <div className="p-6 text-center text-[12px] text-text3">Chargement des espaces…</div>
        )}

        {!loading && view.isEmpty && !error && (
          <div className="grid h-full place-items-center text-center text-text3">
            <div>
              <Icon name="Layers" size={26} className="mx-auto mb-2 opacity-50" />
              <div className="text-[12px]">Aucun espace pour l&apos;instant.</div>
              <div className="mt-1 text-[11px]">
                Créez le premier ci-dessus : il deviendra le workspace par défaut.
              </div>
            </div>
          </div>
        )}

        <ul className="divide-y divide-line">
          {view.cards.map((card) => {
            const project = projects.find((p) => p.id === card.id);
            if (!project) return null;
            const isEditing = editingId === card.id;
            const busy = savingId === card.id;
            const focused = focus?.id === card.id;
            return (
              <li
                key={card.id}
                data-testid={`ws-card-${card.id}`}
                className={`px-4 py-3 ${focused ? "bg-accent/5 ring-1 ring-inset ring-accent/40" : ""}`}
              >
                {isEditing ? (
                  <div className="space-y-2">
                    <label htmlFor={`ws-name-${card.id}`} className="sr-only">
                      Nom de l&apos;espace
                    </label>
                    <input
                      id={`ws-name-${card.id}`}
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      maxLength={200}
                      className="w-full rounded-lg border border-line bg-bg0/60 px-3 py-1.5 text-[12.5px] text-text0 outline-none focus:border-accent"
                    />
                    <label htmlFor={`ws-desc-${card.id}`} className="sr-only">
                      Description de l&apos;espace
                    </label>
                    <textarea
                      id={`ws-desc-${card.id}`}
                      value={editDescription}
                      onChange={(e) => setEditDescription(e.target.value)}
                      rows={2}
                      placeholder="Description (optionnelle)"
                      className="w-full resize-none rounded-lg border border-line bg-bg0/60 px-3 py-1.5 text-[12px] text-text1 outline-none focus:border-accent"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => void save(card.id)}
                        disabled={busy}
                        className="rounded-lg bg-accent/20 px-3 py-1 text-[11.5px] text-accent hover:bg-accent/30 disabled:opacity-40"
                      >
                        {busy ? "Enregistrement…" : "Enregistrer"}
                      </button>
                      <button
                        onClick={() => setEditingId(null)}
                        className="rounded-lg px-3 py-1 text-[11.5px] text-text2 hover:bg-white/10"
                      >
                        Annuler
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-text0">
                          {card.name}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] ${
                            card.archived ? "bg-white/10 text-text3" : "bg-good/15 text-good"
                          }`}
                        >
                          {card.statusLabel}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[10.5px] text-text3">
                        /{card.slug}
                      </div>
                      {card.description && (
                        <div className="mt-1 text-[11.5px] text-text2">{card.description}</div>
                      )}
                      <div className="mt-1 text-[10.5px] text-text3">Créé le {card.createdLabel}</div>
                      {/* Section additive : la production d'un espace se lit et se travaille ici,
                          par les mêmes fonctions pures que le serveur, sans application nouvelle. */}
                      <ProductionSection project={project} initialOpen={focused} />
                      {/* Panneau additif : l'état de l'atelier (racine d'exécution du projet) se lit
                          et se provisionne ici — feature 039, aucune navigation réécrite. */}
                      <WorkspaceRootPanel project={project} />
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        onClick={() => {
                          void go("erp", "project", project.id, card.name);
                        }}
                        aria-label={`Ouvrir la facturation de l'espace ${card.name}`}
                        className="rounded-lg p-1.5 text-text3 hover:bg-white/10 hover:text-text0"
                      >
                        <Icon name="Receipt" size={14} />
                      </button>
                      <button
                        onClick={() => startEdit(project)}
                        aria-label={`Modifier ${card.name}`}
                        className="rounded-lg p-1.5 text-text3 hover:bg-white/10 hover:text-text0"
                      >
                        <Icon name="Pencil" size={14} />
                      </button>
                      <button
                        onClick={() => void toggleArchive(project)}
                        disabled={busy}
                        aria-label={card.archived ? `Réactiver ${card.name}` : `Archiver ${card.name}`}
                        className="rounded-lg p-1.5 text-text3 hover:bg-white/10 hover:text-text0 disabled:opacity-40"
                      >
                        <Icon name={card.archived ? "ArchiveRestore" : "Archive"} size={14} />
                      </button>
                      {confirmId === card.id ? (
                        <button
                          onClick={() => void remove(card.id)}
                          disabled={busy}
                          className="rounded-lg bg-bad/20 px-2 py-1 text-[11px] text-bad hover:bg-bad/30 disabled:opacity-40"
                        >
                          {busy ? "Suppression…" : "Confirmer"}
                        </button>
                      ) : (
                        <button
                          onClick={() => setConfirmId(card.id)}
                          aria-label={`Supprimer ${card.name}`}
                          className="rounded-lg p-1.5 text-text3 hover:bg-bad/20 hover:text-bad"
                        >
                          <Icon name="Trash2" size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
