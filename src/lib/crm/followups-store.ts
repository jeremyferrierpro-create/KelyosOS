/**
 * Feature 044 (P068 / C-123) T026 — le **dépôt** des relances (SERVER-ONLY).
 *
 * Il vit à côté de `crm/repository.ts` et non dans `crm/followups.ts` pour une raison mesurable,
 * pas stylistique : la garde d'absence de la feature (`src/lib/absence-io-044.test.ts`, T022) scalpe
 * les modules **purs** et refuse `@/lib/db`, `drizzle`, `neondatabase`. Un module « pur » contenant du
 * SQL rendrait cette garde fausse. Ici donc : **tout** le SQL, et **aucun** jugement — chaque loi est
 * **rappelée** de `crm/followups.ts` (`assertFollowupInput`, `assertClosureInput`, `dueStateOf`) et de
 * `daysBetween` (`erp/schedule.ts`).
 *
 * Quatre lois commandent ces fonctions, toutes vérifiables dans les signatures et les `WHERE` :
 *
 *  1. **le tenant est le premier paramètre**, partout (loi mesurée de `erp/repository.ts` et
 *     `crm/repository.ts`). Une relance d'un autre tenant est **indistinguable d'une relance absente** :
 *     `null` rendu, donc `404` côté route — un tenant ne sonde pas l'existence des gestes d'un voisin ;
 *  2. **l'état ne se stocke pas.** `crm_followups` ne porte que `due_on` et le résultat
 *     (`drizzle/0032` : « CE QUE CE FICHIER NE STOCKE PAS, ET C'EST VOLONTAIRE »). `dueState` est
 *     **dérivé** par `dueStateOf` sur le `todayIso` **reçu en paramètre** — jamais lu d'une colonne,
 *     jamais calculé depuis l'horloge du module ;
 *  3. **la clôture est un CAS** : l'`UPDATE` porte `result IS NULL` dans son `WHERE`, donc deux
 *     onglets ouverts sur la même relance ne posent pas deux résultats. Le premier geste fait foi, le
 *     second reçoit `already_closed` avec ce qui est **réellement** en base ;
 *  4. **aucune écriture d'outbox implicite.** `mail_outbox_id` n'est écrit par **aucune** de ces
 *     fonctions : la voie gouvernée `kernel_mail_outbox` (features 021/022) décide d'un envoi, et
 *     « décider n'envoie rien ». Programmer une relance ne met donc rien en file — c'est l'invariant 4
 *     de la charte, et `followups-store.test.ts` le vérifie en passant le fichier au scalpel.
 *
 * ÉTAT NOMMÉ (invariant 15) : ces lectures et ces écritures supposent `crm_followups`, que l'acte
 * **D-1** (`specs/044` T010 : appliquer `drizzle/0032`) n'a pas encore créée à la base de l'atelier —
 * volumes mesurés le 03/11 : table **absente** (`log/v7-probe-pipeline.log`). Un appel live répond
 * donc `42P01` tant que l'acte n'est pas joué. Ce n'est pas masqué par un tableau vide : le dépôt
 * refuse d'inventer l'absence, et la limitation est écrite ici, dans le rapport d'unité et au registre.
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/lib/db";
import { crmFollowups } from "@/lib/db/schema";
import { pgErrorCode } from "@/lib/db/pg-error";
import { KernelError } from "@/lib/kernel/errors";
import { daysBetween, todayIsoUtc } from "@/lib/erp/schedule";
import { assertClosureInput, assertFollowupInput, dueStateOf, type FollowupDueState } from "./followups";

/** La base absente est une **indisponibilité** (503), jamais un tableau vide (précédent `services/store.ts`). */
function db() {
  if (!isDatabaseConfigured()) {
    throw KernelError.unavailable("Relances indisponibles : DATABASE_URL absent de la configuration serveur.");
  }
  return getDb();
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Un identifiant apporté par le client est d'abord jugé sur sa **forme** : sans cela, un `dealId`
 * illisible part en SQL et PostgreSQL répond `22P02` (« invalid input syntax for type uuid »), donc un
 * **500** là où le client a fait une faute de frappe. La route fait déjà ce métier pour les
 * paramètres de requête ; ici c'est l'identifiant de corps qui est en cause.
 */
function uuid(value: unknown, champ: string): string {
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw KernelError.invalidInput(`Identifiant invalide : ${champ}.`);
  }
  return value;
}

// --- Ligne --------------------------------------------------------------------

export interface FollowupRow {
  id: string;
  dealId: string;
  channel: string;
  dueOn: string;
  templateCode: string;
  title: string;
  notes: string | null;
  completedOn: string | null;
  result: string | null;
  decidedBy: string | null;
  /** Trace orientée vers la voie gouvernée ; **jamais** écrite par ce dépôt (invariant 4). */
  mailOutboxId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FollowupView extends FollowupRow {
  /** État **dérivé** à la lecture, jugé sur le `todayIso` reçu — aucune colonne ne porte ce mot. */
  dueState: FollowupDueState;
}

type FollowupRecord = typeof crmFollowups.$inferSelect;

function toRow(r: FollowupRecord): FollowupRow {
  return {
    id: r.id,
    dealId: r.dealId,
    channel: r.channel,
    dueOn: r.dueOn,
    templateCode: r.templateCode,
    title: r.title,
    notes: r.notes,
    completedOn: r.completedOn,
    result: r.result,
    decidedBy: r.decidedBy,
    mailOutboxId: r.mailOutboxId,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

// --- Lecture ------------------------------------------------------------------

/**
 * La file des relances d'un tenant — par affaire si l'appelant en nomme une, ouvertes seulement s'il
 * le demande (l'index partiel `idx_crm_followups_tenant_open_due` de `0032` est écrit pour cette
 * demande). L'ordre est celui du **jour attendu**, parce que ce qu'un écran demande est « quoi faire
 * ce matin », pas « quoi a été fait ».
 */
export async function listFollowups(
  tenantId: string,
  options: { limit: number; dealId?: string; openOnly?: boolean; todayIso?: string },
): Promise<FollowupView[]> {
  const conditions = [eq(crmFollowups.tenantId, tenantId)];
  if (options.dealId !== undefined) conditions.push(eq(crmFollowups.dealId, uuid(options.dealId, "dealId")));
  if (options.openOnly === true) conditions.push(isNull(crmFollowups.result));

  const rows = await db()
    .select()
    .from(crmFollowups)
    .where(and(...conditions))
    .orderBy(asc(crmFollowups.dueOn), asc(crmFollowups.createdAt))
    .limit(options.limit);

  const jour = options.todayIso ?? todayIsoUtc();
  return rows.map((r) => {
    const row = toRow(r);
    return { ...row, dueState: dueStateOf({ result: row.result, dueOn: row.dueOn, todayIso: jour }) };
  });
}

/** Une relance, lue dans son tenant. Absente ou voisine : `null` — la route rend `404` dans les deux cas. */
export async function getFollowup(tenantId: string, id: string): Promise<FollowupRow | null> {
  const [row] = await db()
    .select()
    .from(crmFollowups)
    .where(and(eq(crmFollowups.tenantId, tenantId), eq(crmFollowups.id, uuid(id, "id"))))
    .limit(1);
  return row ? toRow(row) : null;
}

// --- Programmer ---------------------------------------------------------------

export type ScheduleFollowupResult =
  | { ok: true; followup: FollowupRow }
  | { ok: false; reason: "not_found" };

/**
 * Programme une relance : une **ligne** `crm_followups`, rien d'autre. Pas d'outbox, pas de file
 * d'envoi, pas de réveil (invariant 4 et loi mesurée du dépôt : aucun planificateur n'existe ici).
 *
 * L'affaire visée n'est **pas** vérifiée par une lecture avant l'écriture : la FK composite
 * `crm_followups_deal_fk` (`(tenant_id, deal_id) → crm_deals (tenant_id, id)`, `0032`) refuse un
 * `deal_id` d'un autre tenant **en base**, donc deux requêtes concurrentes ne peuvent pas glisser
 * entre une vérification et l'insertion. Le `23503` rendu est classé `not_found` : l'affaire d'un
 * voisin se présente exactement comme une affaire absente.
 */
export async function scheduleFollowup(
  tenantId: string,
  raw: Record<string, unknown>,
  createdBy: string | null,
): Promise<ScheduleFollowupResult> {
  const f = assertFollowupInput(raw);
  const dealId = uuid(raw.dealId, "dealId");
  try {
    const [row] = await db()
      .insert(crmFollowups)
      .values({
        tenantId,
        dealId,
        channel: f.channel,
        dueOn: f.dueOn,
        templateCode: f.templateCode,
        title: f.title,
        notes: f.notes,
        createdBy,
      })
      .returning();
    return { ok: true, followup: toRow(row) };
  } catch (err) {
    if (pgErrorCode(err) === "23503") return { ok: false, reason: "not_found" };
    throw err;
  }
}

// --- Clore (CAS) --------------------------------------------------------------

export type CloseFollowupResult =
  | { ok: true; followup: FollowupRow }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "already_closed"; result: string; completedOn: string | null; decidedBy: string | null }
  | { ok: false; reason: "closed_before_due"; dueOn: string; completedOn: string; joursAvant: number };

/**
 * Clôt une relance par un résultat humain. **Un seul geste fait foi** : le `WHERE` porte
 * `result IS NULL`, donc la seconde tentative ne réécrit rien et reçoit `already_closed` avec les
 * faits réellement en base — pas avec ce que le client envoyait.
 *
 * Le **jour** de la clôture est celui du serveur quand l'appelant n'en donne pas (précédent mesuré
 * `addPayment` : `input.paidOn?.trim() || todayIsoUtc()`) : exiger la date du navigateur laisserait
 * un formulaire décider de quand le geste a eu lieu. La loi « on ne clôt pas avant le jour attendu »
 * vit **dans le même `WHERE`**, comparée à la colonne `due_on` réellement lue par PostgreSQL ; le
 * module ne la rejoue qu'après coup, pour **nommer** le refus, jamais pour le décider.
 *
 * `decided_by` est le **principal authentifié**, passé par l'appelant serveur ; il n'est jamais lu du
 * corps de la requête : un auteur choisi par le client serait un fait inventé (invariant 3).
 */
export async function closeFollowup(
  tenantId: string,
  id: string,
  raw: Record<string, unknown>,
  actorId: string,
): Promise<CloseFollowupResult> {
  const completedOn =
    typeof raw.completedOn === "string" && raw.completedOn.trim() !== "" ? raw.completedOn.trim() : todayIsoUtc();
  const closure = assertClosureInput({ result: raw.result, completedOn });
  const followupId = uuid(id, "id");

  const lignes = await db()
    .update(crmFollowups)
    .set({ result: closure.result, completedOn: closure.completedOn, decidedBy: actorId, updatedAt: new Date() })
    .where(
      and(
        eq(crmFollowups.tenantId, tenantId),
        eq(crmFollowups.id, followupId),
        isNull(crmFollowups.result),
        sql`(${closure.completedOn}::date) >= ${crmFollowups.dueOn}`,
      ),
    )
    .returning();

  if (lignes.length > 0) return { ok: true, followup: toRow(lignes[0]) };

  // Le CAS n'a rien écrit : relire **pour nommer** le refus (précédent `addPayment`, qui relit pour
  // rendre `allowedCents`), pas pour décider à la place de la garde.
  const actuelle = await getFollowup(tenantId, followupId);
  if (!actuelle) return { ok: false, reason: "not_found" };
  if (actuelle.result !== null) {
    return {
      ok: false,
      reason: "already_closed",
      result: actuelle.result,
      completedOn: actuelle.completedOn,
      decidedBy: actuelle.decidedBy,
    };
  }
  return {
    ok: false,
    reason: "closed_before_due",
    dueOn: actuelle.dueOn,
    completedOn: closure.completedOn,
    joursAvant: -daysBetween(actuelle.dueOn, closure.completedOn),
  };
}

// --- Retirer ------------------------------------------------------------------

export type DeleteFollowupResult =
  | { deleted: true }
  | { deleted: false; reason: "not_found" }
  | { deleted: false; reason: "closed_protected"; result: string };

/**
 * Retire une relance **jamais clôturée** : une erreur de programmation s'efface, un geste humain
 * reste. `result IS NULL` est dans le `WHERE` pour la même raison que la clôture : le statut lu avant
 * ne vaut rien au moment d'écrire, et une relance close entre-temps ne doit pas disparaître avec son
 * résultat (c'était le SC-004 : `result` posé seulement par un humain — et donc conservé).
 */
export async function deleteFollowup(tenantId: string, id: string): Promise<DeleteFollowupResult> {
  const followupId = uuid(id, "id");
  const deleted = await db()
    .delete(crmFollowups)
    .where(and(eq(crmFollowups.tenantId, tenantId), eq(crmFollowups.id, followupId), isNull(crmFollowups.result)))
    .returning({ id: crmFollowups.id });

  if (deleted.length > 0) return { deleted: true };

  const reste = await getFollowup(tenantId, followupId);
  if (!reste) return { deleted: false, reason: "not_found" };
  return { deleted: false, reason: "closed_protected", result: reste.result ?? "" };
}
