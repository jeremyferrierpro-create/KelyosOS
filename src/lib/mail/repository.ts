/**
 * Feature 022 / P057 — dépôt de la boîte d'envoi gouvernée (SERVER-ONLY, tenant-first).
 *
 * CE QUE CE DÉPÔT FAIT, ET RIEN DE PLUS : composer une demande depuis un devis, enregistrer la
 * décision humaine, et PERSISTER le refus quand aucun fournisseur ne peut partir. Il n'envoie rien.
 * Ce n'est pas un manque, c'est la mesure : aucun transport n'existe (§11.2/§11.3 du mandat), et
 * l'écrire comme acquis serait la simulation que le mandat interdit.
 *
 * TROIS RÈGLES DE CONSTRUCTION, toutes héritées des lots précédents :
 *
 * 1. `tenant_id` EN PREMIER PARAMÈTRE de chaque requête, et l'absence de ligne est rendue comme une
 *    ABSENCE. Un identifiant d'un autre tenant ne se distingue pas d'un identifiant qui n'existe
 *    pas : la même réponse, mot pour mot (FR-012).
 *
 * 2. LE SERVEUR DÉCIDE, LE CLIENT PROPOSE. L'identifiant du devis est la seule chose lue dans la
 *    requête ; le destinataire vient du CONTACT (relu en base), l'objet et le corps viennent de
 *    `message.ts` (pur), l'horodatage vient de `now` (injecté par la route). Aucun champ client
 *    n'atteint une colonne.
 *
 * 3. LES VERDICTS SONT DES CODES, PAS DES PHRASES. Chaque refus porte un `code` stable plus un
 *    motif lisible ; la route choisit un statut HTTP à partir du code, jamais à partir de la
 *    formulation — sans quoi un changement de mot deviendrait un changement de statut.
 *
 * DEUX CONTRAINTES MESURÉES DU DÉPÔT, respectées ici :
 *   * le pilote `drizzle-orm/neon-http` n'offre aucune transaction : chaque écriture tient donc dans
 *     UNE instruction, garde comprise (`WHERE state = 'approval_required'`…), et une écriture qui
 *     ne rend aucune ligne est rendue comme telle au lieu d'être devinée ;
 *   * l'unicité de déduplication est arbitrée par la BASE (`kernel_mail_outbox_dedupe_live_unique`,
 *     index unique PARTIEL sur les états vivants), jamais par un pré-lecture. Un pré-lecture sert à
 *     distinguer « déjà présente » de « créée », pas à décréter qu'une insertion est licite.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { kernelMailOutbox, type KernelMailOutboxRow } from "@/lib/db/schema";
import { KernelError } from "@/lib/kernel/errors";
import { getDocument } from "@/lib/erp/repository";
import { getContact } from "@/lib/crm/repository";
import { parseAddress, sanitizeDisplayName } from "./recipients";
import { composeQuoteMessage } from "./message";
import {
  MAX_LIST,
  resolveDecisionWindowMs,
  type MailAction,
  type MailRefusal,
  type MailState,
  isMailState,
} from "./limits";
import { blockedAttempt, canDispatch, decide, dedupeKey, deriveState, type DerivedState } from "./outbox";
import { resolveTransportConfig } from "./transport";

// --- Rendu -------------------------------------------------------------------

/**
 * Une ligne telle que les routes la rendent. `state` est l'état RENDU (périmètre de péremption
 * compris), `storedState` la colonne telle quelle : les deux sont exposés parce que l'écran doit
 * pouvoir dire « en attente, échéance dépassée » sans qu'on lui fasse croire à une écriture.
 */
export interface MailRow {
  id: string;
  documentId: string | null;
  toEmail: string;
  toName: string | null;
  subject: string;
  body: string;
  storedState: MailState;
  state: DerivedState;
  errorCode: string | null;
  providerMessageId: string | null;
  attempts: number;
  expiresAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * L'état stocké doit appartenir à la liste fermée. Un état hors liste signifierait que la base et
 * le code se contredisent (le `CHECK` l'interdit) : c'est une panne de cohérence, et elle est dite
 * comme telle (`unavailable`) plutôt que rabattue sur un `??` qui afficherait un état inventé.
 */
function asMailState(raw: string): MailState {
  if (!isMailState(raw)) throw KernelError.unavailable("État de message hors de la liste fermée.");
  return raw;
}

function iso(d: Date | null): string | null {
  return d ? d.toISOString() : null;
}

function toRow(r: KernelMailOutboxRow, now: Date): MailRow {
  const storedState = asMailState(r.state);
  return {
    id: r.id,
    documentId: r.documentId,
    toEmail: r.toEmail,
    toName: r.toName,
    subject: r.subject,
    body: r.bodyText,
    storedState,
    state: deriveState({ state: storedState, expiresAt: r.expiresAt, now }),
    errorCode: r.errorCode,
    providerMessageId: r.providerMessageId,
    attempts: r.attempts,
    expiresAt: r.expiresAt.toISOString(),
    decidedAt: iso(r.decidedAt),
    decidedBy: r.decidedBy,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

function assertConfigured(): void {
  if (!isDatabaseConfigured()) throw KernelError.unavailable("Persistance du runtime indisponible.");
}

// --- Composition -------------------------------------------------------------

export type ComposeResult =
  | { ok: true; created: boolean; message: MailRow }
  | { ok: false; code: MailRefusal; reason: string };

/**
 * Compose une demande d'envoi DEPUIS UN DEVIS, et l'enregistre en `approval_required`.
 *
 * L'ORDRE DES LECTURES EST UN CHOIX : devis, puis contact, puis adresse, puis composition, puis
 * fenêtre — et seulement ensuite l'écriture. Une demande qui échoue à l'une de ces étapes n'a
 * laissé AUCUNE ligne : une file qui contiendrait des demandes impossibles à décider rendrait un
 * état que personne ne peut résoudre.
 *
 * `created: false` (FR-013) n'est pas une erreur : c'est le cas « une demande vivante existe déjà
 * pour ce devis et ce destinataire ». La ligne existante est rendue, et la route répond 200 avec
 * `created: false` — un client qui réessaie ne fabrique pas un doublon.
 */
export async function composeForDocument(args: {
  tenantId: string;
  principalId: string;
  documentId: string;
  windowMs?: unknown;
  now: Date;
}): Promise<ComposeResult> {
  assertConfigured();

  // La fenêtre d'abord : un corps hors bornes ne mérite pas de lire le devis.
  const window = resolveDecisionWindowMs(args.windowMs);
  if (!window.ok) {
    return { ok: false, code: window.reason, reason: "Fenêtre de décision hors bornes (5 minutes à 7 jours)." };
  }

  const document = await getDocument(args.tenantId, args.documentId);
  if (!document) return { ok: false, code: "not_found", reason: "Devis introuvable." };
  if (document.kind !== "quote") {
    return { ok: false, code: "not_a_quote", reason: "Seul un devis peut être envoyé par ce chemin." };
  }

  const contact = await getContact(args.tenantId, document.contactId);
  if (!contact) {
    return { ok: false, code: "no_recipient", reason: "Le contact du devis n'est plus lisible." };
  }
  if (contact.email === null || contact.email.trim().length === 0) {
    // FR-002 : pas d'adresse libre, pas d'à-peu-près — le refus NOMME le contact à compléter.
    return {
      ok: false,
      code: "no_recipient",
      reason: `Le contact « ${contact.name} » n'a pas d'adresse e-mail : renseigne-la dans le CRM avant de composer.`,
    };
  }

  const address = parseAddress(contact.email);
  if (!address.ok) {
    return {
      ok: false,
      code: "invalid_input",
      reason: `L'adresse du contact n'est pas exploitable (${address.reason}).`,
    };
  }

  const name = sanitizeDisplayName(contact.name);
  if (!name.ok) {
    return { ok: false, code: "invalid_input", reason: "Le nom du contact contient un caractère de contrôle." };
  }

  const composed = composeQuoteMessage({
    kind: document.kind,
    number: document.number,
    contactName: document.contactName,
    currency: document.currency,
    totalCents: document.totalCents,
    issuedOn: document.issuedOn,
    dueOn: document.dueOn,
  });
  if (!composed.ok) {
    return {
      ok: false,
      code: composed.reason === "not_a_quote" ? "not_a_quote" : "invalid_input",
      reason: `Le message n'a pas pu être composé (${composed.reason}).`,
    };
  }

  const key = dedupeKey(args.documentId, address.email);
  const inserted = await getDb()
    .insert(kernelMailOutbox)
    .values({
      tenantId: args.tenantId,
      principalId: args.principalId,
      documentId: args.documentId,
      toEmail: address.email,
      toName: name.value,
      subject: composed.message.subject,
      bodyText: composed.message.body,
      dedupeKey: key,
      // La borne de décision, pas un verdict : `expired` se calcule à la lecture.
      expiresAt: new Date(args.now.getTime() + window.ms),
      createdAt: args.now,
      updatedAt: args.now,
    })
    // `ON CONFLICT DO NOTHING` SANS CIBLE : la cible `(tenant_id, dedupe_key)` ne correspondrait
    // pas à l'index PARTIEL, et Postgres refuserait la commande (`42923`, mesuré).
    .onConflictDoNothing()
    .returning();

  if (inserted.length > 0) {
    return { ok: true, created: true, message: toRow(inserted[0], args.now) };
  }

  const existing = await readLiveByKey(args.tenantId, key, args.now);
  if (existing) return { ok: true, created: false, message: existing };
  // La clé a été libérée entre l'insertion refusée et la relecture : une décision est passée.
  // Le dire est plus honnête que d'inventer une ligne ou de boucler.
  return {
    ok: false,
    code: "already_decided",
    reason: "Une demande sur ce devis vient d'être décidée entre-temps ; recommence la demande.",
  };
}

// --- Décision ----------------------------------------------------------------

export type DecideResult =
  | { ok: true; message: MailRow }
  | { ok: false; code: MailRefusal; reason: string };

/**
 * La décision humaine : `approve` ou `reject`, UNE SEULE FOIS, horodatée, attribuée.
 *
 * La garde est dans l'INSTRUCTION (`WHERE state = 'approval_required'`), pas seulement dans le
 * module pur : deux décisions concurrentes ne peuvent pas écraser la première, et celle qui perd
 * reçoit `already_decided` plutôt qu'un succès imaginaire. `decided_by` est le principal de la
 * SESSION : un client ne peut pas décider au nom d'un autre.
 */
export async function decideMessage(args: {
  tenantId: string;
  principalId: string;
  id: string;
  action: MailAction;
  now: Date;
}): Promise<DecideResult> {
  assertConfigured();

  const current = await readMessage(args.tenantId, args.id, args.now);
  if (!current) return { ok: false, code: "not_found", reason: "Message introuvable." };

  const verdict = decide(
    { state: current.storedState, expiresAt: new Date(current.expiresAt), now: args.now },
    args.action,
  );
  if (!verdict.ok) {
    const reason =
      verdict.reason === "approval_expired"
        ? "La fenêtre de décision est dépassée : cette demande ne peut plus être décidée."
        : "Ce message a déjà reçu sa décision : une décision ne se réécrit pas.";
    return { ok: false, code: verdict.reason, reason };
  }

  const updated = await getDb()
    .update(kernelMailOutbox)
    .set({
      state: verdict.state,
      decidedAt: args.now,
      decidedBy: args.principalId,
      updatedAt: args.now,
    })
    .where(
      and(
        eq(kernelMailOutbox.tenantId, args.tenantId),
        eq(kernelMailOutbox.id, args.id),
        eq(kernelMailOutbox.state, "approval_required"),
      ),
    )
    .returning();
  if (updated.length === 0) {
    return {
      ok: false,
      code: "already_decided",
      reason: "Le message a changé d'état entre la lecture et l'écriture : aucune décision n'a été posée.",
    };
  }
  return { ok: true, message: toRow(updated[0], args.now) };
}

// --- Expédition --------------------------------------------------------------

export type DispatchResult =
  | { ok: true; outcome: "blocked"; message: MailRow; errorCode: string; missing: string[] }
  | { ok: false; code: MailRefusal | "provider_unavailable"; reason: string };

/**
 * Demande l'expédition. TROIS ISSUES, et aucune n'invente un envoi :
 *
 *  * la décision manque, est périmée, refusée ou déjà bloquée → refus typé, RIEN n'est écrit ;
 *  * la configuration SMTP est incomplète → `blocked` est PERSISTÉ (`attempts + 1`, motif écrit,
 *    aucun `provider_message_id`) : c'est un fait mesuré, relisible, et l'écran peut le montrer ;
 *  * la configuration est complète mais aucun transport n'est branché → `provider_unavailable`,
 *    et RIEN n'est écrit : la décision humaine reste valable, donc elle ne doit pas être consumée
 *    par un échec qui ne la concerne pas.
 *
 * Le dernier cas est celui qui distingue ce dépôt d'une simulation : il n'existe aujourd'hui
 * aucune implémentation de `MailTransport`, et la liste fermée des états ne porte pas `sent`.
 * Envoyer « pour de faux » puis écrire `blocked` serait un mensonge ; écrire `sent` serait pire.
 */
export async function dispatchMessage(args: {
  tenantId: string;
  id: string;
  now: Date;
  env: Record<string, string | undefined>;
}): Promise<DispatchResult> {
  assertConfigured();

  const current = await readMessage(args.tenantId, args.id, args.now);
  if (!current) return { ok: false, code: "not_found", reason: "Message introuvable." };

  const verdict = canDispatch({
    state: current.storedState,
    expiresAt: new Date(current.expiresAt),
    now: args.now,
  });
  if (!verdict.ok) {
    const reasons: Record<string, string> = {
      approval_expired: "La fenêtre de décision est dépassée : cette demande ne peut plus partir.",
      approval_required: "Aucune décision n'a encore été prise : rien ne part sans décision humaine.",
      rejected: "Cette demande a été refusée : elle ne partira pas.",
      already_blocked: "Cette demande est déjà bloquée par l'absence de fournisseur.",
    };
    return {
      ok: false,
      code: verdict.reason,
      reason: reasons[verdict.reason] ?? "Expédition refusée par la machine à états.",
    };
  }

  const transport = resolveTransportConfig(args.env);
  if (transport.status === "configured") {
    return {
      ok: false,
      code: "provider_unavailable",
      reason:
        "La configuration SMTP est complète, mais aucun transport n'est branché : la liste d'états " +
        "ne porte pas encore « sent », donc une expédition ne peut pas être enregistrée honnêtement.",
    };
  }

  const plan = blockedAttempt();
  const updated = await getDb()
    .update(kernelMailOutbox)
    .set({
      state: plan.state,
      errorCode: plan.errorCode,
      attempts: sql`${kernelMailOutbox.attempts} + ${plan.attemptsDelta}`,
      // `decided_at` / `decided_by` NE SONT PAS RÉÉCRITS : ils datent la décision humaine, pas la
      // tentative. Les toucher effacerait le moment où un humain a autorisé l'envoi.
      updatedAt: args.now,
    })
    .where(
      and(
        eq(kernelMailOutbox.tenantId, args.tenantId),
        eq(kernelMailOutbox.id, args.id),
        eq(kernelMailOutbox.state, "approved"),
      ),
    )
    .returning();
  if (updated.length === 0) {
    return {
      ok: false,
      code: "already_blocked",
      reason: "Le message a changé d'état entre la lecture et l'écriture : aucune tentative n'a été comptée.",
    };
  }
  return {
    ok: true,
    outcome: "blocked",
    message: toRow(updated[0], args.now),
    errorCode: plan.errorCode,
    missing: transport.missing,
  };
}

// --- Lecture -----------------------------------------------------------------

export interface MailListResult {
  messages: MailRow[];
  count: number;
  truncated: boolean;
  /** La config de transport résolue, dite à l'écran : `BLOCKED` n'est pas une hypothèse. */
  transport: { status: "blocked"; missing: string[] } | { status: "configured" };
}

/**
 * La file du tenant, la plus récente d'abord, BORNÉE. `truncated` est dit quand la borne est
 * atteinte : un écran qui afficherait 100 lignes sans le dire ferait croire à une file de 100.
 */
export async function listMessages(args: {
  tenantId: string;
  limit?: number;
  now: Date;
  env: Record<string, string | undefined>;
}): Promise<MailListResult> {
  assertConfigured();
  const limit = args.limit ?? MAX_LIST;
  const rows = await getDb()
    .select()
    .from(kernelMailOutbox)
    .where(eq(kernelMailOutbox.tenantId, args.tenantId))
    .orderBy(desc(kernelMailOutbox.createdAt))
    .limit(limit);
  const messages = rows.map((r) => toRow(r, args.now));
  const verdict = resolveTransportConfig(args.env);
  return {
    messages,
    count: messages.length,
    truncated: messages.length >= limit,
    // Aucun secret ne sort : le verdict `configured` est rendu sans sa configuration, parce que
    // l'écran n'a besoin que de savoir s'il peut demander un envoi.
    transport: verdict.status === "blocked" ? { status: "blocked", missing: verdict.missing } : { status: "configured" },
  };
}

/** Lecture d'UN message, `tenant_id` premier. Un message d'un autre tenant est une ABSENCE. */
export async function readMessage(tenantId: string, id: string, now: Date): Promise<MailRow | null> {
  assertConfigured();
  const [row] = await getDb()
    .select()
    .from(kernelMailOutbox)
    .where(and(eq(kernelMailOutbox.tenantId, tenantId), eq(kernelMailOutbox.id, id)))
    .limit(1);
  return row ? toRow(row, now) : null;
}

/** La demande VIVANTE portant cette clé, dans ce tenant. `null` = la clé est libre. */
async function readLiveByKey(tenantId: string, key: string, now: Date): Promise<MailRow | null> {
  const [row] = await getDb()
    .select()
    .from(kernelMailOutbox)
    .where(
      and(
        eq(kernelMailOutbox.tenantId, tenantId),
        eq(kernelMailOutbox.dedupeKey, key),
        sql`${kernelMailOutbox.state} IN ('approval_required', 'approved')`,
      ),
    )
    .limit(1);
  return row ? toRow(row, now) : null;
}

/** La borne de liste, exportée pour que la route n'en invente pas une seconde. */
export const MAIL_LIST_LIMIT = MAX_LIST;
