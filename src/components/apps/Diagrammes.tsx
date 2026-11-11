"use client";

/**
 * Feature 030 (C-109 / P073) **T021 / T022 / T023** — l'écran d'atelier : diagrammes et schémas.
 *
 * Ce que l'écran **fait** : il tient une source, il la donne au moteur **local** (`src/lib/atelier`), il
 * rend ce que le moteur rend — ou la liste de ce qu'il a refusé —, il envoie le texte à `/api/artifacts`
 * par `persistenceClient`, et il relit la **structure** de la base par la seule voie nouvelle de l'unité
 * (`GET /api/atelier/reverse-schema`, portée `project:read`).
 *
 * Ce que l'écran **ne fait pas**, et c'est le sujet de trois garde-fous, pas une réserve de style :
 *
 *  1. **il ne re-déclare aucune liste.** Le sélecteur de nature est mappé depuis `DIAGRAM_KINDS`, la
 *     galerie de gabarits depuis `DIAGRAM_TEMPLATES`. Une nature non tenue reste **dans** la liste, en
 *     option **désactivée**, et son motif est écrit lisiblement : `spec.md` § 1 et décision D-1 — Mermaid
 *     n'a aucune syntaxe de cas d'usage, et l'afficher grisé vaut mieux que d'écrire en silence un second
 *     moteur de mise en page (`Diagrammes.test.ts` juge la grise **et** le motif).
 *  2. **il ne rend jamais un demi-diagramme.** `renderDiagram` renvoie `ok:false` **sans SVG** : l'écran
 *     n'a donc rien à dessiner à côté des diagnostics. C'est voulu — un rectangle vide sur une syntaxe
 *     incomprise est une réussite fausse.
 *  3. **il n'applique rien.** L'onglet schéma montre le MCD, le MLD, le DDL et le drizzle **en lecture**,
 *     et le diff **contre un texte fourni par l'opérateur**. Aucun bouton d'exécution, aucune écriture
 *     dans `drizzle/`, aucun acte en base (`plan.md` § 5.4, décision D-6). Les mots qui laisseraient
 *     croire le contraire sont jugés absents du rendu.
 *
 * Deux limites sont **dites à l'écran** (`plan.md` § 5.6 et § 5.3), pas enterrées dans un module :
 * la relecture est une photographie datée d'un schéma **partagé** (les tenants de Kelyos sont une colonne,
 * pas des schémas — la structure n'est donc pas filtrable), et l'export PNG est une rastérisation
 * **navigateur** du même SVG.
 *
 * Le SVG est montré par une **URL de données** sur une balise `img` (`alt` = l'alternative textuelle du
 * moteur), jamais par `innerHTML` : la chaîne rendue est échappée par `svg.ts`, mais la porte du DOM
 * n'a aucune raison d'être ouverte là où une image suffit. Le module pur `png.ts` calcule les dimensions
 * du raster ; la couture `new Image()` → `toBlob` est ici, faute d'outil de test DOM dans le dépôt, et
 * c'est l'E2E (T026) qui la joue.
 */

import { useId, useMemo, useState } from "react";

import { DIAGRAM_KINDS, type DiagramKindId } from "@/lib/atelier/diagrams/kinds";
import { DIAGRAM_TEMPLATES } from "@/lib/atelier/diagrams/templates";
import { renderDiagram } from "@/lib/atelier/diagrams/render";
import type { DiagramDiagnostic } from "@/lib/atelier/diagrams/parse";
import { cibleRaster, rasteriser } from "@/lib/atelier/diagrams/png";
import { vueMcd, vueMld } from "@/lib/atelier/schema/views";
import { diffTextes, genererDdl, genererDrizzle } from "@/lib/atelier/schema/generate";
import type { ModeleSchema, ViolationSchema } from "@/lib/atelier/schema/model";
import { lireRelectureSchema } from "@/lib/atelierClient";
import { listRemoteArtifacts, saveRemoteArtifact, type RemoteArtifact } from "@/lib/persistenceClient";
import { displayServerMessage } from "@/lib/session/auth-display";

const messageOf = (err: unknown) => displayServerMessage(err instanceof Error ? err.message : String(err));

const TYPES_ATELIER = ["diagram", "schema_model"] as const;
const TITRE_DEFAUT = "Diagramme atelier";

/** La nature choisie au départ est la première **tenue** de la liste du moteur. */
const KIND_INITIAL = (DIAGRAM_KINDS.find((k) => k.held) ?? DIAGRAM_KINDS[0]!).id;

/**
 * Liste des refus, rendue telle quelle (`FR-004`). Le `code` est affiché parce que l'opérateur doit
 * pouvoir le citer : c'est la chaîne que la preuve live et le journal du serveur nomment.
 */
export function ListeErreurs({ diagnostics, motif }: { diagnostics: readonly DiagramDiagnostic[]; motif?: string | null }) {
  return (
    <div data-testid="atelier-errors" role="alert" className="rounded-lg border border-bad/40 bg-bad/10 p-2 text-[11px]">
      <p className="mb-1 font-medium text-bad">
        {diagnostics.length} refus du moteur — rien n&apos;est dessiné à côté.
      </p>
      {motif ? <p className="mb-1 text-bad">Motif : {motif}</p> : null}
      <ul className="space-y-1">
        {diagnostics.map((d, i) => (
          <li key={`${d.code}-${d.ligne}-${d.colonne}-${i}`} data-testid={`atelier-error-${i}`} className="text-text1">
            <span className="font-medium">{d.code}</span> — ligne {d.ligne}, colonne {d.colonne} : attendu{' '}
            « {d.attendu} », reçu « {d.recu} ».
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Le volet rendu : une `img` portant l&apos;URL de données du SVG, aux **dimensions du canevas**, avec
 * l&apos;alternative textuelle du moteur en `alt` **et** en légende reliée (`aria-describedby`).
 * Le conteneur est focusable : un diagramme large se parcourt au clavier.
 */
export function FigureRendue({
  svg,
  largeur,
  hauteur,
  description,
}: {
  svg: string;
  largeur: number;
  hauteur: number;
  description: string;
}) {
  const idDescription = useId();
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  // Le SVG vient du moteur local, en URL de données : `next/image` n'a rien à optimiser (aucun réseau)
  // et refuserait un SVG en data-URL sans relaxer la configuration. L'élément nu est donc voulu.
  return (
    <figure data-testid="atelier-render" tabIndex={0} aria-describedby={idDescription} className="m-0">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img data-testid="atelier-img" src={dataUrl} width={largeur} height={hauteur} alt={description} className="max-w-full" />
      <figcaption id={idDescription} className="mt-1 text-[10.5px] text-text2">
        {description}
      </figcaption>
    </figure>
  );
}

/**
 * Les violations du DDL rendues en **liste lisible** : une ligne par (`code`, entité), huit au plus, et
 * le reste compté. Sans ce regroupement, le catalogue réel de l'atelier alignerait 224 lignes
 * d'à-peu-près la même faute — un refus qui noie l'information qu'il vient donner.
 */
function violationsDeDdl(violations: readonly ViolationSchema[]): { ligne: string }[] {
  const groupees = new Map<string, { n: number; detail: string }>();
  for (const v of violations) {
    const cle = `${v.code} · ${v.entite ?? "—"}`;
    const vue = groupees.get(cle);
    if (vue) vue.n += 1;
    else groupees.set(cle, { n: 1, detail: v.detail });
  }
  const lignes = [...groupees.entries()].slice(0, 8).map(([cle, { n, detail }]) => ({
    ligne: n > 1 ? `${cle} (${n}×) — ${detail}` : `${cle} — ${detail}`,
  }));
  const reste = groupees.size - lignes.length;
  if (reste > 0) lignes.push({ ligne: `et ${reste} autre(s) forme(s) de violation.` });
  return lignes;
}

/**
 * L&apos;onglet schéma, en **lecture**. Trois états, et ils ne se ressemblent pas : rien de relu
 * (`modele` nul, aucune panne), panne nommée (`erreur`), modèle relu. Le troisième seul rend des vues.
 */
export function PanneauSchema({
  modele,
  horodatage,
  erreur,
  texteExistant,
}: {
  modele: ModeleSchema | null;
  horodatage: string | null;
  erreur: string | null;
  texteExistant: string;
}) {
  if (erreur) {
    return (
      <div data-testid="atelier-schema-erreur" role="alert" className="rounded-lg border border-bad/40 bg-bad/10 p-2 text-[11px] text-bad">
        La relecture a été refusée : {erreur} Ce n&apos;est pas une base vide.
      </div>
    );
  }
  if (!modele) {
    return (
      <div data-testid="atelier-schema-rien" className="rounded-lg border border-line bg-bg0/40 p-2 text-[11px] text-text2">
        Aucun modèle relu : le canevas, le MCD, le MLD et le DDL n&apos;existent qu&apos;après « ERD depuis
        la base ». Un échec de relecture s&apos;affiche comme un échec, jamais comme « aucune table ».
      </div>
    );
  }

  const ddl = genererDdl(modele);
  const drizzle = genererDrizzle(modele);
  const baseDeComparaison = texteExistant.trim().length > 0;
  const diff = baseDeComparaison ? diffTextes(texteExistant, ddl.ok ? ddl.texte : "") : [];

  return (
    <div data-testid="atelier-schema" className="space-y-3 text-[11px]">
      <p className="text-text3">
        {modele.entites.length} entité(s), {modele.relations.length} relation(s) — relecture du{" "}
        <span className="text-text1">{horodatage ?? "horodatage absent"}</span>.
      </p>

      <ul data-testid="atelier-entites" className="grid gap-2 sm:grid-cols-2">
        {modele.entites.map((e) => (
          <li key={e.nom} data-testid={`atelier-entite-${e.nom}`} className="rounded-lg border border-line bg-bg1/60 p-2">
            <p className="font-medium text-text0">{e.nom}</p>
            <ul className="mt-1 space-y-0.5 text-text2">
              {e.attributs.map((a) => (
                <li key={a.nom}>
                  {a.nom} : {a.type}
                  {a.identifiant ? " · identifiant" : ""}
                  {a.cle ? ` · clef étrangère vers ${a.cle.entite}.${a.cle.attribut}` : ""}
                  {a.obligatoire ? "" : " · facultatif"}
                  {a.commentaire ? ` — ${a.commentaire}` : ""}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>

      <div className="grid gap-2 lg:grid-cols-2">
        <div>
          <p className="mb-1 text-[10.5px] font-medium text-text2">MCD (entités et cardinalités écrites)</p>
          <pre data-testid="atelier-mcd" className="max-h-64 overflow-auto rounded-lg border border-line bg-bg0/60 p-2 text-[10.5px] whitespace-pre-wrap">
            {vueMcd(modele)}
          </pre>
        </div>
        <div>
          <p className="mb-1 text-[10.5px] font-medium text-text2">MLD (tables et clefs)</p>
          <pre data-testid="atelier-mld" className="max-h-64 overflow-auto rounded-lg border border-line bg-bg0/60 p-2 text-[10.5px] whitespace-pre-wrap">
            {vueMld(modele)}
          </pre>
        </div>
      </div>

      {ddl.ok ? (
        <div>
          <p className="mb-1 text-[10.5px] font-medium text-text2">Texte DDL — lecture seule</p>
          <pre data-testid="atelier-ddl" className="max-h-64 overflow-auto rounded-lg border border-line bg-bg0/60 p-2 text-[10.5px] whitespace-pre-wrap">
            {ddl.texte}
          </pre>
        </div>
      ) : (
        <div data-testid="atelier-ddl-refus" role="alert" className="rounded-lg border border-bad/40 bg-bad/10 p-2 text-[11px] text-bad">
          {/* Le compte seul serait un refus muet : « 224 violations » ne se corrige pas. Les fautes sont
              **désignées par leur code**, comme partout dans le moteur (SC-002), avec le même plafond de
              lecture que la liste d&apos;erreurs du volet diagrammes. Mesuré en G7 sur le catalogue réel de
              l&apos;atelier : `FK_TARGET_NOT_IDENTITY` (clefs composées) et `ATTRIBUTE_NAME_RESERVED`. */}
          Génération bloquée : {ddl.violations.length} violation(s) dans le modèle relu.
          <ul data-testid="atelier-ddl-violations" className="mt-1 space-y-0.5 font-mono text-[10.5px]">
            {violationsDeDdl(ddl.violations).map((v) => (
              <li key={v.ligne}>{v.ligne}</li>
            ))}
          </ul>
          {ddl.violations.length > 0 && (
            <p className="mt-1 text-text2">
              Un modèle relu du catalogue partagé peut être trop riche pour le DDL : ses clefs étrangères
              composées (tenant + identifiant) ne tiennent pas dans le modèle d&apos;atelier. Relisez un
              sous-ensemble de tables, le DDL se générera sur ce que le modèle sait exprimer.
            </p>
          )}
        </div>
      )}

      <div>
        <p className="mb-1 text-[10.5px] font-medium text-text2">Texte drizzle (`pgTable`) — lecture seule</p>
        <pre data-testid="atelier-drizzle" className="max-h-64 overflow-auto rounded-lg border border-line bg-bg0/60 p-2 text-[10.5px] whitespace-pre-wrap">
          {drizzle.ok ? drizzle.texte : "—"}
        </pre>
      </div>

      <div data-testid="atelier-diff">
        <p className="mb-1 text-[10.5px] font-medium text-text2">Diff du DDL contre le texte que vous fournissez</p>
        {!baseDeComparaison ? (
          <p className="text-text3">
            Aucune base de comparaison : le diff se fait contre un texte existant, collé ci-dessus. Le diff
            n&apos;applique rien — c&apos;est une lecture, pas un acte.
          </p>
        ) : (
          <ul className="max-h-64 space-y-0.5 overflow-auto rounded-lg border border-line bg-bg0/60 p-2 font-mono text-[10.5px]">
            {diff.map((l, i) => (
              <li key={`${l.marque}-${i}-${l.texte.slice(0, 24)}`} data-testid="atelier-diff-ligne" className={l.marque === "+" ? "text-good" : l.marque === "-" ? "text-bad" : "text-text3"}>
                {l.marque} {l.texte}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default function Diagrammes() {
  const [onglet, setOnglet] = useState<"diagrammes" | "schema">("diagrammes");
  const [kindId, setKindId] = useState<DiagramKindId>(KIND_INITIAL);
  const [source, setSource] = useState("");
  const [titre, setTitre] = useState(TITRE_DEFAUT);
  const [gabaritId, setGabaritId] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [artefacts, setArtefacts] = useState<RemoteArtifact[] | null>(null);
  const [modele, setModele] = useState<ModeleSchema | null>(null);
  const [horodatage, setHorodatage] = useState<string | null>(null);
  const [erreurSchema, setErreurSchema] = useState<string | null>(null);
  const [texteExistant, setTexteExistant] = useState("");
  const [filtreTables, setFiltreTables] = useState("");

  const rendu = useMemo(() => renderDiagram(source), [source]);
  const nonTenues = DIAGRAM_KINDS.filter((k) => !k.held);
  const gabaritsDuGenre = DIAGRAM_TEMPLATES.filter((t) => t.kind === kindId);

  const chargerSource = (texte: string) => {
    setSource(texte);
    setNotice(null);
  };

  const enregistrer = async () => {
    if (source.trim().length === 0) {
      setErreur("Aucun texte à enregistrer : la source est vide.");
      return;
    }
    setBusy(true);
    setErreur(null);
    setNotice(null);
    try {
      const kind = rendu.ok ? rendu.kind : kindId;
      const enregistre = await saveRemoteArtifact({
        title: titre.trim().length > 0 ? titre.trim() : TITRE_DEFAUT,
        type: "diagram",
        content: source,
        filePath: `atelier/${kind}.md`,
        metadata: { language: "mermaid", tags: ["atelier", kind] },
      });
      setNotice(
        `Enregistré sous « ${enregistre.title} », version ${enregistre.version}. Le type est relu depuis l'artefact, et une clé hors contrat (par exemple un attribut d'atelier non déclaré) disparaît silencieusement à l'écriture : c'est la mesure de T016, pas une supposition.`,
      );
    } catch (err) {
      setErreur(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const recharger = async () => {
    setBusy(true);
    setErreur(null);
    try {
      const tous = await listRemoteArtifacts({ limit: 50 });
      setArtefacts(tous.filter((a) => (TYPES_ATELIER as readonly string[]).includes(a.type)));
    } catch (err) {
      // Un refus n'est pas une liste vide : la différence est à l'écran, pas seulement dans le code.
      setArtefacts(null);
      setErreur(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const relireLaBase = async () => {
    setBusy(true);
    setErreur(null);
    setErreurSchema(null);
    setNotice(null);
    try {
      // Liste **facultative** : vide, la voie relit tout le catalogue (et le plafond de 60 tables se
      // nomme alors d'elle-même) ; remplie, elle cible. La voie refuse le hors-format avant la base.
      const relue = await lireRelectureSchema(filtreTables.split(",").map((t) => t.trim()).filter((t) => t.length > 0));
      setModele(relue.modele);
      setHorodatage(relue.horodatage);
      chargerSource(relue.source);
      setKindId("er");
      setNotice(
        `Relecture du ${relue.horodatage} : ${relue.tables} table(s) sur ${relue.nomsTables.length} nommée(s), ${relue.colonnes} colonne(s), ${relue.clesEtrangeres} clef(s) étrangère(s), ${relue.violations} violation(s).`,
      );
    } catch (err) {
      setErreurSchema(messageOf(err));
      setErreur(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const telecharger = (nom: string, blob: Blob) => {
    const url = URL.createObjectURL(blob);
    const lien = document.createElement("a");
    lien.href = url;
    lien.download = nom;
    lien.click();
    URL.revokeObjectURL(url);
  };

  const exporterSvg = () => {
    if (!rendu.ok) {
      setErreur("Rien à exporter : le moteur a refusé cette source.");
      return;
    }
    telecharger(`${titreSanitaire()}.svg`, new Blob([rendu.svg], { type: "image/svg+xml" }));
    setNotice("Texte SVG exporté — le même que celui rendu à l'écran.");
  };

  /**
   * PNG = le **même** SVG que celui affiché, rastérisé par le navigateur à l'échelle 2. Le calcul des
   * dimensions et les deux refus (image non chargée, contexte absent) sont faits par `png.ts`, hors DOM,
   * donc jugés sans fenêtre (`png.test.ts`, T022). La couture `Image`/`toBlob` est ici et se joue en E2E.
   */
  const exporterPng = () => {
    if (!rendu.ok) {
      setErreur("Rien à exporter : le moteur a refusé cette source.");
      return;
    }
    const cible = cibleRaster({ svg: rendu.svg, largeur: rendu.canvas.width, hauteur: rendu.canvas.height, echelle: 2 });
    if (!cible.ok) {
      setErreur(`Export refusé : ${cible.motif}`);
      return;
    }
    setBusy(true);
    setErreur(null);
    const canevas = document.createElement("canvas");
    const image = new Image();
    image.onload = () => {
      // Le **vrai** objet passe à `rasteriser` : `png.ts` n'en lit que la taille et le rend tel quel au
      // `drawImage` du navigateur. Un objet-taille fabriqué ici satisferait le test et lèverait un
      // `TypeError` dans le navigateur — l'export « réussi » qui ne s'ouvre pas.
      const dessine = rasteriser<HTMLImageElement>(cible, canevas, image);
      if (!dessine.dessine) {
        setBusy(false);
        setErreur(`Export refusé : ${dessine.motif}`);
        return;
      }
      canevas.toBlob((blob) => {
        setBusy(false);
        if (!blob) {
          setErreur("Export refusé : le navigateur n'a produit aucun binaire.");
          return;
        }
        telecharger(`${titreSanitaire()}.png`, blob);
        setNotice(`PNG exporté en ${dessine.largeur}×${dessine.hauteur} — rastérisation navigateur du même SVG.`);
      }, "image/png");
    };
    image.onerror = () => {
      setBusy(false);
      setErreur("Export refusé : le SVG n'a pas pu être chargé dans le navigateur.");
    };
    image.src = cible.dataUrl;
  };

  const titreSanitaire = () => titre.trim().replace(/[^\w\-]+/g, "_").slice(0, 60) || "atelier";

  const action =
    "rounded-lg border border-line bg-bg1/60 px-2.5 py-1.5 text-[11px] text-text1 hover:border-accent disabled:opacity-40";

  // `pb-36` (144 px) n'est pas une aération : le dock est un `fixed bottom-2 z-[110]` qui **grossit**
  // sous le pointeur — mesuré dans src/components/os/Dock.tsx : BASE 52 × (1 + MAX_SCALE 0.8) = 93,6 px
  // par item, plus le padding de la barre et le décalage de 8 px, soit une bande qui remonte à ~606 px
  // dans une fenêtre de 720. La rangée d'actions de l'atelier tombait dedans : le clic était intercepté
  // (`<div role="toolbar" aria-label="Dock des applications"> … intercepts pointer events`) et l'élément
  // n'était jamais « stable » — le grossissement suit la souris, donc la cible fuit le pointeur. Une
  // réserve de 96 px (`pb-24`) laissait encore la rangée à 631 px, dans la bande ; 144 px la met à ~580.
  return (
    <section
      data-testid="atelier-root"
      role="region"
      aria-label="Atelier diagrammes et schémas"
      className="h-full overflow-auto p-3 pb-36 text-[11.5px]"
    >
      <div role="tablist" aria-label="Natures de l'atelier" className="mb-3 flex gap-1.5">
        <button
          type="button"
          role="tab"
          id="atelier-tab-diagrammes"
          aria-selected={onglet === "diagrammes"}
          aria-controls="atelier-panel-diagrammes"
          data-testid="atelier-tab-diagrammes"
          onClick={() => setOnglet("diagrammes")}
          className={action}
        >
          Diagrammes
        </button>
        <button
          type="button"
          role="tab"
          id="atelier-tab-schema"
          aria-selected={onglet === "schema"}
          aria-controls="atelier-panel-schema"
          data-testid="atelier-tab-schema"
          onClick={() => setOnglet("schema")}
          className={action}
        >
          Schéma
        </button>
      </div>

      {/* L&apos;action est **partagée** : la relecture remplit à la fois la source `erDiagram` du volet
          diagrammes et le modèle du volet schéma. La loger dans l&apos;un des deux panneaux la rendait
          invisible depuis l&apos;autre — et l&apos;état vide du volet schéma nomme justement ce bouton.
          Mesuré en G7 (`log/v9-g7-e2e-atelier-schema.log`) : le clic attendait un élément non visible. */}
      <div className="mb-3 flex flex-wrap gap-1.5">
        <button type="button" data-testid="atelier-action-reverse" disabled={busy} onClick={() => void relireLaBase()} className={action}>
          ERD depuis la base
        </button>
      </div>

      {/* La limite est **attachée à l&apos;action**, pas à l&apos;un des deux volets : le bouton est partagé,
          sa restriction doit être lisible depuis les deux onglets (mesuré en G7 : rangée dans le panneau
          diagrammes, elle était `hidden` depuis l&apos;onglet schéma, qui est justement celui qui l&apos;explique). */}
      <p data-testid="atelier-limite-reverse" className="mb-3 text-[10px] text-text3">
        « ERD depuis la base » est une <strong>photographie datée</strong> de la structure de la base de
        l&apos;atelier : les tenants Kelyos tiennent dans un <strong>schéma partagé</strong> (une colonne
        de tenant, pas des schémas séparés), donc la structure lue n&apos;est pas filtrable par tenant.
        La portée <span className="font-mono">project:read</span> ferme la voie, et aucune valeur de
        ligne n&apos;est lue.
      </p>

      {notice && (
        <div data-testid="atelier-notice" className="mb-2 rounded-lg bg-good/10 px-3 py-2 text-[11px] text-good">
          {notice}
        </div>
      )}
      {erreur && (
        <div data-testid="atelier-error-global" role="alert" className="mb-2 rounded-lg bg-bad/10 px-3 py-2 text-[11px] text-bad">
          {erreur}
        </div>
      )}

      <div
        role="tabpanel"
        id="atelier-panel-diagrammes"
        aria-labelledby="atelier-tab-diagrammes"
        hidden={onglet !== "diagrammes"}
        className="space-y-3"
      >
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="atelier-kind" className="text-[10.5px] text-text2">
            Nature
          </label>
          <select
            id="atelier-kind"
            data-testid="atelier-kind"
            value={kindId}
            onChange={(e) => {
              setKindId(e.target.value as DiagramKindId);
              setGabaritId("");
            }}
            className={action}
          >
            {DIAGRAM_KINDS.map((k) => (
              <option key={k.id} value={k.id} disabled={!k.held} title={k.held ? k.couvre : k.motif}>
                {k.label}
              </option>
            ))}
          </select>

          <label htmlFor="atelier-template" className="text-[10.5px] text-text2">
            Gabarit
          </label>
          <select
            id="atelier-template"
            data-testid="atelier-template"
            value={gabaritId}
            onChange={(e) => {
              const id = e.target.value;
              setGabaritId(id);
              const g = DIAGRAM_TEMPLATES.find((t) => t.id === id);
              if (g) chargerSource(g.source);
            }}
            className={action}
          >
            <option value="">— choisir un gabarit —</option>
            {gabaritsDuGenre.map((t) => (
              <option key={t.id} value={t.id} title={t.aide}>
                {t.label}
              </option>
            ))}
          </select>

          <label htmlFor="atelier-titre" className="text-[10.5px] text-text2">
            Titre
          </label>
          <input
            id="atelier-titre"
            data-testid="atelier-titre"
            value={titre}
            onChange={(e) => setTitre(e.target.value)}
            className={`${action} min-w-40 flex-1`}
          />
        </div>

        {nonTenues.length > 0 && (
          <ul data-testid="atelier-refus-kinds" aria-live="polite" className="space-y-1 rounded-lg border border-line bg-bg0/40 p-2 text-[10.5px] text-text2">
            {nonTenues.map((k) => (
              <li key={k.id} data-testid={`atelier-refus-${k.id}`}>
                <span className="font-medium text-text1">{k.label}</span> n&apos;est pas tenu ici : {k.motif}
              </li>
            ))}
          </ul>
        )}

        <div className="grid gap-3 lg:grid-cols-2">
          <div>
            <label htmlFor="atelier-source" className="mb-1 block text-[10.5px] text-text2">
              Source (sous-ensemble Mermaid tenu par le moteur local)
            </label>
            <textarea
              id="atelier-source"
              data-testid="atelier-source"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              rows={14}
              spellCheck={false}
              aria-describedby="atelier-source-aide"
              className="w-full rounded-lg border border-line bg-bg0/60 p-2 font-mono text-[10.5px] text-text0 outline-none focus:border-accent"
            />
            <p id="atelier-source-aide" className="mt-1 text-[10px] text-text3">
              Une syntaxe hors de la liste tenue est refusée avec son motif, jamais rendue à peu près.
            </p>
          </div>

          <div>
            <p className="mb-1 text-[10.5px] text-text2">Rendu</p>
            {!source.trim() ? (
              <p data-testid="atelier-render-vide" className="rounded-lg border border-line bg-bg0/40 p-2 text-[10.5px] text-text3">
                Aucun texte saisi : le moteur n&apos;a rien à rendre.
              </p>
            ) : rendu.ok ? (
              <FigureRendue svg={rendu.svg} largeur={rendu.canvas.width} hauteur={rendu.canvas.height} description={rendu.description} />
            ) : (
              <ListeErreurs diagnostics={rendu.diagnostics} motif={rendu.motif ?? null} />
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button type="button" data-testid="atelier-action-save" disabled={busy} onClick={() => void enregistrer()} className={action}>
            Enregistrer
          </button>
          <button type="button" data-testid="atelier-action-reload" disabled={busy} onClick={() => void recharger()} className={action}>
            Recharger
          </button>
          <button type="button" data-testid="atelier-action-svg" disabled={busy || !rendu.ok} onClick={exporterSvg} className={action}>
            Exporter SVG
          </button>
          <button type="button" data-testid="atelier-action-png" disabled={busy || !rendu.ok} onClick={exporterPng} className={action}>
            Exporter PNG
          </button>
        </div>

        {artefacts === null ? null : artefacts.length === 0 ? (
          <p data-testid="atelier-artefacts-vide" className="text-[10.5px] text-text3">
            Aucun artefact d&apos;atelier relu pour cet espace.
          </p>
        ) : (
          <ul data-testid="atelier-artefacts" className="space-y-1">
            {artefacts.map((a) => (
              <li key={a.id} data-testid={`atelier-artefact-${a.id}`} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-bg1/60 px-2 py-1">
                <button type="button" onClick={() => chargerSource(a.content)} className={action}>
                  Relire « {a.title} »
                </button>
                <span className="text-[10.5px] text-text2">{a.type}</span>
                <span className="text-[10.5px] text-text3">version {a.version}</span>
              </li>
            ))}
          </ul>
        )}

      </div>

      <div
        role="tabpanel"
        id="atelier-panel-schema"
        aria-labelledby="atelier-tab-schema"
        hidden={onglet !== "schema"}
        className="space-y-3"
      >
        <label htmlFor="atelier-diff-base" className="block text-[10.5px] text-text2">
          Texte de comparaison du diff (facultatif)
        </label>
        <textarea
          id="atelier-diff-base"
          data-testid="atelier-diff-base"
          value={texteExistant}
          onChange={(e) => setTexteExistant(e.target.value)}
          rows={5}
          spellCheck={false}
          placeholder="Collez ici le DDL déjà en place pour voir le diff ligne à ligne."
          className="w-full rounded-lg border border-line bg-bg0/60 p-2 font-mono text-[10.5px] text-text0 outline-none focus:border-accent"
        />
        <div className="mb-1 flex flex-wrap items-center gap-2">
          <label htmlFor="atelier-schema-tables" className="text-[10.5px] text-text2">
            Tables à relire (facultatif)
          </label>
          <input
            id="atelier-schema-tables"
            data-testid="atelier-schema-tables"
            value={filtreTables}
            onChange={(e) => setFiltreTables(e.target.value)}
            placeholder="ex. artifacts, kernel_projects — vide = tout le catalogue"
            className={`${action} min-w-56 flex-1 font-mono text-[10.5px]`}
          />
        </div>
        <PanneauSchema modele={modele} horodatage={horodatage} erreur={erreurSchema} texteExistant={texteExistant} />
        <p data-testid="atelier-limite-ddl" className="text-[10px] text-text3">
          Le DDL et le drizzle sont des <strong>textes relus</strong>, pas des ordres : rien ici ne les
          passe dans la base. L&apos;écriture reste un acte du hub de production web (`specs/042`), et la
          chaîne client est ouverte tant que ce hub n&apos;est pas livré.
        </p>
      </div>
    </section>
  );
}
