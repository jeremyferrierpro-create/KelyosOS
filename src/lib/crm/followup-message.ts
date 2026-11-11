/**
 * Feature 044 — la **matière** d'un message de relance (module PUR, sans I/O ni base).
 *
 * Un contrat, pas un envoi. Ce fichier rend `sujet`, `corps` et `dedupeKey` d'une ligne d'outbox
 * **proposée** ; la route gouvernée (`/api/crm/followups`) ira l'écrire dans `kernel_mail_outbox`, où
 * un humain décidera. `mail/transport.ts` reste seul à savoir ce qu'est un SMTP — et son verdict mesuré
 * est `blocked` : rien, dans ce dépôt, n'envoie.
 *
 * Trois règles, chacune testée :
 *   1. **déterminisme** — deux appels sur les mêmes faits rendent le même texte (acquis de la feature
 *      022, `mail/message.ts`) ; un message relu dans six mois doit dire ce qu'il disait à l'écriture ;
 *   2. **aucun montant** — le message **pointe** le document, il ne le **redit** pas. Recopier un total
 *      dans un corps, c'est créer une seconde copie d'un argent déjà gelé sur la ligne émise (invariant 6).
 *      Le module **refuse** la champ plutôt que de l'ignorer : ignorer laisserait l'appelant croire
 *      qu'il est passé ;
 *   3. **bornes reprises, pas réinventées** — `MAX_SUBJECT_LEN` / `MAX_BODY_LEN` viennent de
 *      `mail/limits.ts`, la sanitation du nom d'appel de `mail/recipients.ts`.
 */

import { MAX_BODY_LEN, MAX_SUBJECT_LEN } from "@/lib/mail/limits";
import { sanitizeDisplayName } from "@/lib/mail/recipients";
import { FOLLOWUP_TITLE_MAX, isRelanceTemplate, relanceTemplateLabel, type RelanceTemplate } from "./followups";
import { isDealStage, isIsoDate } from "./pipeline";

export interface RelanceFacts {
  dealId: string;
  dealTitle: string;
  stage: string;
  templateCode: string;
  dueOn: string;
  contactName: string;
  documentNumber?: string | null;
}

export type RelanceComposeRefusal =
  | "template_unknown"
  | "invalid_facts"
  | "control_chars"
  | "too_long"
  | "amount_not_carried";

export type RelanceMessageVerdict =
  | { ok: true; message: { subject: string; body: string }; dedupeKey: string }
  | { ok: false; reason: RelanceComposeRefusal; motif: string };

const CLEFS_CONNNUES = new Set([
  "dealId",
  "dealTitle",
  "stage",
  "templateCode",
  "dueOn",
  "contactName",
  "documentNumber",
]);

/** Les clefs qui **ressemblent** à de l'argent — refusées par leur nom, pas par un filtre muet. */
const CLEFS_D_ARGENT = new Set(["amountCents", "amount_cents", "totalCents", "total_cents", "amountLabel", "priceCents"]);

const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const MAX_DEAL_ID_LEN = 64;
const MAX_DOCUMENT_NUMBER_LEN = 40;

/**
 * `relance:{affaire}:{modèle}:{jour}`.
 *
 * Différence assumée avec `mail/outbox.dedupeKey` (qui **exclut** le jour) : un devis reréclamé le même
 * jour est le même envoi, alors qu'une relance est **datée par nature** — deux relances à deux jours
 * distincts sont deux actes distincts, et les confondre en ratatinerait un.
 */
export function relanceDedupeKey(o: {
  dealId: string;
  templateCode: RelanceTemplate;
  dueOn: string;
}): string {
  return `relance:${o.dealId}:${o.templateCode}:${o.dueOn}`;
}

function refus(reason: RelanceComposeRefusal, motif: string): RelanceMessageVerdict {
  return { ok: false, reason, motif };
}

export function buildRelanceMessage(facts: RelanceFacts): RelanceMessageVerdict {
  if (!facts || typeof facts !== "object") return refus("invalid_facts", "aucun fait de relance reçu");

  const recus = Object.keys(facts);
  const inattendues = recus.filter((k) => !CLEFS_CONNNUES.has(k));
  const deLArgent = inattendues.filter((k) => CLEFS_D_ARGENT.has(k));
  if (deLArgent.length > 0) {
    return refus(
      "amount_not_carried",
      `un message de relance ne charrie pas de montant (${deLArgent.join(", ")}) : le total se relit sur le document`,
    );
  }
  if (inattendues.length > 0) {
    return refus("invalid_facts", `champs de relance non reconnus : ${inattendues.join(", ")}`);
  }

  if (!isRelanceTemplate(facts.templateCode)) {
    return refus("template_unknown", "le modèle de relance est hors liste fermée");
  }

  const dealId = typeof facts.dealId === "string" ? facts.dealId.trim() : "";
  if (dealId.length === 0 || dealId.length > MAX_DEAL_ID_LEN || CONTROL_RE.test(dealId)) {
    return refus("invalid_facts", `l'identifiant d'affaire est une chaîne de 1 à ${MAX_DEAL_ID_LEN} caractères`);
  }
  const dealTitle = typeof facts.dealTitle === "string" ? facts.dealTitle.replace(/\s+/g, " ").trim() : "";
  if (dealTitle.length === 0) return refus("invalid_facts", "l'intitulé de l'affaire est requis");
  if (dealTitle.length > FOLLOWUP_TITLE_MAX) {
    return refus("too_long", `l'intitulé de l'affaire dépasse ${FOLLOWUP_TITLE_MAX} caractères`);
  }
  if (!isIsoDate(facts.dueOn ?? "")) return refus("invalid_facts", "le jour attendu de la relance n'est pas un `AAAA-MM-JJ` réel");
  if (facts.stage && !isDealStage(facts.stage)) return refus("invalid_facts", "l'étape d'affaire est inconnue");

  const numero = typeof facts.documentNumber === "string" ? facts.documentNumber.trim() : "";
  if (numero.length > MAX_DOCUMENT_NUMBER_LEN || CONTROL_RE.test(numero)) {
    return refus("invalid_facts", `un numéro de document fait au plus ${MAX_DOCUMENT_NUMBER_LEN} caractères`);
  }

  const nom = sanitizeDisplayName(facts.contactName ?? "");
  if (!nom.ok) return refus("control_chars", "le nom du contact porte un caractère de contrôle");

  const modele = relanceTemplateLabel(facts.templateCode);
  const sujet = numero.length > 0 ? `${modele} — ${nom.value ?? "client"} · ${numero}` : `${modele} — ${nom.value ?? "client"}`;
  if (sujet.length > MAX_SUBJECT_LEN) return refus("too_long", "l'objet dépasse la borne de l'outbox");

  const corps = [
    `${nom.value ? `Bonjour ${nom.value},` : "Bonjour,"}`,
    "",
    numero.length > 0
      ? `Je reviens vers vous au sujet du document ${numero}, relatif à « ${dealTitle} ».`
      : `Je reviens vers vous au sujet de « ${dealTitle} ».`,
    "",
    "Le document que vous avez reçu reste la référence ; son détail et son total ne sont pas recopiés ici.",
    `Cette relance est notée au jour du ${facts.dueOn}.`,
    "",
    "Si le projet a changé de date ou n'est plus d'actualité, un mot suffit : je le note dans mon suivi.",
    "",
    "Bien cordialement,",
    "Kelyos",
  ].join("\n");

  if (corps.length > MAX_BODY_LEN) return refus("too_long", "le corps dépasse la borne de l'outbox");

  return {
    ok: true,
    message: { subject: sujet, body: corps },
    dedupeKey: relanceDedupeKey({ dealId, templateCode: facts.templateCode, dueOn: facts.dueOn }),
  };
}
