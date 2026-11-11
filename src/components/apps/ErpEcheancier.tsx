"use client";

/**
 * Feature 044 (C-123 / P068) T031 — l'**Échéancier** d'un document, sur son détail.
 *
 * Il fait **une** chose : il **lit** `/api/erp/installments` et rend ce que la lecture rend — les
 * lignes du plan, la **promesse** de chacune (part **ou** montant, jamais les deux : XOR de `0032`),
 * son déclencheur, son jour quand elle en a un, son **état dérivé**, et les sommes du document.
 *
 * Ce que l'écran NE fait PAS, et c'est le sujet de la case (plan § 2.4 : « pas un calcul client de
 * plus ») :
 *
 *  1. **il ne recompose aucun total.** `settlementOf`, `scheduleAmounts`, `computeDocumentTotals` ne
 *     sont pas appelés ici. La somme d'un échéancier est déjà jugée **dans le chemin de lecture du
 *     serveur** : `readSchedule` rappelle `buildInstallments`, donc `assertScheduleLines`, et refuse
 *     un plan dont les lignes ne font plus le total du document. Ajouter une addition navigateur
 *     produirait un second additeur — celui que la loi FR-003 du dépôt interdit.
 *  2. **il ne dérive pas l'état.** `state` d'une échéance vient de `GET` (`erp/reconcile.ts` sur le
 *     jour du serveur). Un écran qui rappellerait `installmentStateOf` avec la date du navigateur
 *     afficherait un fait que le serveur n'a pas produit, et deux onglets dans deux fuseaux ne
 *     montreraient plus la même pièce.
 *  3. **il n'encaisse et n'envoie rien.** Aucun bouton de règlement, d'exécution ni de relance : un
 *     encaissement se saisit dans le formulaire de règlement de la Facturation, et il passe par la
 *     voie gouvernée `POST /api/erp/payments` — où la capacité **par échéance** est jugée sous verrou.
 *
 * Deux limitations sont **dites** à l'écran et pas tues (invariant 14) : le jour qu'on ne peut pas
 * donner (`anchorNote` — une échéance « à la livraison » n'a de date que si la livraison est
 * constatée), et le trop-perçu, rendu comme **anomalie** ligne par ligne plutôt que comme un solde
 * négatif qui ressemblerait à un crédit.
 *
 * ETAT NOMMÉ (invariant 15) : tant que l'acte **D-1** (`drizzle/0032` appliqué) manque, la base de
 * l'atelier n'a pas `erp_document_installments` — la route répond en indisponibilité et ce bloc rend
 * le **refus**, jamais « aucun échéancier » : une panne ne se déguise pas en vide.
 */

import { useCallback, useEffect, useState } from "react";
import { getDocumentSchedule, type GovernedInstallmentLine, type GovernedSchedule } from "@/lib/erpClient";
import { installmentTriggerLabel } from "@/lib/erp/installments";
import { installmentStateLabel } from "@/lib/erp/reconcile";
import { settlementLabel } from "@/lib/erp/schedule";
import { formatAmountCents, formatIsoDateFr } from "@/lib/crm/pipeline";
import { displayServerMessage } from "@/lib/session/auth-display";

const messageOf = (err: unknown) => displayServerMessage(err instanceof Error ? err.message : String(err));

const STATE_TAG: Record<string, string> = {
  unpaid: "bg-warn/15 text-warn",
  partial: "bg-accent/15 text-accent",
  paid: "bg-good/15 text-good",
};

/**
 * La **promesse** d'une ligne, rendue telle qu'elle est écrite en base : une part **ou** un montant.
 * Le pourcentage n'est pas une seconde arithmétique — `bps / 100` est le même rendu que celui des
 * taux de TVA de la Facturation (`(taxBps / 100).toFixed(1)`), appliqué à un nombre déjà lu.
 */
export function promesseLigne(line: GovernedInstallmentLine): string {
  if (line.shareBps !== null) {
    return `part ${(line.shareBps / 100).toFixed(2)} % (${line.shareBps} bps)`;
  }
  return `montant ${formatAmountCents(line.promisedAmountCents ?? 0)}`;
}

/** Le jour dû, ou ce qui manque pour le connaître — la limite est dite, pas remplacée par une date inventée. */
export function jourLigne(line: GovernedInstallmentLine): string {
  if (line.dueOn) return formatIsoDateFr(line.dueOn);
  if (line.dueAfterDays === null) return "jour non dérivé";
  const ancre = line.triggerCode === "on_acceptance" ? "après l'acceptation" : "après la livraison";
  return `${line.dueAfterDays} j ${ancre} — ancre non constatée`;
}

/**
 * Une ligne du plan. Elle est exportée parce que c'est **ici** que l'écran pourrait tricher :
 * rappeler `installmentStateOf` avec la date du navigateur produirait un état que `GET` n'a pas
 * rendu. Le `state` est donc affiché **tel quel**, y compris s'il contredit le `due_on` servi —
 * la contradiction est alors un défaut du serveur à montrer, pas à réparer à l'écran.
 */
export function LigneEcheance({ line }: { line: GovernedInstallmentLine }) {
  return (
    <tr data-testid={`erp-echeance-${line.id}`} className="text-text0">
      <td className="py-1 pr-2">
        <span className="font-mono text-[10.5px] text-text3">{line.position}</span>{" "}
        <span className="text-[11.5px]">{line.label}</span>
      </td>
      <td className="py-1 pr-2 text-[10.5px] text-text2">{installmentTriggerLabel(line.triggerCode)}</td>
      <td className="py-1 pr-2 text-[10.5px] text-text2">{jourLigne(line)}</td>
      <td className="py-1 pr-2 text-right font-mono text-[11px] text-text3">{promesseLigne(line)}</td>
      <td className="py-1 pr-2 text-right font-mono text-[11.5px]">{formatAmountCents(line.amountCents)}</td>
      <td className="py-1 pr-2 text-right font-mono text-[11px] text-text2">{formatAmountCents(line.paidCents)}</td>
      <td className="py-1 pr-2 text-right font-mono text-[11px] text-text2">{formatAmountCents(line.capacityCents)}</td>
      <td className="py-1 text-left">
        <span
          data-testid={`erp-echeance-state-${line.id}`}
          className={`rounded px-1.5 py-0.5 text-[10px] ${STATE_TAG[line.state] ?? "bg-white/10 text-text3"}`}
        >
          {installmentStateLabel(line.state)}
        </span>
        {line.daysLate > 0 && (
          <span data-testid={`erp-echeance-late-${line.id}`} className="ml-1 text-[10px] text-bad">
            Retard {line.daysLate} j
          </span>
        )}
      </td>
    </tr>
  );
}

interface Props {
  documentId: string;
  /** Le numéro lu de la liste : il ne sert qu'à nommer le bloc, jamais à calculer. */
  documentLabel: string;
}

export default function ErpEcheancier({ documentId, documentLabel }: Props) {
  const [schedule, setSchedule] = useState<GovernedSchedule | null>(null);
  const [charge, setCharge] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setErreur(null);
    try {
      setSchedule(await getDocumentSchedule(documentId));
    } catch (err) {
      setErreur(messageOf(err));
    } finally {
      setCharge(true);
    }
  }, [documentId]);

  useEffect(() => {
    reload();
  }, [reload]);

  const lignes = schedule?.lines ?? [];
  const somme = schedule?.aggregate ?? null;

  return (
    <div data-testid="erp-echeancier-sheet" className="rounded-lg border border-line bg-bg0/40 p-3 text-[11.5px]">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-medium text-text2">Échéancier — {documentLabel}</span>
        {schedule && (
          <span data-testid="erp-echeancier-asof" className="text-[10px] text-text3">
            sommes et états relus du serveur · dérivé le {schedule.asOf}
          </span>
        )}
      </div>

      {erreur && (
        <div role="alert" data-testid="erp-echeancier-error" className="mb-2 rounded-lg bg-bad/10 px-3 py-2 text-[11px] text-bad">
          {erreur}
        </div>
      )}

      {!charge && !erreur ? (
        <div className="text-text3">Lecture de l&apos;échéancier…</div>
      ) : schedule === null ? null : lignes.length === 0 ? (
        <div data-testid="erp-echeancier-empty" className="text-text3">
          {schedule.anchorNote || "Aucun échéancier posé sur ce document."}
        </div>
      ) : (
        <>
          <table className="w-full">
            <thead>
              <tr className="text-left text-[10.5px] text-text3">
                <th className="py-1 pr-2 font-normal">Rang · intitulé</th>
                <th className="py-1 pr-2 font-normal">Déclencheur</th>
                <th className="py-1 pr-2 font-normal">Jour</th>
                <th className="py-1 pr-2 text-right font-normal">Promesse</th>
                <th className="py-1 pr-2 text-right font-normal">Montant dû</th>
                <th className="py-1 pr-2 text-right font-normal">Réglé</th>
                <th className="py-1 pr-2 text-right font-normal">Reste</th>
                <th className="py-1 font-normal">État dérivé</th>
              </tr>
            </thead>
            <tbody>
              {lignes.map((l) => (
                <LigneEcheance key={l.id} line={l} />
              ))}
            </tbody>
          </table>

          {/* Les trois sommes sont CELLES QUE LE SERVEUR A RENDUES — aucune addition ne passe par ici. */}
          <div data-testid="erp-echeancier-totals" className="mt-2 flex flex-wrap gap-4 text-[11px] text-text3">
            <span>
              Total du document {formatAmountCents(schedule.document.totalCents)} {schedule.document.currency}
            </span>
            <span>Encaissé {formatAmountCents(schedule.document.paidCents)}</span>
            {somme && <span>Reste aux échéances {formatAmountCents(somme.outstandingCents)}</span>}
            {somme && <span>Règlement {settlementLabel(somme.settlement)}</span>}
            {somme && somme.overdueCount > 0 && (
              <span data-testid="erp-echeancier-overdue" className="text-bad">
                {somme.overdueCount} échéance(s) en retard · {formatAmountCents(somme.overdueCents)}
              </span>
            )}
          </div>

          {somme && somme.unassignedCents > 0 && (
            <div data-testid="erp-echeancier-unassigned" className="mt-1 text-[10.5px] text-warn">
              {formatAmountCents(somme.unassignedCents)} encaissé(s) sans échéance ciblée : ils restent au
              document, rien n&apos;est réparti au prorata.
            </div>
          )}

          {somme &&
            somme.overPaid.map((o) => (
              <div
                key={o.id}
                data-testid={`erp-echeancier-overpaid-${o.id}`}
                className="mt-1 rounded-lg bg-bad/10 px-2 py-1 text-[10.5px] text-bad"
              >
                Trop-perçu sur l&apos;échéance {o.id.slice(0, 8)} : {formatAmountCents(o.overCents)} — une anomalie
                à traiter, pas un crédit.
              </div>
            ))}

          {schedule.anchorNote && (
            <div data-testid="erp-echeancier-anchor" className="mt-2 text-[10.5px] text-text3">
              {schedule.anchorNote}
            </div>
          )}
        </>
      )}

      <p className="mt-2 text-[10px] text-text3">
        Cet écran lit et n&apos;encaisse rien : le montant résolu, l&apos;état et le retard viennent du serveur,
        jugés sur son jour. Un règlement se saisit dans le formulaire de règlement, et sa capacité est vérifiée
        à l&apos;écriture sur chaque échéance.
      </p>
    </div>
  );
}
