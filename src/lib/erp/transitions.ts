/**
 * Feature 018 — cycle de vie commercial (module PUR, sans I/O).
 *
 * FR-005 : la transition est décidée par une **fonction pure** appliquée à la valeur
 * RÉELLEMENT en base, jamais à ce que le client prétend. Le dépôt lit le statut courant,
 * appelle `canTransition`, puis écrit — et une transition refusée répond `409`, pas `400` :
 * la requête est bien formée, c'est l'état du document qui s'y oppose.
 *
 * LA MATRICE EST DUO : elle est écrite ici **et** en base (`erp_documents_kind_status_chk`,
 * migration 0018). Si le code autorisait un statut que la base ignore, l'écriture échouerait
 * en `23514` ; si la base autorisait ce que le code refuse, on aurait une porte dérobée. Les
 * deux listes sont donc comparées par test (`erp-pure.test.ts`) — une divergence ne peut pas
 * survivre à la suite.
 *
 * TROIS CONSÉQUENCES VOLONTAIRES :
 *   - `accepted` et `refused` sont **terminaux** pour un devis : la suite d'un devis accepté
 *     est la conversion (`canConvertToInvoice`), pas un retour à l'équilibre du brouillon ;
 *   - un document `sent` **ne se réécrit plus** : plus personne ne change les lignes d'une
 *     pièce envoyée à un client ;
 *   - une facture ne s'accepte pas (elle s'encaisse, état DÉRIVÉ de `schedule.ts`) — autoriser
 *     `accepted` sur `kind = invoice` serait un statut mort que la base refuse déjà.
 */
import type { DocKind } from "./numbering";

export const DOC_STATUSES = ["draft", "sent", "accepted", "refused", "cancelled"] as const;
export type DocStatus = (typeof DOC_STATUSES)[number];

export const DOC_STATUS_LABELS: Record<DocStatus, string> = {
  draft: "Brouillon",
  sent: "Envoyé",
  accepted: "Accepté",
  refused: "Refusé",
  cancelled: "Annulé",
};

/** Les statuts valides **par type** — la base répète cette matrice (`kind_status_chk`). */
export const STATUS_BY_KIND: Record<DocKind, readonly DocStatus[]> = {
  quote: ["draft", "sent", "accepted", "refused", "cancelled"],
  invoice: ["draft", "sent", "cancelled"],
};

/** Graphe des transitions autorisées, par type puis par statut de départ. */
const TRANSITIONS: Record<DocKind, Readonly<Record<DocStatus, readonly DocStatus[]>>> = {
  quote: {
    draft: ["sent", "cancelled"],
    sent: ["accepted", "refused", "cancelled"],
    accepted: [],
    refused: [],
    cancelled: [],
  },
  invoice: {
    draft: ["sent", "cancelled"],
    sent: ["cancelled"],
    accepted: [],
    refused: [],
    cancelled: [],
  },
};

export type TransitionCheck = { ok: true } | { ok: false; reason: string };

export function isDocStatus(value: unknown): value is DocStatus {
  return typeof value === "string" && (DOC_STATUSES as readonly string[]).includes(value);
}

export function docStatusLabel(status: string): string {
  return (DOC_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

/** Un statut-typé autorisé par la base ? (`quote` + `accepted` oui, `invoice` + `accepted` non) */
export function isStatusForKind(kind: string, status: string): boolean {
  const allowed = STATUS_BY_KIND[kind as DocKind];
  return allowed !== undefined && allowed.includes(status as DocStatus);
}

/** Les destinations possibles depuis un statut. Tableau vide = statut terminal. */
export function allowedTransitions(kind: DocKind, from: string): DocStatus[] {
  if (!isDocStatus(from)) return [];
  return [...(TRANSITIONS[kind]?.[from] ?? [])];
}

/**
 * La règle complète. `lineCount` est FOURNI quand la destination est `sent` : un document
 * vide ne s'envoie pas (règle d'edge case de la spec), mais ce n'est pas une règle
 * d'arithmétique — `money.ts` accepte un document sans ligne, c'est ici qu'on refuse.
 */
export function canTransition(input: {
  kind: DocKind;
  from: string;
  to: string;
  lineCount?: number;
}): TransitionCheck {
  const { kind } = input;
  if (!isDocStatus(input.from)) {
    return { ok: false, reason: `Statut actuel inconnu du système : « ${input.from} ».` };
  }
  if (!isStatusForKind(kind, input.to)) {
    return { ok: false, reason: `Un ${kindLabel(kind)} ne peut pas porter le statut « ${docStatusLabel(input.to)} ».` };
  }
  if (input.from === input.to) {
    return { ok: false, reason: `Le document est déjà « ${docStatusLabel(input.from)} ».` };
  }

  const targets = allowedTransitions(kind, input.from);
  // Un statut terminal se dit COMME tel : « Transition interdite » laisserait croire à
  // l'opérateur qu'un autre chemin existe. Il n'y en a pas, et c'est voulu.
  if (targets.length === 0) return { ok: false, reason: terminalReason(kind, input.from) };
  if (!targets.includes(input.to as DocStatus)) {
    return {
      ok: false,
      reason: `Transition interdite : « ${docStatusLabel(input.from)} » → « ${docStatusLabel(input.to)} » pour un ${kindLabel(kind)}.`,
    };
  }
  if (input.to === "sent" && input.lineCount !== undefined && input.lineCount <= 0) {
    return { ok: false, reason: "Un document sans ligne ne s'envoie pas : ajoutez au moins une ligne." };
  }
  return { ok: true };
}

/** Le motif d'un statut sans issue. `accepted` se convertit, il ne se réécrit pas. */
function terminalReason(kind: DocKind, from: DocStatus): string {
  if (kind === "quote" && from === "accepted") {
    return "Un devis accepté est terminal : la suite est sa conversion en facture.";
  }
  return `Un document « ${docStatusLabel(from)} » est dans un état terminal : plus aucune transition.`;
}

function kindLabel(kind: string): string {
  return kind === "invoice" ? "facture" : "devis";
}

/**
 * Un document modifiable ? Le brouillon, et lui seul. La distinction est comptable : les
 * lignes d'une pièce envoyée ont été vues par le client, les changer après coup serait
 * réécrire un accord.
 */
export function isDocumentEditable(status: string): boolean {
  return status === "draft";
}

/** Seul un devis `accepted` se convertit — et un devis déjà converti ne l'est pas deux fois. */
export function canConvertToInvoice(input: { kind: DocKind; status: string; alreadyConverted: boolean }): TransitionCheck {
  if (input.kind !== "quote") {
    return { ok: false, reason: "Seul un devis se convertit en facture." };
  }
  if (input.alreadyConverted) {
    return { ok: false, reason: "Ce devis a déjà été converti : une facture existe pour cette acceptation." };
  }
  if (input.status !== "accepted") {
    return {
      ok: false,
      reason: `Un devis doit être « Accepté » pour être converti (statut actuel : « ${docStatusLabel(input.status)} »).`,
    };
  }
  return { ok: true };
}

/**
 * Une facture n'accepte un règlement qu'une fois ÉMISE. Un brouillon n'est pas opposable,
 * un devis n'est pas une somme due — accepter un paiement dessus créerait une écriture
 * comptable sans titre.
 */
export function canReceivePayment(input: { kind: DocKind; status: string }): TransitionCheck {
  if (input.kind !== "invoice") {
    return { ok: false, reason: "Un règlement ne se prend que sur une facture." };
  }
  if (input.status !== "sent") {
    return {
      ok: false,
      reason: `Seule une facture « Envoyée » est encaissable (statut actuel : « ${docStatusLabel(input.status)} »).`,
    };
  }
  return { ok: true };
}
