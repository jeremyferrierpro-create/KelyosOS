"use client";

/**
 * Feature 044 (C-123 / P068) T030 — le bloc **Relances** de la fiche d'affaire.
 *
 * Il fait trois choses, et la liste est close : il **lit** la file d'une affaire, il **programme**
 * une relance, il **clôt** une relance par un résultat humain. Tout passe par `crmClient`, donc par
 * les routes gouvernées `/api/crm/followups` : le tenant vient de la session, l'auteur du principal
 * authentifié, et ce composant n'appelle jamais `fetch` lui-même.
 *
 * Ce que l'écran NE fait PAS — et c'est le sujet, pas une réserve de style :
 *
 *  1. **il ne dérive pas l'état.** « À faire », « aujourd'hui », « en retard » viennent du serveur
 *     (`dueState`, rendu par `GET` seulement). Un écran qui rappellerait `dueStateOf` avec sa propre
 *     date afficherait un fait que le serveur n'a pas produit — et deux onglets dans deux fuseaux
 *     ne montreraient plus la même vérité. Après une programmation ou une clôture, le bloc **relit**
 *     au lieu d'insérer la ligne écrite : l'écriture rend des faits, la lecture rend un état.
 *  2. **il n'envoie rien.** Il n'y a ici **aucun bouton d'envoi** : programmer une relance pose une
 *     ligne à faire ; l'envoi, lui, se décide dans la voie `kernel_mail_outbox` gouvernée (features
 *     021/022), et « décider n'envoie rien » (invariant 4). La phrase est affichée, pas seulement
 *     écrite dans ce commentaire — FR-008 veut que la condition soit **dite à l'écran**.
 *  3. **il ne choisit pas le jour du jour.** Aucun paramètre « aujourd'hui » ne part : la route n'en
 *     accepte pas, et le jour d'ancrage des états dérivés est celui du serveur.
 *
 * La seule valeur que l'écran **pré-remplit** est le modèle proposé selon l'étape relue
 * (`RELANCE_TEMPLATE_BY_STAGE`) : c'est le MÊME tableau que le moteur, il remplit un sélecteur que
 * l'humain peut changer, et le serveur rejugera la valeur envoyée. Une suggestion n'est pas une
 * décision.
 */

import { useCallback, useEffect, useState } from "react";
import {
  listCrmFollowups,
  createCrmFollowup,
  closeCrmFollowup,
  type GovernedFollowupView,
} from "@/lib/crmClient";
import {
  FOLLOWUP_CHANNELS,
  FOLLOWUP_RESULTS,
  FOLLOWUP_TITLE_MAX,
  RELANCE_TEMPLATES,
  RELANCE_TEMPLATE_BY_STAGE,
  dueStateLabel,
  followupChannelLabel,
  followupResultLabel,
  relanceTemplateLabel,
  type FollowupChannel,
  type FollowupResult,
  type RelanceTemplate,
} from "@/lib/crm/followups";
import { dealStageLabel, formatIsoDateFr, isRelanceStage } from "@/lib/crm/pipeline";
import { displayServerMessage } from "@/lib/session/auth-display";

const messageOf = (err: unknown) => displayServerMessage(err instanceof Error ? err.message : String(err));

/** Le modèle proposé d'après l'étape **relue** du serveur ; `null` quand l'étape n'est pas une veille. */
export function modelePropose(stage: string): RelanceTemplate | null {
  return isRelanceStage(stage) ? RELANCE_TEMPLATE_BY_STAGE[stage] : null;
}

const DUE_STATE_TAG: Record<string, string> = {
  done: "bg-white/10 text-text3",
  overdue: "bg-bad/15 text-bad",
  today: "bg-warn/15 text-warn",
  scheduled: "bg-accent/15 text-accent",
  invalid: "bg-bad/15 text-bad",
};

interface Props {
  dealId: string;
  /** Titre et étape relus du serveur : ils ne servent qu'à nommer l'affaire et pré-remplir le modèle. */
  dealTitle: string;
  stage: string;
}

const inputClass =
  "min-w-0 rounded-lg border border-line bg-bg0/60 px-2.5 py-1.5 text-[12px] text-text0 outline-none placeholder:text-text3 focus:border-accent";
const selectClass =
  "rounded-lg border border-line bg-bg0/60 px-1.5 py-1 text-[10.5px] text-text2 outline-none focus:border-accent disabled:opacity-40";

/**
 * Une ligne de la file : les **faits** relus (intitulé, canal, modèle, jour attendu, résultat posé)
 * et l'**état dérivé par le serveur**, rendu par le seul libellé du module pur.
 *
 * Le rendu est jugé ici, à part, parce que c'est le point où l'écran pourrait tricher : appeler
 * `dueStateOf` avec la date du navigateur produirait un état que `GET` n'a pas rendu. La ligne
 * affiche donc `relance.dueState` **tel quel** — y compris quand il est faux (`invalid`).
 */
export function LigneRelance({
  relance,
  busy,
  onClore,
}: {
  relance: GovernedFollowupView;
  busy: boolean;
  onClore: (relance: GovernedFollowupView, resultat: FollowupResult) => Promise<void>;
}) {
  return (
    <li
      data-testid={`crm-relance-${relance.id}`}
      className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-bg1/60 px-2 py-1.5"
    >
      <span className="min-w-0 flex-1 truncate text-[11.5px] text-text0">{relance.title}</span>
      <span className="text-[10.5px] text-text2">{followupChannelLabel(relance.channel)}</span>
      <span className="text-[10.5px] text-text3">{relanceTemplateLabel(relance.templateCode)}</span>
      <span className="text-[10.5px] text-text2">{formatIsoDateFr(relance.dueOn)}</span>
      <span
        data-testid={`crm-relance-state-${relance.id}`}
        className={`rounded px-1.5 py-0.5 text-[10px] ${DUE_STATE_TAG[relance.dueState] ?? "bg-white/10 text-text3"}`}
      >
        {dueStateLabel(relance.dueState)}
      </span>
      {relance.result ? (
        <span data-testid={`crm-relance-result-${relance.id}`} className="text-[10px] text-text3">
          {followupResultLabel(relance.result)}
          {relance.completedOn ? ` · ${formatIsoDateFr(relance.completedOn)}` : ""}
        </span>
      ) : (
        <>
          <label htmlFor={`crm-relance-close-${relance.id}`} className="sr-only">
            Clore la relance « {relance.title} » par un résultat
          </label>
          <select
            id={`crm-relance-close-${relance.id}`}
            data-testid={`crm-relance-close-${relance.id}`}
            value=""
            disabled={busy}
            onChange={(e) => {
              const valeur = e.target.value;
              if (valeur === "") return;
              void onClore(relance, valeur as FollowupResult);
            }}
            className={selectClass}
          >
            <option value="">Clore par…</option>
            {FOLLOWUP_RESULTS.map((r) => (
              <option key={r} value={r}>
                {followupResultLabel(r)}
              </option>
            ))}
          </select>
        </>
      )}
    </li>
  );
}

export default function CrmRelances({ dealId, dealTitle, stage }: Props) {
  const [lignes, setLignes] = useState<GovernedFollowupView[]>([]);
  const [charge, setCharge] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [canal, setCanal] = useState<FollowupChannel>("mail");
  const [modele, setModele] = useState<RelanceTemplate>(modelePropose(stage) ?? "relance_devis");
  const [intitule, setIntitule] = useState("");
  const [jour, setJour] = useState("");

  /**
   * Relit la file de l'affaire. Une RELECTURE, jamais une insertion de la ligne écrite : la
   * programmation et la clôture rendent des faits, seule la lecture rend l'état dérivé.
   */
  const reload = useCallback(async () => {
    setBusy(true);
    setErreur(null);
    try {
      const vue = await listCrmFollowups(dealId);
      setLignes(vue.items);
      setTruncated(vue.truncated);
      setCharge(true);
    } catch (err) {
      // Un refus du serveur arrive TEL QUEL. En particulier tant que `0032` n'est pas joué (acte D-1),
      // une base sans `crm_followups` répond en indisponibilité : l'écran le dit, il ne rend pas
      // « aucune relance » — une panne ne se déguise pas en vide.
      setErreur(messageOf(err));
      setCharge(true);
    } finally {
      setBusy(false);
    }
  }, [dealId]);

  useEffect(() => {
    reload();
  }, [reload]);

  const programmer = async () => {
    const titre = intitule.trim();
    if (titre.length === 0) {
      setErreur("L'intitulé de la relance est requis.");
      return;
    }
    if (jour.length === 0) {
      setErreur("Le jour attendu de la relance est requis : une relance sans jour n'est pas une file.");
      return;
    }
    setBusy(true);
    setErreur(null);
    setNotice(null);
    try {
      await createCrmFollowup({
        dealId,
        channel: canal,
        dueOn: jour,
        templateCode: modele,
        title: titre,
      });
      setIntitule("");
      setJour("");
      setNotice(`Relance programmée pour le ${formatIsoDateFr(jour)}. Elle n'a pas été envoyée : l'envoi se décide dans la voie e-mail gouvernée.`);
      await reload();
    } catch (err) {
      setErreur(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const clore = async (relance: GovernedFollowupView, resultat: FollowupResult) => {
    setBusy(true);
    setErreur(null);
    setNotice(null);
    try {
      await closeCrmFollowup(relance.id, resultat);
      setNotice(`« ${relance.title} » close : ${followupResultLabel(resultat)}.`);
      await reload();
    } catch (err) {
      // `already_closed` (409) rend le résultat, le jour et l'auteur **réellement en base** : le
      // premier geste fait foi, et c'est lui que l'écran affiche, pas celui que le client envoyait.
      setErreur(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  // Une seule fois par rendu : la suggestion est LUE du tableau du moteur, pas recomposée ici.
  const modeleSuggere = modelePropose(stage);

  return (
    <div data-testid="crm-relances-sheet" className="mt-3 rounded-lg border border-line bg-bg0/40 p-3 text-[11.5px]">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-medium text-text2">Relances — {dealTitle}</span>
        <span className="text-[10px] text-text3">
          étape relue du serveur : {dealStageLabel(stage)}
          {modeleSuggere ? ` · modèle proposé : ${relanceTemplateLabel(modeleSuggere)}` : ""}
        </span>
      </div>

      {erreur && (
        <div role="alert" data-testid="crm-relances-error" className="mb-2 rounded-lg bg-bad/10 px-3 py-2 text-[11px] text-bad">
          {erreur}
        </div>
      )}
      {notice && !erreur && (
        <div data-testid="crm-relances-notice" className="mb-2 rounded-lg bg-good/10 px-3 py-2 text-[11px] text-good">
          {notice}
        </div>
      )}
      {truncated && (
        <div data-testid="crm-relances-truncated" className="mb-2 rounded-lg bg-warn/10 px-3 py-2 text-[11px] text-warn">
          Liste tronquée : seules les {lignes.length} premières relances de cette affaire sont affichées.
        </div>
      )}

      {!charge && !erreur ? (
        <div className="text-text3">Chargement des relances…</div>
      ) : lignes.length === 0 ? (
        <div data-testid="crm-relances-empty" className="text-text3">
          Aucune relance sur cette affaire.
        </div>
      ) : (
        <ul className="mb-3 space-y-1.5">
          {lignes.map((f) => (
            <LigneRelance key={f.id} relance={f} busy={busy} onClore={clore} />
          ))}
        </ul>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void programmer();
        }}
        data-testid="crm-relances-form"
        className="flex flex-wrap items-center gap-2"
      >
        <label htmlFor={`crm-relance-canal-${dealId}`} className="sr-only">
          Canal de la relance
        </label>
        <select
          id={`crm-relance-canal-${dealId}`}
          value={canal}
          disabled={busy}
          onChange={(e) => setCanal(e.target.value as FollowupChannel)}
          className={selectClass}
        >
          {FOLLOWUP_CHANNELS.map((c) => (
            <option key={c} value={c}>
              {followupChannelLabel(c)}
            </option>
          ))}
        </select>

        <label htmlFor={`crm-relance-modele-${dealId}`} className="sr-only">
          Modèle de message
        </label>
        <select
          id={`crm-relance-modele-${dealId}`}
          value={modele}
          disabled={busy}
          onChange={(e) => setModele(e.target.value as RelanceTemplate)}
          className={selectClass}
        >
          {RELANCE_TEMPLATES.map((t) => (
            <option key={t} value={t}>
              {relanceTemplateLabel(t)}
            </option>
          ))}
        </select>

        <label htmlFor={`crm-relance-titre-${dealId}`} className="sr-only">
          Intitulé de la relance
        </label>
        <input
          id={`crm-relance-titre-${dealId}`}
          value={intitule}
          onChange={(e) => setIntitule(e.target.value)}
          placeholder="Intitulé de la relance *"
          maxLength={FOLLOWUP_TITLE_MAX}
          className={`${inputClass} min-w-40 flex-1`}
        />
        <label htmlFor={`crm-relance-jour-${dealId}`} className="sr-only">
          Jour attendu de la relance
        </label>
        <input
          id={`crm-relance-jour-${dealId}`}
          type="date"
          value={jour}
          disabled={busy}
          onChange={(e) => setJour(e.target.value)}
          className={inputClass}
        />
        <button
          type="submit"
          disabled={busy}
          data-testid="crm-relances-schedule"
          className="rounded-lg bg-accent/20 px-3 py-1.5 text-[11.5px] font-medium text-accent hover:bg-accent/30 disabled:opacity-40"
        >
          {busy ? "…" : "Programmer"}
        </button>
      </form>

      <p className="mt-2 text-[10px] text-text3">
        Programmer n&apos;envoie rien : la relance est une ligne à faire, et son envoi se décide dans la
        voie e-mail gouvernée. Le jour de clôture est celui du serveur, pas celui du navigateur.
      </p>
    </div>
  );
}
