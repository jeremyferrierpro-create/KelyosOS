"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Icon from "@/components/ui/Icon";
import {
  addTimeEntry,
  createDeliverable,
  deleteDeliverable,
  getProjectSummary,
  listDeliverables,
  progressFromList,
  updateDeliverable,
  type GovernedDeliverable,
  type ProductionList,
  type ProjectSummaryResult,
} from "@/lib/productionClient";
import { allowedTransitions, DELIVERABLE_STATES, deliverableStateLabel, isDeliverableState } from "@/lib/production/states";
import { DELIVERABLE_TITLE_MAX } from "@/lib/production/production-input";
import { MAX_MINUTES_PER_ENTRY } from "@/lib/production/time";
import type { GovernedProject } from "@/lib/projectsClient";
import { useSession } from "@/lib/session/useSession";
import { displayServerMessage } from "@/lib/session/auth-display";

// Un échec d'authentification connu se lit en libellé produit ; tout autre message
// serveur (409 de dépôt, motif métier) reste rendu TEL QUEL — contractuel.
const messageOf = (err: unknown) => displayServerMessage(err instanceof Error ? err.message : String(err));

/** Le temps se saisit en minutes entières : l'écran le dit, il ne le convertit jamais. */
const MINUTES_HINT = "Minutes entières (1 h 30 → 90)";

interface Props {
  project: GovernedProject;
  /** Ouverture demandée par une navigation (P058) : elle ouvre la production, sans rien rejouer. */
  initialOpen?: boolean;
}

/**
 * Production — la section ADDITIVE rendue dans un espace de travail (feature 019, T029).
 *
 * Additive au sens strict : **aucune `AppId` nouvelle, aucun `case` de registry** — elle s'accroche
 * à un espace déjà listé par `Workspaces`. Rien ici ne calcule ce que le domaine calcule :
 *   - l'avancement et le cumul viennent des **mêmes fonctions pures** que le serveur
 *     (`progressFromList`, et côté `productionClient` `breakDownTime`) — pas d'un `reduce`
 *     d'écran, qui serait une seconde arithmétique libre de diverger (FR-007, US6.3) ;
 *   - les destinations d'un état viennent de `allowedTransitions` (la liste fermée du domaine),
 *     donc l'écran ne propose que ce que la matrice autorise — et s'il se trompe, c'est le
 *     **dépôt** qui jugera sur l'état réellement en base (FR-005) ;
 *   - un refus serveur s'affiche **tel quel**, y compris ses chiffres : `Transition interdite :
 *     « À faire » → « Terminé ». Les états joignables sont : …` est une information, pas un
 *     détail d'implémentation (US6.2).
 *
 * DEUX ANNONCES, parce que deux façons de mentir existent :
 *   - une liste tronquée → les totaux ne couvrent que la portion servie (FR-012) ;
 *   - `progressMatch`/`timeMatch` faux → le serveur et le navigateur ne racontent pas la même
 *     production. Ça se montre, ça ne se répare pas en réécrivant le nombre affiché.
 */
export default function ProductionSection({ project, initialOpen = false }: Props) {
  const [open, setOpen] = useState(false);
  const [summary, setSummary] = useState<ProjectSummaryResult | null>(null);
  const [deliverables, setDeliverables] = useState<ProductionList<GovernedDeliverable> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  /** Saisie de temps : une ligne par livrable, plus la part « espace seul ». */
  const [minutes, setMinutes] = useState<Record<string, string>>({});

  // Feature 023 (P058) — la session : changer d'identité jette la production lue.
  const epoch = useSession((s) => s.epoch);
  const purgedEpochRef = useRef<number | null>(null);

  useEffect(() => {
    // Ne purge QU'à un vrai changement d'identité : le premier rendu n'a rien à jeter.
    if (purgedEpochRef.current === null || purgedEpochRef.current === epoch) {
      purgedEpochRef.current = epoch;
      return;
    }
    purgedEpochRef.current = epoch;
    setOpen(false);
    setSummary(null);
    setDeliverables(null);
    setMinutes({});
    setTitle("");
    setDueOn("");
    setError(null);
    setNotice(null);
  }, [epoch]);

  /** Avancement RECOMPTÉ ici, par la fonction pure partagée, sur la liste servie. */
  const localProgress = useMemo(() => (deliverables ? progressFromList(deliverables.items) : null), [deliverables]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const [nextSummary, nextDeliverables] = await Promise.all([
        getProjectSummary(project.id),
        listDeliverables(project.id),
      ]);
      setSummary(nextSummary);
      setDeliverables(nextDeliverables);
      if (nextDeliverables.truncated || nextSummary.deliverablesTruncated || nextSummary.timeTruncated) {
        setNotice(
          `Liste tronquée à ${nextDeliverables.limit} lignes par demande : l'avancement recalculé localement ne couvre que cette portion. Les totaux de l'agrégat portent sur la population entière.`,
        );
      }
      if (!nextSummary.progressMatch || !nextSummary.timeMatch) {
        setNotice((prev) =>
          [
            prev,
            !nextSummary.progressMatch
              ? "Désaccord d'avancement : le recomptage local et le serveur ne rendent pas le même pourcentage. Vérifiez la base avant de citer ce chiffre."
              : null,
            !nextSummary.timeMatch
              ? "Désaccord de cumul : le temps servi ne somme pas au total de l'espace (troncature ou écriture concurrente)."
              : null,
          ]
            .filter(Boolean)
            .join(" "),
        );
      }
    } catch (err) {
      // Le message du runtime est rendu TEL QUEL : un 401 se lit « session expirée », pas
      // « cet espace n'a aucune production » — présenter un vide comme un succès est un mensonge.
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, [project.id]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && !deliverables) void load();
  };

  // Ouverture demandée par une autre application : elle OUVRE (et charge une seule fois).
  useEffect(() => {
    if (!initialOpen) return;
    setOpen(true);
    if (!deliverables) void load();
  }, [initialOpen, deliverables, load]);

  const createOne = async () => {
    const trimmed = title.trim();
    if (!trimmed) {
      setError("Le titre du livrable est requis.");
      return;
    }
    setCreating(true);
    setError(null);
    try {
      // Aucun `state`, aucun `projectId`, aucun `tenantId` ne partent d'ici : le livrable naît
      // `à faire` et le cycle se parcourt (FR-001, FR-004).
      await createDeliverable(project.id, {
        title: trimmed,
        dueOn: dueOn.trim() ? dueOn.trim() : null,
      });
      setTitle("");
      setDueOn("");
      await load();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setCreating(false);
    }
  };

  const transition = async (d: GovernedDeliverable, to: string) => {
    setBusyId(d.id);
    setError(null);
    try {
      await updateDeliverable(project.id, d.id, { state: to });
      await load();
    } catch (err) {
      // 409 du dépôt : motif conservé mot pour mot, avec les destinations joignables qu'il nomme.
      setError(messageOf(err));
    } finally {
      setBusyId(null);
    }
  };

  const removeOne = async (d: GovernedDeliverable) => {
    setBusyId(d.id);
    setError(null);
    try {
      await deleteDeliverable(project.id, d.id);
      await load();
    } catch (err) {
      // « Ce livrable porte 240 minutes relevées sur 2 entrées » : les chiffres viennent du
      // serveur, l'écran ne les recompte pas pour les rendre plus présentables.
      setError(messageOf(err));
    } finally {
      setBusyId(null);
    }
  };

  const logTime = async (deliverableId: string | null) => {
    const key = deliverableId ?? "__project__";
    const raw = (minutes[key] ?? "").trim();
    const asked = Number(raw);
    // Un flottant refusé à la saisie plutôt qu'arrondi : la règle FR-003 vaut jusque dans un champ.
    if (!raw || !Number.isSafeInteger(asked) || asked < 1 || asked > MAX_MINUTES_PER_ENTRY) {
      setError(`${MINUTES_HINT} — entre 1 et ${MAX_MINUTES_PER_ENTRY}.`);
      return;
    }
    setBusyId(key);
    setError(null);
    try {
      await addTimeEntry(project.id, { minutesInt: asked, deliverableId });
      setMinutes((prev) => ({ ...prev, [key]: "" }));
      await load();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusyId(null);
    }
  };

  /**
   * La liste, triée par échéance puis titre — un tri, pas une arithmétique. Le cumul par
   * livrable vient DÉJÀ de la route (`minutesTotal`, lu par la base) : le recompter ici serait
   * une seconde source du même nombre, donc un second endroit où il peut devenir faux.
   */
  const rows = useMemo(() => {
    if (!deliverables) return [];
    return [...deliverables.items].sort((a, b) => {
      const au = a.dueOn ?? "9999-12-31";
      const bu = b.dueOn ?? "9999-12-31";
      if (au !== bu) return au < bu ? -1 : 1;
      return a.title.localeCompare(b.title, "fr");
    });
  }, [deliverables]);

  return (
    <div className="mt-2 border-t border-line/60 pt-2">
      <button
        onClick={toggle}
        aria-expanded={open}
        className="flex items-center gap-1.5 text-[11px] text-text3 hover:text-text0"
      >
        <Icon name="Factory" size={13} />
        Production
        {summary && summary.progress.hasDeliverables && (
          <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-text2">
            {summary.progress.percent}% · {summary.minutesLabel}
          </span>
        )}
        {summary && !summary.progress.hasDeliverables && (
          <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-text3">0%</span>
        )}
      </button>

      {open && (
        <div className="mt-2 space-y-2 rounded-lg border border-line bg-bg0/40 p-3">
          <div className="flex items-center gap-2">
            <button
              onClick={() => void load()}
              disabled={loading}
              aria-label={`Recharger la production de ${project.name}`}
              className="rounded-lg p-1.5 text-text3 hover:bg-white/10 hover:text-text0 disabled:opacity-40"
            >
              <Icon name="RefreshCw" size={13} />
            </button>
            {loading && <span className="text-[11px] text-text3">Chargement…</span>}
            {summary && (
              <span className="ml-auto text-[10.5px] text-text3">
                Retards : {summary.overdue} · jugé le {summary.asOf}
              </span>
            )}
          </div>

          {error && (
            <div role="alert" className="rounded bg-bad/10 px-2 py-1.5 text-[11px] text-bad">
              {error}
            </div>
          )}
          {notice && !error && (
            <div className="rounded bg-warn/10 px-2 py-1.5 text-[11px] text-warn">{notice}</div>
          )}

          {summary && localProgress && (
            <div className="space-y-1.5">
              <div className="flex items-baseline gap-2">
                <span className="text-[16px] font-medium text-text0">{summary.progress.percent}%</span>
                <span className="text-[10.5px] text-text3">
                  {summary.progress.counts.done} terminé(s) sur {summary.progress.total} — entier, arrondi à
                  l&apos;inférieur, jamais saisi
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden>
                <div className="h-full bg-accent/70" style={{ width: `${summary.progress.percent}%` }} />
              </div>
              <div className="flex flex-wrap gap-1.5 text-[10.5px]">
                {DELIVERABLE_STATES.map((s) => (
                  <span key={s} className="rounded bg-white/10 px-1.5 py-0.5 text-text2">
                    {deliverableStateLabel(s)} : {summary.progress.counts[s]}
                  </span>
                ))}
                <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-text2">
                  {summary.minutesLabel} cumulées
                </span>
              </div>
              {/* Le recomptage local est DIT quand il diverge : deux chemins, une arithmétique,
                  et un écart qui ne se masque pas sous le chiffre du serveur. */}
              {localProgress.percent !== summary.progress.percent && (
                <div className="rounded bg-warn/10 px-2 py-1.5 text-[10.5px] text-warn">
                  Recompté ici sur {localProgress.total} livrable(s) servies : {localProgress.percent}%.
                  {deliverables?.truncated ? " La liste est tronquée : l’agrégat serveur reste la référence." : ""}
                </div>
              )}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void createOne();
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <label htmlFor={`prod-title-${project.id}`} className="sr-only">
              Titre du nouveau livrable
            </label>
            <input
              id={`prod-title-${project.id}`}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Nouveau livrable (ex. Livraison du portail)"
              maxLength={DELIVERABLE_TITLE_MAX}
              className="min-w-0 flex-1 rounded-lg border border-line bg-bg0/60 px-2 py-1 text-[11.5px] text-text0 outline-none placeholder:text-text3 focus:border-accent"
            />
            <label htmlFor={`prod-due-${project.id}`} className="sr-only">
              Échéance du nouveau livrable
            </label>
            <input
              id={`prod-due-${project.id}`}
              type="date"
              value={dueOn}
              onChange={(e) => setDueOn(e.target.value)}
              className="rounded-lg border border-line bg-bg0/60 px-2 py-1 text-[11px] text-text2 outline-none focus:border-accent"
            />
            <button
              type="submit"
              disabled={creating || loading}
              className="flex items-center gap-1 rounded-lg bg-accent/20 px-2.5 py-1 text-[11px] text-accent hover:bg-accent/30 disabled:opacity-40"
            >
              <Icon name="Plus" size={12} />
              {creating ? "Ajout…" : "Ajouter"}
            </button>
          </form>

          {rows.length === 0 && !loading && !error && (
            <div className="py-2 text-center text-[11px] text-text3">
              Aucun livrable : l&apos;avancement est à 0% par définition, pas par oubli.
            </div>
          )}

          <ul className="divide-y divide-line/60">
            {rows.map((d) => {
              const busy = busyId === d.id;
              const targets = isDeliverableState(String(d.state)) ? allowedTransitions(String(d.state)) : [];
              const shown = d.minutesTotal;
              return (
                <li key={d.id} className="py-2">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[12px] text-text0">{d.title}</span>
                        <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-text2">
                          {d.derived?.stateLabel ?? deliverableStateLabel(String(d.state))}
                        </span>
                        {d.derived?.overdue && (
                          <span className="rounded bg-bad/15 px-1.5 py-0.5 text-[10px] text-bad">en retard</span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap gap-2 text-[10.5px] text-text3">
                        {d.dueOn && <span>Échéance {d.dueOn}</span>}
                        <span className="font-mono">{shown} min relevées</span>
                        {d.artifactTitle && (
                          <span className="truncate">Preuve : {d.artifactTitle}</span>
                        )}
                      </div>
                    </div>
                    <button
                      onClick={() => void removeOne(d)}
                      disabled={busy}
                      aria-label={`Supprimer le livrable ${d.title}`}
                      className="shrink-0 rounded-lg p-1.5 text-text3 hover:bg-bad/20 hover:text-bad disabled:opacity-40"
                    >
                      <Icon name="Trash2" size={13} />
                    </button>
                  </div>

                  {/* Les destinations viennent de la matrice du domaine : l'écran ne propose que
                      ce qui est joignable, et le dépôt jugera malgré tout sur l'état en base. */}
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {targets.map((to) => (
                      <button
                        key={to}
                        onClick={() => void transition(d, to)}
                        disabled={busy}
                        className="rounded-lg bg-white/10 px-2 py-0.5 text-[10.5px] text-text2 hover:bg-white/20 disabled:opacity-40"
                      >
                        → {deliverableStateLabel(to)}
                      </button>
                    ))}
                    <label htmlFor={`prod-min-${d.id}`} className="sr-only">
                      Minutes à relever pour {d.title}
                    </label>
                    <input
                      id={`prod-min-${d.id}`}
                      value={minutes[d.id] ?? ""}
                      onChange={(e) => setMinutes((prev) => ({ ...prev, [d.id]: e.target.value }))}
                      inputMode="numeric"
                      placeholder={MINUTES_HINT}
                      maxLength={4}
                      className="w-40 rounded-lg border border-line bg-bg0/60 px-2 py-0.5 text-[10.5px] text-text0 outline-none placeholder:text-text3 focus:border-accent"
                    />
                    <button
                      onClick={() => void logTime(d.id)}
                      disabled={busy}
                      className="rounded-lg bg-white/10 px-2 py-0.5 text-[10.5px] text-text2 hover:bg-white/20 disabled:opacity-40"
                    >
                      Relever
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>

          {/* Temps rattaché à l'espace seul : il existe (US3.2), il se dit, il n'est pas
              recyclé dans un livrable inventé pour faire plaisir à un tableau. */}
          <div className="flex flex-wrap items-center gap-1.5 border-t border-line/60 pt-2">
            <span className="text-[10.5px] text-text3">Temps hors livrable (coordination, réunions)</span>
            <label htmlFor={`prod-min-${project.id}`} className="sr-only">
              Minutes à relever pour {project.name}
            </label>
            <input
              id={`prod-min-${project.id}`}
              value={minutes["__project__"] ?? ""}
              onChange={(e) => setMinutes((prev) => ({ ...prev, __project__: e.target.value }))}
              inputMode="numeric"
              placeholder={MINUTES_HINT}
              maxLength={4}
              className="w-32 rounded-lg border border-line bg-bg0/60 px-2 py-0.5 text-[10.5px] text-text0 outline-none placeholder:text-text3 focus:border-accent"
            />
            <button
              onClick={() => void logTime(null)}
              disabled={busyId === "__project__"}
              className="rounded-lg bg-white/10 px-2 py-0.5 text-[10.5px] text-text2 hover:bg-white/20 disabled:opacity-40"
            >
              Relever
            </button>
            {summary && summary.projectOnlyMinutes > 0 && (
              <span className="font-mono text-[10.5px] text-text3">
                {summary.projectOnlyMinutes} min sans livrable
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
