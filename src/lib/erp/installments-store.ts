/**
 * Feature 044 (P068 / C-123) T026 — le **dépôt** de l'échéancier d'un document (SERVER-ONLY).
 *
 * Même séparation que `crm/followups-store.ts` : la garde d'absence (`src/lib/absence-io-044.test.ts`)
 * rend impossible un module « pur » contenant du SQL. Tout le SQL est ici, **aucun** calcul : la somme
 * des parts, le solde forcé sur la dernière ligne et l'égalité « la somme des échéances **est** le
 * total » sont **rappelés** de `erp/installments.ts`, lui-même rappel de `pricing/schedule.ts`
 * (feature 043). Écrire une seconde addition ici produirait un second moteur, invisible, qui aurait
 * tort pendant que l'autre a raison.
 *
 * Trois lois commandent ces fonctions :
 *
 *  1. **le tenant est le premier paramètre**, et une échéance d'un voisin se rend comme si elle
 *     n'existait pas (`null`) — la FK composite `erp_document_installments_document_fk` de `0032` fait
 *     la même chose en base, donc le code n'a pas à s'y fier **et** y croire à la fois ;
 *  2. **la pose est UNE SEULE INSTRUCTION.** Le pilote est HTTP : mesuré, **0** `db.transaction(` dans
 *     `src` (`services/store.ts:439` est le précédent). Deux appels laisseraient en base un document
 *     **sans** échéances ou avec un plan à moitié réécrit — un engagement comptable inexistant ou
 *     double. Le verrou et les deux gardes (total inchangé, aucune ligne rapprochée) vivent donc dans
 *     le `WHERE` de l'`UPDATE` qui pose le verrou de ligne, comme `addPayment` ;
 *  3. **l'état d'une échéance ne se stocke pas.** Ni réglée ni en retard : ces deux mots se **dérivent**
 *     à la lecture par `erp/reconcile.ts` à partir des `erp_payments` rattachés et du `todayIso` reçu.
 *     C'est ce qui rend la suppression d'un écriture de règlement **réparatrice** sans écriture de
 *     correction (loi déjà écrite dans `erp/schedule.ts`, feature 018).
 *
 * ÉTAT NOMMÉ (invariant 15) : `erp_document_installments` et `erp_payments.installment_id` viennent de
 * `drizzle/0032`, acte **D-1** non joué à ce jour (mesure du 03/11 : table **absente**,
 * `log/v7-probe-pipeline.log`). Un appel live répond `42P01` tant que l'acte n'est pas accordé ; le
 * dépôt ne rend pas un plan vide pour faire croire que la table existe.
 */
import { and, asc, eq, sql } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/lib/db";
import { erpDocumentInstallments, erpPayments } from "@/lib/db/schema";
import { executeRows } from "@/lib/db/execute-rows";
import { pgErrorCode } from "@/lib/db/pg-error";
import { KernelError } from "@/lib/kernel/errors";
import { getDocument } from "@/lib/erp/repository";
import { buildInstallments, type InstallmentLineInput } from "./installments";
import { reconcileDocument, type ReconciledDocument } from "./reconcile";

function db() {
  if (!isDatabaseConfigured()) {
    throw KernelError.unavailable("Échéancier indisponible : DATABASE_URL absent de la configuration serveur.");
  }
  return getDb();
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuid(value: unknown, champ: string): string {
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw KernelError.invalidInput(`Identifiant invalide : ${champ}.`);
  }
  return value;
}

// --- Ligne --------------------------------------------------------------------

export interface InstallmentRow {
  id: string;
  documentId: string;
  label: string;
  position: number;
  /** La **promesse** telle qu'écrite en base : une part **ou** un montant, l'autre à `null`. */
  shareBps: number | null;
  amountCents: number | null;
  triggerCode: string;
  dueAfterDays: number | null;
  dueOn: string | null;
  sourceTermsCode: string | null;
}

type InstallmentRecord = typeof erpDocumentInstallments.$inferSelect;

function toRow(r: InstallmentRecord): InstallmentRow {
  return {
    id: r.id,
    documentId: r.documentId,
    label: r.label,
    position: r.position,
    shareBps: r.shareBps,
    amountCents: r.amountCents,
    triggerCode: r.triggerCode,
    dueAfterDays: r.dueAfterDays,
    dueOn: r.dueOn,
    sourceTermsCode: r.sourceTermsCode,
  };
}

/** Lignes du plan d'un document, dans l'**ordre** du rang : le rang dit quel encaissement est l'acompte. */
export async function listInstallments(tenantId: string, documentId: string): Promise<InstallmentRow[]> {
  const doc = uuid(documentId, "documentId");
  const rows = await db()
    .select()
    .from(erpDocumentInstallments)
    .where(and(eq(erpDocumentInstallments.tenantId, tenantId), eq(erpDocumentInstallments.documentId, doc)))
    .orderBy(asc(erpDocumentInstallments.position));
  return rows.map(toRow);
}

// --- Lecture rapprochée -------------------------------------------------------

export interface InstallmentStateView {
  id: string;
  label: string;
  position: number;
  triggerCode: string;
  dueAfterDays: number | null;
  /** Le jour **saisi** en base ; `null` pour une échéance conditionnelle — voir `anchorNote`. */
  dueOn: string | null;
  /** Part ou montant **tels qu'écrits** : c'est la promesse, pas un résultat d'arrondi. */
  shareBps: number | null;
  promisedAmountCents: number | null;
  /** Le montant **résolu** par `pricing/schedule.ts` sur le total lu du document. */
  amountCents: number;
  paidCents: number;
  state: string;
  capacityCents: number;
  daysLate: number;
}

export interface DocumentSchedule {
  document: {
    id: string;
    number: string;
    kind: string;
    status: string;
    currency: string;
    totalCents: number;
    paidCents: number;
  };
  lines: InstallmentStateView[];
  /** `null` quand **aucun** plan n'est posé : il n'y a rien à rapprocher ligne à ligne. La loi de
   *  `reconcileDocument` (« la somme des échéances **est** le total ») refuserait un plan vide sur un
   *  total non nul — et un refus pour une absence de geste serait un mensonge sur l'état du document. */
  schedule: ReconciledDocument | null;
  /** Jour sur lequel tout l'état a été dérivé — un chiffre dérivé se date, sinon il est relu faux. */
  asOf: string;
  /**
   * Ce que la lecture **ne peut pas** dire : une échéance conditionnelle (`on_acceptance`,
   * `on_delivery`) porte un décalage, pas un jour, tant que l'ancre n'est pas constatée. Le dire est
   * une limitation mesurée, pas un silence (invariant 14).
   */
  anchorNote: string;
}

/**
 * Le plan **et** son état dérivé, en une lecture. Aucun montant n'est inventé au passage : les
 * échéances en part sont résolues par `buildInstallments` (rappel de `pricing/schedule.ts`) sur le
 * `total_cents` **relu du document**, et le rapprochement est jugé par `reconcileDocument`, qui appelle
 * `settlementOf` et `outstandingCents` de la feature 018.
 */
export async function readSchedule(
  tenantId: string,
  documentId: string,
  todayIso: string,
): Promise<DocumentSchedule | null> {
  const id = uuid(documentId, "documentId");
  const doc = await getDocument(tenantId, id);
  if (!doc) return null;

  const documentView = {
    id: doc.id,
    number: doc.number,
    kind: doc.kind,
    status: doc.status,
    currency: doc.currency,
    totalCents: doc.totalCents,
    paidCents: doc.paidCents,
  };

  const rows = await listInstallments(tenantId, doc.id);
  if (rows.length === 0) {
    return {
      document: documentView,
      lines: [],
      schedule: null,
      asOf: todayIso,
      anchorNote: "Aucun échéancier posé sur ce document : l'état de règlement se lit sur le document lui-même.",
    };
  }

  // La résolution des parts en centimes **est** le moteur de 043, appelée avec les lignes dans
  // l'ordre du rang ; elle échoue si la somme des échéances n'est plus le total (document modifié
  // après la pose) — un refus nommé, pas un plan approximatif.
  const montants = buildInstallments({
    totalCents: doc.totalCents,
    lines: rows.map((r) => ({
      position: r.position,
      label: r.label,
      shareBps: r.shareBps,
      amountCents: r.amountCents,
      triggerCode: r.triggerCode,
      dueAfterDays: r.dueAfterDays,
      dueOn: r.dueOn,
      sourceTermsCode: r.sourceTermsCode,
    })),
  }).map((l) => l.amountCents);

  const reconcile = reconcileDocument({
    kind: doc.kind,
    status: doc.status,
    totalCents: doc.totalCents,
    lines: rows.map((r, i) => ({ id: r.id, amountCents: montants[i], dueOn: r.dueOn })),
    payments: await paymentsForDocument(tenantId, doc.id),
    todayIso,
  });

  const parId = new Map(reconcile.perInstallment.map((l) => [l.id, l]));
  const lines: InstallmentStateView[] = rows.map((r) => {
    const etat = parId.get(r.id)!;
    return {
      id: r.id,
      label: r.label,
      position: r.position,
      triggerCode: r.triggerCode,
      dueAfterDays: r.dueAfterDays,
      dueOn: r.dueOn,
      shareBps: r.shareBps,
      promisedAmountCents: r.amountCents,
      amountCents: etat.amountCents,
      paidCents: etat.paidCents,
      state: etat.state,
      capacityCents: etat.capacityCents,
      daysLate: etat.daysLate,
    };
  });

  const conditionnelles = rows.filter((r) => r.triggerCode !== "date").length;
  return {
    document: documentView,
    lines,
    schedule: reconcile,
    asOf: todayIso,
    anchorNote:
      conditionnelles === 0
        ? "Toutes les échéances portent un jour saisi."
        : `${conditionnelles} échéance(s) conditionnelle(s) : leur jour se dérive quand l'acceptation ou la livraison est **constatée** — sans ancre, aucun jour n'est calculé depuis l'horloge.`,
  };
}

/** Règlements rattachés au document, **avec** leur échéance : c'est la matière du rapprochement. */
async function paymentsForDocument(tenantId: string, documentId: string) {
  const rows = await db()
    .select({ installmentId: erpPayments.installmentId, amountCents: erpPayments.amountCents })
    .from(erpPayments)
    .where(and(eq(erpPayments.tenantId, tenantId), eq(erpPayments.documentId, documentId)));
  return rows.map((r) => ({ installmentId: r.installmentId, amountCents: r.amountCents }));
}

// --- Pose et régénération -----------------------------------------------------

export type PoseInstallmentsResult =
  | { ok: true; documentId: string; totalCents: number; lines: InstallmentRow[] }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "reconciled"; count: number; message: string }
  | { ok: false; reason: "total_changed"; totalCents: number; message: string }
  | { ok: false; reason: "position_conflict"; message: string };

/** Les clés portent le **nom de colonne** : le JSON traverse la SQL nue, pas un mapping implicite. */
type LigneErite = {
  label: string;
  position: number;
  shareBps: number | null;
  amountCents: number | null;
  triggerCode: string;
  dueAfterDays: number | null;
  dueOn: string | null;
  sourceTermsCode: string | null;
};

function lignesJson(lines: ReadonlyArray<LigneErite>): string {
  return JSON.stringify(
    lines.map((l) => ({
      la: l.label,
      p: l.position,
      sb: l.shareBps,
      ac: l.amountCents,
      tr: l.triggerCode,
      da: l.dueAfterDays,
      do: l.dueOn,
      st: l.sourceTermsCode,
    })),
  );
}

/**
 * Pose (ou **régénère**) l'échéancier d'un document, dans **une seule instruction**.
 *
 * `buildInstallments` a résolu les montants sur le total **lu juste avant** ; ce total n'est pas cru
 * sur parole : le `UPDATE` qui sert de verrou porte `total_cents = ${total}` dans son `WHERE`. Un
 * document réémis entre-temps ne rend donc aucune ligne, et le plan stale n'est pas écrit. Le même
 * `WHERE` porte la garde « **aucune** ligne déjà rapprochée » : régénérer un plan dont une échéance a
 * reçu un règlement effacerait la cible d'un encaissement constaté, et `erp_payments_installment_fk`
 * est `RESTRICT` (`0032`) pour la même raison — le code refuse avant, la base refuse quand même après.
 *
 * La purge (`DELETE`) et la repose (`INSERT`) sont **subordonnées** au verrou par
 * `EXISTS (SELECT 1 FROM verrou)` : aucun des deux ne s'exécute si la garde a manqué, donc il
 * n'existe aucun chemin, y compris concurrent, qui laisse un document sans plan.
 *
 * La repose est un **`ON CONFLICT … DO UPDATE`** sur l'index unique
 * `erp_document_installments_document_position_unique`, et non un `DELETE` puis `INSERT` des mêmes
 * rangs : dans une même instruction PostgreSQL, les CTE modifiantes partagent le même instantané, et
 * réinsérer une clé que le `DELETE` du même statement est en train de retirer peut rendre un `23505`
 * sur sa propre écriture. L'upsert évite le problème, et les rangs **en trop** par rapport au nouveau
 * plan sont retirés par une branche séparée, gardée elle aussi contre toute ligne rapprochée.
 */
export async function poseInstallments(
  tenantId: string,
  input: { documentId: string; totalCents: number; lines: ReadonlyArray<InstallmentLineInput> },
): Promise<PoseInstallmentsResult> {
  const documentId = uuid(input.documentId, "documentId");
  // Toute la loi de forme et de somme est ici, avant l'appel réseau : une ligne mal formée ne doit pas
  // ouvrir une écriture pour rien (`InstallmentError` / `PricingError` portent le code nommé).
  buildInstallments({ totalCents: input.totalCents, lines: input.lines });

  // La base porte la **promesse** (part XOR montant, `erp_document_installments_kind_chk`) : le montant
  // résolu par le moteur ne se fige pas en colonne quand la ligne est exprimée en part — il se relit,
  // toujours sur le total du document (`readSchedule`). Ce qui se gèle, c'est la part et le rang.
  const ecrites: LigneErite[] = input.lines.map((l) => ({
    label: l.label,
    position: l.position,
    shareBps: l.shareBps ?? null,
    amountCents: l.amountCents ?? null,
    triggerCode: l.triggerCode,
    dueAfterDays: l.dueAfterDays ?? null,
    dueOn: l.dueOn ?? null,
    sourceTermsCode: l.sourceTermsCode ?? null,
  }));

  type PoseRow = {
    id: string;
    document_id: string;
    label: string;
    position: number;
    share_bps: number | null;
    amount_cents: number | null;
    trigger_code: string;
    due_after_days: number | null;
    due_on: string | null;
    source_terms_code: string | null;
  };

  let posee: PoseRow[];
  try {
    posee = await executeRows<PoseRow>(sql`
      WITH verrou AS (
        UPDATE "erp_documents" d
           SET "updated_at" = now()
         WHERE d."tenant_id" = ${tenantId}::uuid
           AND d."id" = ${documentId}::uuid
           AND d."total_cents" = ${input.totalCents}
           AND NOT EXISTS (
             SELECT 1
               FROM "erp_document_installments" i
               JOIN "erp_payments" p
                 ON p."tenant_id" = i."tenant_id" AND p."installment_id" = i."id"
              WHERE i."tenant_id" = d."tenant_id" AND i."document_id" = d."id"
           )
         RETURNING d."id"
      ), depose AS (
        INSERT INTO "erp_document_installments" (
          "tenant_id", "document_id", "label", "position", "share_bps", "amount_cents",
          "trigger_code", "due_after_days", "due_on", "source_terms_code"
        )
        SELECT ${tenantId}::uuid, ${documentId}::uuid, (l->>'la'), (l->>'p')::int, (l->>'sb')::int,
               (l->>'ac')::int, (l->>'tr'), (l->>'da')::int, (l->>'do')::date, (l->>'st')
          FROM verrou, jsonb_array_elements(${lignesJson(ecrites)}::jsonb) AS l
        ON CONFLICT ("tenant_id", "document_id", "position") DO UPDATE
           SET "label" = EXCLUDED."label",
               "share_bps" = EXCLUDED."share_bps",
               "amount_cents" = EXCLUDED."amount_cents",
               "trigger_code" = EXCLUDED."trigger_code",
               "due_after_days" = EXCLUDED."due_after_days",
               "due_on" = EXCLUDED."due_on",
               "source_terms_code" = EXCLUDED."source_terms_code",
               "updated_at" = now()
        RETURNING "id", "document_id", "label", "position", "share_bps", "amount_cents",
                  "trigger_code", "due_after_days", "due_on", "source_terms_code"
      ), surplus AS (
        DELETE FROM "erp_document_installments" i
         WHERE i."tenant_id" = ${tenantId}::uuid
           AND i."document_id" = ${documentId}::uuid
           AND EXISTS (SELECT 1 FROM depose)
           AND NOT EXISTS (
             SELECT 1 FROM "erp_payments" p
              WHERE p."tenant_id" = i."tenant_id" AND p."installment_id" = i."id"
           )
           AND i."position" NOT IN (SELECT "position" FROM depose)
         RETURNING i."id"
      )
      SELECT "id", "document_id", "label", "position", "share_bps", "amount_cents",
             "trigger_code", "due_after_days", "due_on", "source_terms_code"
        FROM depose ORDER BY "position"
    `);
  } catch (err) {
    if (pgErrorCode(err) === "23503") return { ok: false, reason: "not_found" };
    // `erp_document_installments_document_position_unique` : deux lignes au même rang, ou un rang pris
    // par une pose concurrente sur le même document. Le `23505` vient du **WHERE** de 044.
    if (pgErrorCode(err) === "23505") {
      return {
        ok: false,
        reason: "position_conflict",
        message: "Deux échéances au même rang dans ce document : l'ordre d'un plan n'est pas décoratif.",
      };
    }
    throw err;
  }

  if (posee.length > 0) {
    return {
      ok: true,
      documentId,
      totalCents: input.totalCents,
      lines: posee.map((r) => ({
        id: r.id,
        documentId: r.document_id,
        label: r.label,
        position: r.position,
        shareBps: r.share_bps,
        amountCents: r.amount_cents,
        triggerCode: r.trigger_code,
        dueAfterDays: r.due_after_days,
        dueOn: r.due_on,
        sourceTermsCode: r.source_terms_code,
      })),
    };
  }

  // Rien n'a été écrit : relire **pour nommer** le refus (précédent `addPayment`), pas pour décider.
  const fresh = await getDocument(tenantId, documentId);
  if (!fresh) return { ok: false, reason: "not_found" };

  const [rapprochees] = await executeRows<{ n: number }>(sql`
    SELECT count(*)::int AS "n"
      FROM "erp_document_installments" i
      JOIN "erp_payments" p ON p."tenant_id" = i."tenant_id" AND p."installment_id" = i."id"
     WHERE i."tenant_id" = ${tenantId}::uuid AND i."document_id" = ${documentId}::uuid
  `);
  const compte = rapprochees?.n ?? 0;
  if (compte > 0) {
    return {
      ok: false,
      reason: "reconciled",
      count: compte,
      message: `${compte} échéance(s) de ce document portent déjà un règlement : un plan rapproché ne se réécrit pas.`,
    };
  }
  if (fresh.totalCents !== input.totalCents) {
    return {
      ok: false,
      reason: "total_changed",
      totalCents: fresh.totalCents,
      message: `Le total du document a changé depuis le calcul de l'échéancier (relu : ${fresh.totalCents} centimes). Reposer le plan sur ce total.`,
    };
  }
  // Garde non comprise : on n'invente aucun motif de refus (invariant 3).
  throw KernelError.unavailable("L'écriture de l'échéancier n'a rendu aucune ligne sans motif lisible.");
}

// --- Retirer ------------------------------------------------------------------

export type DeleteScheduleResult =
  | { deleted: true; count: number }
  | { deleted: false; reason: "not_found" }
  | { deleted: false; reason: "reconciled"; count: number };

/**
 * Retire l'échéancier d'un document. **Une seule instruction**, pour la même raison que la pose :
 * un retrait partiel laisserait un plan à moitié effacé, donc une somme fausse.
 *
 * La garde est la **même** que celle de la régénération — « aucune ligne rapprochée » — et elle vit
 * dans le `WHERE` du verrou : une échéance qui a reçu un règlement est la cible d'un encaissement
 * **constaté par un humain**, et l'effacer rendrait cet écriture orpheline. `erp_payments_installment_fk`
 * est `RESTRICT` en base (`0032`) : le code refuse avant, la base refuse quand même après.
 *
 * Le refus n'est pas décidé par une lecture : la ligne est relue **après coup**, seulement pour
 * **nommer** ce qui a bloqué (`not_found` si le document n'est pas de ce tenant, `reconciled` avec
 * le compte réellement rapproché).
 */
export async function deleteSchedule(tenantId: string, documentId: string): Promise<DeleteScheduleResult> {
  const id = uuid(documentId, "documentId");

  type Retire = { n: number };
  let retirees: Retire[];
  try {
    retirees = await executeRows<Retire>(sql`
      WITH verrou AS (
        UPDATE "erp_documents" d
           SET "updated_at" = now()
         WHERE d."tenant_id" = ${tenantId}::uuid
           AND d."id" = ${id}::uuid
           AND NOT EXISTS (
             SELECT 1
               FROM "erp_document_installments" i
               JOIN "erp_payments" p
                 ON p."tenant_id" = i."tenant_id" AND p."installment_id" = i."id"
              WHERE i."tenant_id" = d."tenant_id" AND i."document_id" = d."id"
           )
         RETURNING d."id"
      ), retirees AS (
        DELETE FROM "erp_document_installments" i
         WHERE i."tenant_id" = ${tenantId}::uuid
           AND i."document_id" = ${id}::uuid
           AND EXISTS (SELECT 1 FROM verrou)
         RETURNING i."id"
      )
      SELECT count(*)::int AS "n" FROM retirees
    `);
  } catch (err) {
    if (pgErrorCode(err) === "23503") return { deleted: false, reason: "not_found" };
    throw err;
  }

  const compte = retirees[0]?.n ?? 0;
  if (compte > 0) return { deleted: true, count: compte };

  const fresh = await getDocument(tenantId, id);
  if (!fresh) return { deleted: false, reason: "not_found" };

  const [reste] = await executeRows<{ n: number }>(sql`
    SELECT count(*)::int AS "n"
      FROM "erp_document_installments" i
     WHERE i."tenant_id" = ${tenantId}::uuid AND i."document_id" = ${id}::uuid
  `);
  const lignes = reste?.n ?? 0;
  if (lignes > 0) {
    // Le verrou n'a pas rendu de ligne alors que le document existe : ce qui reste est rapproché.
    return {
      deleted: false,
      reason: "reconciled",
      count: lignes,
    };
  }
  // Rien à retirer, et le document est là : le retrait est vrai, le compte est zéro.
  return { deleted: true, count: 0 };
}
