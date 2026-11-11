"use client";

/**
 * `specs/032` (C-111 / P074) **T020 → T024** — l'écran de l'atelier **Maquettes**.
 *
 * Ce que l'écran **fait** : il tient un projet de maquette (blocs ordonnés, définitions, écarts par largeur),
 * il le donne au moteur **pur** (`src/lib/atelier/maquettes`), il rend ce que le moteur rend — ou la liste de
 * ce qu'il a refusé —, il montre le TSX généré et son **diff**, il lit les jetons **à la source** (les
 * variables CSS du document), et il enregistre le modèle comme artefact `maquette` par `/api/artifacts`.
 *
 * Ce que l'écran **ne fait pas**, et ce n'est pas une réserve de style :
 *
 *  1. **il ne re-déclare aucune liste.** La palette est mappée depuis `BLOCK_KINDS`/`BLOCK_KIND_SPECS`, les
 *     largeurs depuis `WIDTHS`, les noms de jetons depuis `ROOT_TOKEN_NAMES`. Une nature hors liste n'a pas de
 *     bouton : elle serait refusée par `validate.ts` de toute façon.
 *  2. **il n'écrit aucun octet avant la décision humaine.** Le bouton « Écrire (gouverné) » passe par
 *     `runGovernedTool` → `file.write` (`createOnly`, risque `high`, approbation #09) ; le panneau affiche le
 *     code, le diff et les bornes **avant** de demander. Le téléchargement n'écrit rien sur le disque de
 *     l'atelier : il produit un `Blob` local.
 *  3. **il ne touche pas aux jetons.** Aucune écriture dans `globals.css` : les 4 non exposées et les 2
 *     redéclarées sont **dites**, pas corrigées.
 *  4. **il n'injecte jamais de texte saisi** : l'aperçu est une projection React (aucun
 *     `dangerouslySetInnerHTML`), le code exporté est échappé par `generate.ts`.
 *
 * Limites nommées (plan § 5.9) : l'aperçu est une **projection**, pas une parité de pixels ; la recette
 * humaine n'est pas jouée par ce fichier — Playwright prouve le parcours, pas l'œil.
 */

import { useCallback, useMemo, useRef, useState } from "react";

import { BLOCK_KINDS, BLOCK_KIND_SPECS, type BlockKind } from "@/lib/atelier/maquettes/blocks";
import {
  addDefinition,
  addInstance,
  definitionOf,
  editDefinition,
  effectiveColumns,
  effectiveLabel,
  effectiveOrder,
  effectiveText,
  emptyProject,
  moveInstance,
  removeInstance,
  setWidthOverride,
  type BlockDefinition,
  type MaquetteProject,
  type MaquetteWidthId,
} from "@/lib/atelier/maquettes/model";
import { WIDTHS, widthSpec } from "@/lib/atelier/maquettes/widths";
import { validateProject } from "@/lib/atelier/maquettes/validate";
import { diffLines, diffSummary, generateTsx } from "@/lib/atelier/maquettes/generate";
import {
  ROOT_TOKEN_NAMES,
  judgeProposal,
  readTokens,
  type ProposalVerdict,
  type TokenReader,
  type TokenReading,
} from "@/lib/atelier/maquettes/tokens";
import { checkExportBounds, FILE_WRITE_BOUNDS, confinementWarning } from "@/lib/atelier/maquettes/bounds";
import { listRemoteArtifacts, saveRemoteArtifact, type RemoteArtifact } from "@/lib/persistenceClient";
import { displayServerMessage } from "@/lib/session/auth-display";
import { useKelyos } from "@/store/useKelyos";

const messageOf = (err: unknown) => displayServerMessage(err instanceof Error ? err.message : String(err));

const TITRE_DEFAUT = "Maquette atelier";
const SOUS_CHEMIN_DEFAUT = "src/app/maquette/page.tsx";

/** Le lecteur de jetons réel : `getComputedStyle` sur `:root`, **jamais** une table en dur. */
function lecteurDocument(): TokenReader {
  return (name: string) => {
    if (typeof window === "undefined" || typeof document === "undefined") return null;
    const valeur = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return valeur.length > 0 ? valeur : null;
  };
}

/** Le projet de départ : un en-tête et une accroche, deux instances de deux définitions distinctes. */
function projetInitial(): MaquetteProject {
  let p = emptyProject("maquette-1", "Maquette sans titre");
  const defs: BlockDefinition[] = [
    { id: "def-header", kind: "header", label: "Kelyos", text: "L'atelier de maquettage, dans le navigateur.", columns: 1, spacing: 6 },
    { id: "def-hero", kind: "hero", label: "Une maquette, trois largeurs", text: "Un seul contenu ; les écarts sont dits par largeur.", columns: 1, spacing: 8 },
    { id: "def-cards", kind: "card_grid", label: "Trois cartes", text: "Chaque carte référence la même définition.", columns: 3, spacing: 6 },
  ];
  for (const d of defs) {
    const r = addDefinition(p, d);
    if (r.ok) p = r.value;
  }
  for (const id of ["i-header", "i-hero", "i-cards"]) {
    const defId = id === "i-header" ? "def-header" : id === "i-hero" ? "def-hero" : "def-cards";
    const r = addInstance(p, defId, id);
    if (r.ok) p = r.value;
  }
  return p;
}

export default function Maquettes() {
  const runGovernedTool = useKelyos((s) => s.runGovernedTool);

  const [project, setProject] = useState<MaquetteProject>(() => projetInitial());
  const [width, setWidth] = useState<MaquetteWidthId>("mobile");
  const [kind, setKind] = useState<BlockKind>("section");
  const [libelle, setLibelle] = useState("Section");
  const [texte, setTexte] = useState("Un texte de section.");
  const [subpath, setSubpath] = useState(SOUS_CHEMIN_DEFAUT);
  const [previousExport, setPreviousExport] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ton: "info" | "erreur"; texte: string } | null>(null);
  const [artefacts, setArtefacts] = useState<readonly RemoteArtifact[] | null>(null);
  const [enCours, setEnCours] = useState(false);
  const [gouvernance, setGouvernance] = useState<string | null>(null);
  const [proposition, setProposition] = useState<{ name: string; value: string } | null>(null);
  const annonceRef = useRef<HTMLParagraphElement | null>(null);
  const dragRef = useRef<string | null>(null);

  const validation = useMemo(() => validateProject(project), [project]);

  const tokens: TokenReading = useMemo(() => readTokens(lecteurDocument()), []);

  const verdicts: readonly ProposalVerdict[] = useMemo(() => {
    if (!proposition) return [];
    return [judgeProposal(proposition, lecteurDocument())];
  }, [proposition]);

  const generated = useMemo(() => generateTsx(project, { proposals: verdicts }), [project, verdicts]);

  const diff = useMemo(
    () => (generated.ok ? diffLines(previousExport ?? "", generated.text) : []),
    [generated, previousExport],
  );
  const resumeDiff = diffSummary(diff);
  const bornes = useMemo(() => checkExportBounds({ subpath, content: generated.text }), [subpath, generated.text]);
  const confinement = confinementWarning(subpath);

  const annoncer = useCallback((texte: string) => {
    setMessage({ ton: "info", texte });
    if (annonceRef.current) annonceRef.current.textContent = texte;
  }, []);

  const ajouterBloc = useCallback(() => {
    const id = `def-${Date.now().toString(36)}`;
    const instanceId = `i-${Date.now().toString(36)}`;
    const r1 = addDefinition(project, { id, kind, label: libelle, text: texte, columns: 1, spacing: 6 });
    if (!r1.ok) {
      setMessage({ ton: "erreur", texte: r1.reason });
      return;
    }
    const r2 = addInstance(r1.value, id, instanceId);
    if (!r2.ok) {
      setMessage({ ton: "erreur", texte: r2.reason });
      return;
    }
    setProject(r2.value);
    annoncer(`Bloc « ${BLOCK_KIND_SPECS[kind].label} » posé. Ordre : ${r2.value.instances.map((i) => i.id).join(", ")}`);
  }, [project, kind, libelle, texte, annoncer]);

  const monter = useCallback(
    (instanceId: string) => {
      const index = project.instances.findIndex((i) => i.id === instanceId);
      if (index <= 0) return;
      const r = moveInstance(project, instanceId, index - 1);
      if (r.ok) {
        setProject(r.value);
        annoncer(`${instanceId} monté à la position ${index}. Ordre : ${r.value.instances.map((i) => i.id).join(", ")}`);
      }
    },
    [project, annoncer],
  );

  const descendre = useCallback(
    (instanceId: string) => {
      const index = project.instances.findIndex((i) => i.id === instanceId);
      if (index < 0 || index >= project.instances.length - 1) return;
      const r = moveInstance(project, instanceId, index + 1);
      if (r.ok) {
        setProject(r.value);
        annoncer(`${instanceId} descendu à la position ${index + 2}. Ordre : ${r.value.instances.map((i) => i.id).join(", ")}`);
      }
    },
    [project, annoncer],
  );

  const retirer = useCallback(
    (instanceId: string) => {
      const r = removeInstance(project, instanceId);
      if (r.ok) {
        setProject(r.value);
        annoncer(`${instanceId} retiré.`);
      }
    },
    [project, annoncer],
  );

  /** Réordonnancement **pointeur** : aucune bibliothèque (mesuré A1), un simple échange de position. */
  const surDepot = useCallback(
    (cibleId: string) => {
      const sourceId = dragRef.current;
      dragRef.current = null;
      if (!sourceId || sourceId === cibleId) return;
      const to = project.instances.findIndex((i) => i.id === cibleId);
      if (to < 0) return;
      const r = moveInstance(project, sourceId, to);
      if (r.ok) {
        setProject(r.value);
        annoncer(`${sourceId} déplacé sur ${cibleId}. Ordre : ${r.value.instances.map((i) => i.id).join(", ")}`);
      }
    },
    [project, annoncer],
  );

  const editerLibelle = useCallback(
    (definitionId: string, label: string) => {
      const r = editDefinition(project, definitionId, { label });
      if (r.ok) {
        setProject(r.value);
        annoncer(`Définition ${definitionId} modifiée : ${project.instances.filter((i) => i.definitionId === definitionId).length} instance(s) suivent.`);
      }
    },
    [project, annoncer],
  );

  const exporter = useCallback(() => {
    setPreviousExport(generated.text);
    annoncer(`Export généré (${generated.text.split("\n").length} lignes). Diff : +${resumeDiff.added} / -${resumeDiff.removed}.`);
  }, [generated.text, resumeDiff, annoncer]);

  /** Le téléchargement **n'écrit rien** sur le disque de l'atelier : un `Blob` local, point. */
  const telecharger = useCallback(() => {
    if (!generated.ok) return;
    const blob = new Blob([generated.text], { type: "text/tsx" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${generated.componentName}.tsx`;
    a.click();
    URL.revokeObjectURL(url);
    annoncer("Téléchargement local : aucun octet n'a été écrit dans l'atelier.");
  }, [generated, annoncer]);

  /**
   * L'écriture **gouvernée**. Rien n'est envoyé si les bornes refusent, si le modèle est invalide, ou si le
   * chemin est hors confinement : ces trois refus sont **dits** avant tout appel.
   */
  const ecrire = useCallback(async () => {
    if (!generated.ok) {
      setMessage({ ton: "erreur", texte: "Le modèle est invalide : aucun octet n'est envoyé." });
      return;
    }
    if (!bornes.ok) {
      setMessage({ ton: "erreur", texte: `Refus avant dispatch — ${bornes.subject} : ${bornes.message}` });
      return;
    }
    if (confinement) {
      setMessage({ ton: "erreur", texte: `Refus avant dispatch — ${confinement}` });
      return;
    }
    setEnCours(true);
    setGouvernance(null);
    try {
      const result = await runGovernedTool({
        tool: "file.write",
        args: { subpath, content: generated.text, createOnly: true },
        label: `Écrire la maquette ${generated.componentName}`,
      });
      if (result.error) {
        setGouvernance(`refus (${result.error.code}) : ${result.error.message}`);
      } else if (result.pending) {
        setGouvernance(
          "Demande d'approbation enregistrée — aucun octet écrit. La décision est humaine : la reprise est un nouvel appel, jamais un automatisme.",
        );
      } else {
        const lignes = result.journal.filter((l) => l.includes(subpath));
        setGouvernance(
          `Mission ${result.missionId ?? "?"} — verdict relu du persisté : ${result.verdict ?? "aucun"}${lignes.length ? ` · ${lignes.join(" · ")}` : ""}`,
        );
      }
    } catch (err) {
      setGouvernance(`échec : ${messageOf(err)}`);
    } finally {
      setEnCours(false);
    }
  }, [generated, bornes, confinement, runGovernedTool, subpath]);

  const enregistrer = useCallback(async () => {
    setEnCours(true);
    try {
      const artifact = await saveRemoteArtifact({
        title: project.name.trim() || TITRE_DEFAUT,
        type: "maquette",
        content: JSON.stringify(project),
      });
      setMessage({ ton: "info", texte: `Artefact enregistré : ${artifact.id} (version ${artifact.version ?? 1}).` });
    } catch (err) {
      setMessage({ ton: "erreur", texte: messageOf(err) });
    } finally {
      setEnCours(false);
    }
  }, [project]);

  const charger = useCallback(async () => {
    setEnCours(true);
    try {
      const liste = await listRemoteArtifacts({ limit: 50 });
      const maquettes = liste.filter((a) => a.type === "maquette");
      setArtefacts(maquettes);
      setMessage({
        ton: "info",
        texte: maquettes.length === 0 ? "Aucune maquette enregistrée pour ce tenant." : `${maquettes.length} maquette(s) relue(s).`,
      });
    } catch (err) {
      setMessage({ ton: "erreur", texte: messageOf(err) });
    } finally {
      setEnCours(false);
    }
  }, []);

  const ordre = effectiveOrder(project, width);
  const largeur = widthSpec(width);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-3 text-[12px] text-text1">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="text-sm font-semibold text-text0">Maquettes</h1>
        <span className="text-[11px] text-text2">
          Moteur pur · jetons lus à la source · export TSX gouverné
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={enregistrer}
            disabled={enCours}
            className="rounded-md border border-line bg-bg2 px-2 py-1 text-[11px] hover:bg-bg3 disabled:opacity-50"
          >
            Enregistrer
          </button>
          <button
            type="button"
            onClick={charger}
            disabled={enCours}
            className="rounded-md border border-line bg-bg2 px-2 py-1 text-[11px] hover:bg-bg3 disabled:opacity-50"
          >
            Recharger
          </button>
        </div>
      </header>

      <p ref={annonceRef} aria-live="polite" data-testid="maquettes-annonce" className="sr-only" />

      {message ? (
        <p
          data-testid="maquettes-message"
          role={message.ton === "erreur" ? "alert" : "status"}
          className={`rounded-md border px-2 py-1 text-[11px] ${message.ton === "erreur" ? "border-bad/40 bg-bad/10 text-bad" : "border-line bg-bg2"}`}
        >
          {message.texte}
        </p>
      ) : null}

      <div className="grid min-h-0 grid-cols-1 gap-3 lg:grid-cols-[260px_minmax(0,1fr)_320px]">
        {/* ── Palette + bibliothèque ─────────────────────────────────────────────── */}
        <section aria-label="Palette et bibliothèque" className="flex flex-col gap-2">
          <div className="rounded-lg border border-line bg-bg1 p-2">
            <h2 className="mb-1 text-[11px] font-medium text-text0">Poser un bloc</h2>
            <label className="mb-1 block text-[10px] text-text2" htmlFor="maquette-kind">
              Nature (liste fermée, {BLOCK_KINDS.length})
            </label>
            <select
              id="maquette-kind"
              value={kind}
              onChange={(e) => {
                const k = e.target.value as BlockKind;
                setKind(k);
                setLibelle(BLOCK_KIND_SPECS[k].label);
              }}
              className="mb-1 w-full rounded border border-line bg-bg2 px-1.5 py-1 text-[11px]"
            >
              {BLOCK_KINDS.map((k) => (
                <option key={k} value={k}>
                  {BLOCK_KIND_SPECS[k].label}
                </option>
              ))}
            </select>
            <p className="mb-1 text-[10px] text-text2" data-testid="maquette-kind-limite">
              Couvre : {BLOCK_KIND_SPECS[kind].covers}. Ne couvre pas : {BLOCK_KIND_SPECS[kind].notCovers}.
            </p>
            <input
              aria-label="Libellé du bloc"
              value={libelle}
              onChange={(e) => setLibelle(e.target.value)}
              className="mb-1 w-full rounded border border-line bg-bg2 px-1.5 py-1 text-[11px]"
            />
            <input
              aria-label="Texte du bloc"
              value={texte}
              onChange={(e) => setTexte(e.target.value)}
              className="mb-1 w-full rounded border border-line bg-bg2 px-1.5 py-1 text-[11px]"
            />
            <button
              type="button"
              onClick={ajouterBloc}
              className="w-full rounded-md border border-accent/40 bg-accent-soft px-2 py-1 text-[11px] text-text0 hover:brightness-110"
            >
              Poser le bloc
            </button>
          </div>

          <div className="rounded-lg border border-line bg-bg1 p-2" data-testid="maquette-bibliotheque">
            <h2 className="mb-1 text-[11px] font-medium text-text0">
              Bibliothèque ({project.definitions.length} définition(s) · {project.instances.length} instance(s))
            </h2>
            <ul className="flex flex-col gap-1">
              {project.definitions.map((d) => {
                const instances = project.instances.filter((i) => i.definitionId === d.id);
                return (
                  <li key={d.id} className="rounded border border-line/60 bg-bg2 p-1.5">
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate text-[11px] text-text0">{d.label}</span>
                      <span className="text-[10px] text-text2">{instances.length} instance(s)</span>
                    </div>
                    <input
                      aria-label={`Éditer le libellé de ${d.id}`}
                      value={d.label}
                      onChange={(e) => editerLibelle(d.id, e.target.value)}
                      className="mt-1 w-full rounded border border-line bg-bg1 px-1 py-0.5 text-[10px]"
                    />
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        {/* ── Canevas + aperçu ──────────────────────────────────────────────────── */}
        <section aria-label="Canevas et aperçu" className="flex min-h-0 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] text-text2">Largeur</span>
            {WIDTHS.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => setWidth(w.id)}
                aria-pressed={width === w.id}
                data-testid={`maquette-largeur-${w.id}`}
                className={`rounded-md border px-2 py-1 text-[11px] ${width === w.id ? "border-accent/60 bg-accent-soft text-text0" : "border-line bg-bg2 hover:bg-bg3"}`}
              >
                {w.label} · {w.px}
              </button>
            ))}
            <span className="text-[10px] text-text2" data-testid="maquette-largeur-detail">
              {largeur?.breakpoint} — préfixe émis : {largeur?.prefix || "aucun (base)"}
            </span>
          </div>

          {!validation.ok ? (
            <div data-testid="maquettes-refus" role="alert" className="rounded-lg border border-bad/40 bg-bad/10 p-2 text-[11px]">
              <p className="mb-1 font-medium text-bad">
                {validation.violations.length} refus du moteur — le modèle fautif reste affiché tel quel.
              </p>
              <ul className="list-disc pl-4">
                {validation.violations.map((v) => (
                  <li key={`${v.code}-${v.subject}-${v.message}`}>
                    <code className="text-bad">{v.code}</code> · {v.subject} · {v.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div
            role="region"
            aria-label={`Aperçu projeté en ${largeur?.px ?? "?"} pixels`}
            data-testid="maquette-apercu"
            className="min-h-0 flex-1 overflow-auto rounded-lg border border-line bg-bg0 p-2"
          >
            <div style={{ maxWidth: largeur?.px ?? 390 }} className="mx-auto flex flex-col gap-3">
              {ordre.length === 0 ? (
                <p className="text-[11px] text-text2">Aucun bloc : posez-en un depuis la palette.</p>
              ) : null}
              {ordre.map((instanceId, index) => {
                const instance = project.instances.find((i) => i.id === instanceId);
                if (!instance) return null;
                const def = definitionOf(project, instance);
                if (!def) return null;
                const colonnes = effectiveColumns(project, def, width);
                return (
                  <article
                    key={instanceId}
                    draggable
                    onDragStart={() => {
                      dragRef.current = instanceId;
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => surDepot(instanceId)}
                    data-testid={`maquette-bloc-${instanceId}`}
                    aria-label={`Bloc ${index + 1} : ${BLOCK_KIND_SPECS[def.kind].label} — ${effectiveLabel(project, instance) ?? ""}`}
                    className="rounded-md border border-line bg-bg1 p-2 shadow-sm"
                    style={{ padding: `${Math.max(def.spacing, 1) * 2}px` }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[10px] uppercase tracking-wide text-text3">{BLOCK_KIND_SPECS[def.kind].label}</p>
                        <h3 className="truncate text-[12px] font-semibold text-text0">{effectiveLabel(project, instance)}</h3>
                        <p className="text-[11px] text-text1">{effectiveText(project, instance)}</p>
                        {colonnes > 1 ? (
                          <p className="mt-1 text-[10px] text-text2">{colonnes} colonnes sur cette largeur</p>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <button
                          type="button"
                          onClick={() => monter(instanceId)}
                          aria-label={`Monter ${instanceId}`}
                          className="rounded border border-line bg-bg2 px-1 text-[10px] hover:bg-bg3"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          onClick={() => descendre(instanceId)}
                          aria-label={`Descendre ${instanceId}`}
                          className="rounded border border-line bg-bg2 px-1 text-[10px] hover:bg-bg3"
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          onClick={() => retirer(instanceId)}
                          aria-label={`Retirer ${instanceId}`}
                          className="rounded border border-line bg-bg2 px-1 text-[10px] hover:bg-bg3"
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                setProject(
                  (() => {
                    const r = setWidthOverride(project, width, { hidden: [], order: [] });
                    return r.ok ? r.value : project;
                  })(),
                )
              }
              className="rounded-md border border-line bg-bg2 px-2 py-1 text-[11px] hover:bg-bg3"
            >
              Réinitialiser les écarts de {largeur?.label}
            </button>
            <span className="text-[10px] text-text2">
              Réordonnancement : glisser-déposer (pointeur) ou flèches (clavier). Ordre : {ordre.join(", ") || "—"}
            </span>
          </div>
        </section>

        {/* ── Jetons + export ───────────────────────────────────────────────────── */}
        <section aria-label="Jetons et export" className="flex min-h-0 flex-col gap-2">
          <div className="rounded-lg border border-line bg-bg1 p-2" data-testid="maquette-jetons">
            <h2 className="mb-1 text-[11px] font-medium text-text0">Jetons lus à la source</h2>
            <p className="mb-1 text-[10px] text-text2">
              {tokens.roots.filter((t) => t.value !== null).length}/{ROOT_TOKEN_NAMES.length} valeurs `:root` lues ·
              espacement {tokens.spacing ?? "illisible"}
            </p>
            <ul className="mb-1 max-h-32 overflow-auto text-[10px]">
              {tokens.roots.map((t) => (
                <li key={t.name} className="flex items-center justify-between gap-2">
                  <code className="truncate">{t.name}</code>
                  <span className="flex items-center gap-1">
                    <span
                      aria-hidden
                      className="inline-block h-2.5 w-2.5 rounded-sm border border-line"
                      style={{ background: t.value ?? "transparent" }}
                    />
                    <span className="truncate text-text2">{t.value ?? "absente"}</span>
                  </span>
                </li>
              ))}
            </ul>
            <ul className="list-disc pl-4 text-[10px] text-text2" data-testid="maquette-jetons-limites">
              {tokens.limits.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
            <div className="mt-1 flex items-center gap-1">
              <select
                aria-label="Jeton à proposer"
                value={proposition?.name ?? ""}
                onChange={(e) => setProposition(e.target.value ? { name: e.target.value, value: "" } : null)}
                className="rounded border border-line bg-bg2 px-1 py-0.5 text-[10px]"
              >
                <option value="">Proposer une valeur…</option>
                {ROOT_TOKEN_NAMES.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              {proposition ? (
                <>
                  <input
                    aria-label="Valeur proposée"
                    value={proposition.value}
                    onChange={(e) => setProposition({ ...proposition, value: e.target.value })}
                    className="min-w-0 flex-1 rounded border border-line bg-bg2 px-1 py-0.5 text-[10px]"
                  />
                  <span data-testid="maquette-divergence" className="text-[10px] text-warn">
                    {verdicts[0]?.matchesSource ? "identique à la source" : "divergente"}
                  </span>
                </>
              ) : null}
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col rounded-lg border border-line bg-bg1 p-2" data-testid="maquette-export">
            <h2 className="mb-1 text-[11px] font-medium text-text0">Export TSX</h2>
            <label className="mb-1 block text-[10px] text-text2" htmlFor="maquette-subpath">
              Sous-chemin (≤ {FILE_WRITE_BOUNDS.subpathMax}, contenu ≤ {FILE_WRITE_BOUNDS.contentMax})
            </label>
            <input
              id="maquette-subpath"
              value={subpath}
              onChange={(e) => setSubpath(e.target.value)}
              className="mb-1 w-full rounded border border-line bg-bg2 px-1.5 py-1 text-[11px]"
            />
            <p className="mb-1 text-[10px] text-text2" data-testid="maquette-bornes">
              {bornes.ok ? "Bornes tenues avant dispatch." : `Refus avant dispatch — ${bornes.subject} : ${bornes.message}`}
            </p>
            <div className="mb-1 flex flex-wrap gap-1">
              <button
                type="button"
                onClick={exporter}
                className="rounded-md border border-line bg-bg2 px-2 py-1 text-[11px] hover:bg-bg3"
              >
                Exporter (code + diff)
              </button>
              <button
                type="button"
                onClick={telecharger}
                disabled={!generated.ok}
                className="rounded-md border border-line bg-bg2 px-2 py-1 text-[11px] hover:bg-bg3 disabled:opacity-50"
              >
                Télécharger (n&apos;écrit rien)
              </button>
              <button
                type="button"
                onClick={ecrire}
                disabled={enCours || !generated.ok || !bornes.ok || Boolean(confinement)}
                data-testid="maquette-ecrire"
                className="rounded-md border border-good/40 bg-good/10 px-2 py-1 text-[11px] text-text0 hover:brightness-110 disabled:opacity-50"
              >
                Écrire (gouverné)
              </button>
            </div>
            <p className="mb-1 text-[10px] text-text2">
              Diff : +{resumeDiff.added} / -{resumeDiff.removed} / ={resumeDiff.same}
            </p>
            <pre
              data-testid="maquette-code"
              className="max-h-40 overflow-auto rounded border border-line bg-bg0 p-1.5 text-[10px] leading-tight"
            >
              {generated.ok ? generated.text : "— modèle invalide : aucun code produit —"}
            </pre>
            <pre
              data-testid="maquette-diff"
              className="mt-1 max-h-32 overflow-auto rounded border border-line bg-bg0 p-1.5 text-[10px] leading-tight"
            >
              {diff.length === 0
                ? "— aucun diff : cliquez « Exporter » pour comparer au texte précédent —"
                : diff
                    .map((l) => `${l.kind === "add" ? "+" : l.kind === "del" ? "-" : " "} ${l.text}`)
                    .join("\n")}
            </pre>
            {gouvernance ? (
              <p data-testid="maquette-gouvernance" role="status" className="mt-1 rounded border border-line bg-bg2 p-1 text-[10px]">
                {gouvernance}
              </p>
            ) : null}
            {artefacts ? (
              <ul data-testid="maquette-artefacts" className="mt-1 max-h-24 overflow-auto text-[10px]">
                {artefacts.map((a) => (
                  <li key={a.id} className="truncate">
                    {a.title} · v{a.version ?? 1} · {a.id}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </section>
      </div>

      <footer className="text-[10px] text-text3">
        L&apos;aperçu est une projection, pas une parité de pixels. Aucune écriture avant la décision humaine ;
        aucun jeton du dépôt n&apos;est modifié.
      </footer>
    </div>
  );
}
