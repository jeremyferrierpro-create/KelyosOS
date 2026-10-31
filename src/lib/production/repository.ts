/**
 * Feature 019 — dépôt de production (SERVER-ONLY, tenant-first).
 *
 * **Le tenant est le premier paramètre de chaque fonction** : aucune requête ne peut
 * s'écrire sans lui, et une requête « oubliée » ne compile pas. Les clés étrangères
 * composites posées par la migration 0019 — `(tenant_id, kernel_project_id)` sur les
 * livrables et le TRIO `(tenant_id, kernel_project_id, deliverable_id)` sur le temps —
 * rendent de plus un rattachement inter-projet ou inter-tenant **inreprésentable en base** :
 * le code n'est pas la seule digue (FR-009).
 *
 * CE DÉPÔT NE CALCULE PAS L'AVANCEMENT : il ÉNUMÈRE. Une `GROUP BY state` rend le compte de
 * chaque état sur la POPULATION ENTIÈRE du projet, et `progress.ts` en tire le pourcentage.
 * La séparation est volontaire : l'arithmétique doit rester dans la fonction pure, sinon
 * serveur et écran calculeraient chacun de leur côté (FR-007). L'équivalence SQL↔fonction
 * pure est mesurée en preuve live, pas affirmée ici.
 *
 * CONTRAINTE TECHNIQUE RÉELLEMENT MESURÉE : le pilote `drizzle-orm/neon-http` est un pilote
 * HTTP — il n'existe aucun `db.transaction(` dans `src` (0 occurrence, mesuré le 29/10).
 * Règle : **toute écriture qui doit être atomique tient dans UNE SEULE instruction SQL.**
 *   - la création d'un livrable et l'événement d'état initial passent dans la même instruction
 *     (CTE `ins` → `ev`) : il ne peut pas exister de livrable sans historique ;
 *   - un changement d'état porte son `WHERE` de garde sur l'état LU : si l'état a bougé entre
 *     la lecture et l'écriture, l'instruction n'écrit rien et le dépôt le dit (409) au lieu
 *     d'écraser un état qu'il n'a pas vu — et l'événement n'est pas inventé non plus.
 *
 * LE TEMPS PASSÉ NE SE SOMME PAS DANS UNE COLONNE : `prd_time_entries` ne porte que des
 * écritures, et le cumul se relit (`sumMinutesInDb`, `breakDownTime`). Un cumul écrit serait un
 * cumul qu'il faudrait réparer à chaque suppression d'entrée.
 */
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { executeRows } from "@/lib/db/execute-rows";
import { pgErrorCode } from "@/lib/db/pg-error";
import { artifacts, prdDeliverableEvents, prdDeliverables, prdTimeEntries } from "@/lib/db/schema";
import { KernelError } from "@/lib/kernel/errors";
import { projectInTenant } from "@/lib/projects/repository";
import { artifactInTenant } from "@/lib/persistence/artifact-repository";
import { todayIsoUtc } from "@/lib/erp/schedule";
import { isIsoDate } from "@/lib/crm/pipeline";
import { isMinutesInteger, breakDownTime } from "./time";
import { isDeliverableOverdue, progressFromCounts, type ProductionProgress, type StateCounts } from "./progress";
import { canTransitionDeliverable, deliverableStateLabel, isDeliverableState } from "./states";
import type { DeliverableDraft, DeliverableUpdateInput, TimeEntryCreateInput } from "./production-input";

// --- Projections -------------------------------------------------------------

/**
 * Minutes cumulées d'un livrable, relues depuis ses écritures. Jamais de colonne : une durée
 * stockée sur le livrable serait une durée à réparer.
 */
const minutesSumSql = sql<number>`COALESCE((SELECT SUM(t.minutes_int)::int FROM "prd_time_entries" t
  WHERE t.tenant_id = ${prdDeliverables.tenantId} AND t.deliverable_id = ${prdDeliverables.id}), 0)`;

export interface DeliverableRow {
  id: string;
  /** Le projet gouverné (`kernel_projects`), porté par la clé composite. */
  projectId: string;
  title: string;
  state: string;
  dueOn: string | null;
  artifactId: string | null;
  /** Preuve de livraison, jointe en LEFT : un livrable sans artefact reste lisible. */
  artifactTitle: string | null;
  artifactType: string | null;
  note: string | null;
  /** Somme relue depuis les entrées de temps du livrable (entières, jamais flottantes). */
  minutesTotal: number;
  createdAt: string;
  updatedAt: string;
}

export interface TimeEntryRow {
  id: string;
  projectId: string;
  deliverableId: string | null;
  minutesInt: number;
  loggedOn: string;
  note: string | null;
  createdAt: string;
}

export interface DeliverableEventRow {
  id: string;
  deliverableId: string;
  fromState: string | null;
  toState: string;
  at: string;
}

const deliverableColumns = {
  id: prdDeliverables.id,
  projectId: prdDeliverables.kernelProjectId,
  title: prdDeliverables.title,
  state: prdDeliverables.state,
  dueOn: prdDeliverables.dueOn,
  artifactId: prdDeliverables.artifactId,
  artifactTitle: artifacts.title,
  artifactType: artifacts.type,
  note: prdDeliverables.note,
  minutesTotal: minutesSumSql,
  createdAt: prdDeliverables.createdAt,
  updatedAt: prdDeliverables.updatedAt,
} as const;

type DeliverableRecord = {
  id: string;
  projectId: string;
  title: string;
  state: string;
  dueOn: string | null;
  artifactId: string | null;
  artifactTitle: string | null;
  artifactType: string | null;
  note: string | null;
  minutesTotal: number;
  createdAt: Date;
  updatedAt: Date;
};

function toDeliverableRow(r: DeliverableRecord): DeliverableRow {
  return { ...r, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() };
}

/**
 * Lecture d'un livrable, dans CE tenant. `null` = absent **comme** ailleurs : un tenant ne peut
 * pas sonder l'existence d'un livrable d'un voisin (FR-010, US5.2).
 */
export async function getDeliverable(tenantId: string, id: string): Promise<DeliverableRow | null> {
  const [row] = await getDb()
    .select(deliverableColumns)
    .from(prdDeliverables)
    .leftJoin(
      artifacts,
      and(eq(artifacts.tenantId, prdDeliverables.tenantId), eq(artifacts.id, prdDeliverables.artifactId)),
    )
    .where(and(eq(prdDeliverables.tenantId, tenantId), eq(prdDeliverables.id, id)))
    .limit(1);
  return row ? toDeliverableRow(row) : null;
}

/** Livrables d'un projet du tenant. Le projet est FILTRÉ, pas seulement joint : un livrable
 *  d'un autre espace ne remonte même pas, même si l'identifiant du livrable est connu. */
export async function listDeliverables(
  tenantId: string,
  projectId: string,
  limit: number,
  filter: { state?: string } = {},
): Promise<DeliverableRow[]> {
  const conditions = [eq(prdDeliverables.tenantId, tenantId), eq(prdDeliverables.kernelProjectId, projectId)];
  if (filter.state !== undefined) conditions.push(eq(prdDeliverables.state, filter.state));

  const rows = await getDb()
    .select(deliverableColumns)
    .from(prdDeliverables)
    .leftJoin(
      artifacts,
      and(eq(artifacts.tenantId, prdDeliverables.tenantId), eq(artifacts.id, prdDeliverables.artifactId)),
    )
    .where(and(...conditions))
    .orderBy(desc(prdDeliverables.createdAt))
    .limit(limit);
  return rows.map(toDeliverableRow);
}

/**
 * Compte par état, sur la POPULATION ENTIÈRE du projet — aucune `limit` ici, et c'est le point :
 * un avancement calculé sur une liste tronquée serait un pourcentage faux présenté comme juste.
 * L'arithmétique (le pourcentage) reste dans `progress.ts` ; ce dépôt ne fait que dénombrer.
 */
export async function countStatesByProject(tenantId: string, projectId: string): Promise<StateCounts> {
  const rows = await getDb()
    .select({ state: prdDeliverables.state, c: sql<number>`count(*)::int` })
    .from(prdDeliverables)
    .where(and(eq(prdDeliverables.tenantId, tenantId), eq(prdDeliverables.kernelProjectId, projectId)))
    .groupBy(prdDeliverables.state);

  const counts: StateCounts = { todo: 0, doing: 0, done: 0, blocked: 0 };
  for (const r of rows) {
    // Un état hors liste n'entre dans aucune case : la base l'interdit (`prd_deliverables_state_chk`),
    // et le dépôt refuse de deviner une catégorie qui n'existe pas.
    if (isDeliverableState(r.state)) counts[r.state] = r.c;
  }
  return counts;
}

/** Combien de livrables en retard sur la population entière, jugés le jour passé. */
export async function countOverdueInProject(
  tenantId: string,
  projectId: string,
  todayIso: string,
): Promise<number> {
  // Le jour jugé entre dans un `::date` : une valeur non ISO ferait lever Postgres en 42818 et
  // exploser la lecture d'un agrégat. On se replie sur le jour UTC, seul autre jour défendable.
  const judged = isIsoDate(todayIso) ? todayIso : todayIsoUtc();
  const [row] = await getDb()
    .select({ c: sql<number>`count(*)::int` })
    .from(prdDeliverables)
    .where(
      and(
        eq(prdDeliverables.tenantId, tenantId),
        eq(prdDeliverables.kernelProjectId, projectId),
        ne(prdDeliverables.state, "done"),
        sql`${prdDeliverables.dueOn} IS NOT NULL AND ${prdDeliverables.dueOn} < ${judged}::date`,
      ),
    );
  return row?.c ?? 0;
}

// --- Écriture d'un livrable --------------------------------------------------

export type CreateDeliverableResult =
  | { ok: true; deliverable: DeliverableRow }
  | { ok: false; error: KernelError };

/**
 * CRÉE un livrable et son événement d'état initial dans UNE seule instruction.
 *
 * L'état n'est pas une donnée du client : `draft.state` sort de `draftFromCreate`, qui impose
 * `todo`. Le premier événement porte `from_state = NULL` — un livrable qui naît ne vient de
 * nulle part, et écrire `todo → todo` serait une trace fausse.
 */
export async function createDeliverable(
  tenantId: string,
  projectId: string,
  draft: DeliverableDraft,
  createdBy: string | null,
): Promise<CreateDeliverableResult> {
  if (!(await projectInTenant(tenantId, projectId))) {
    return { ok: false, error: KernelError.notFound("Espace introuvable.") };
  }
  // La preuve de livraison doit être du MÊME tenant. Le refus est le même qu'un artefact
  // inexistant : la route ne doit pas laisser sonder le contenu d'un voisin (US4.2, FR-010).
  if (draft.artifactId && !(await artifactInTenant(tenantId, draft.artifactId))) {
    return { ok: false, error: KernelError.notFound("Artefact introuvable.") };
  }

  try {
    const rows = await executeRows<{ id: string }>(sql`
      WITH ins AS (
        INSERT INTO "prd_deliverables" (
          "tenant_id", "kernel_project_id", "title", "state", "due_on", "artifact_id", "note", "created_by"
        )
        VALUES (
          ${tenantId}, ${projectId}::uuid, ${draft.title}, ${draft.state},
          ${draft.dueOn}::date, ${draft.artifactId}::uuid, ${draft.note}::text, ${createdBy}::uuid
        )
        RETURNING "id", "tenant_id"
      ), ev AS (
        INSERT INTO "prd_deliverable_events" ("tenant_id", "deliverable_id", "from_state", "to_state")
        SELECT i."tenant_id", i."id", NULL, ${draft.state}
          FROM ins i
      )
      SELECT "id" FROM ins
    `);

    const id = rows[0]?.id;
    if (!id) return { ok: false, error: KernelError.conflict("Livrable non créé.") };
    const deliverable = await getDeliverable(tenantId, id);
    if (!deliverable) throw new Error("Livrable créé mais illisible dans son propre tenant.");
    return { ok: true, deliverable };
  } catch (err) {
    if (err instanceof KernelError) return { ok: false, error: err };
    // Une clé composite non satisfaite — un artefact d'un AUTRE tenant, un espace inexistant —
    // répond `23503`, et le rendu est un 404 : la production ne laisse pas sonder ce qui existe
    // ailleurs (US5.1). Un 500 dirait « cette cible existe mais je refuse ».
    if (pgErrorCode(err) === "23503") {
      return { ok: false, error: KernelError.notFound("Espace ou artefact introuvable.") };
    }
    if (pgErrorCode(err) === "23514") {
      return { ok: false, error: KernelError.conflict("Écriture refusée par la base : livrable incohérent.") };
    }
    throw err;
  }
}

export type DeliverableUpdateResult =
  | { ok: true; deliverable: DeliverableRow }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "illegal_transition"; message: string };

/**
 * MODIFIE un livrable, état compris. La valeur LUE EN BASE décide de la transition
 * (`canTransitionDeliverable`) ; l'écriture porte ensuite le garde `state = <état lu>` dans son
 * `WHERE`. L'événement d'historique est inséré dans la MÊME instruction, donc il ne peut pas
 * exister un changement d'état sans trace, ni une trace sans changement (FR-005, US1.3).
 *
 * LE PROJET DU SEGMENT D'URL fait autorité : un livrable d'un AUTRE espace du même tenant est
 * introuvable par ce chemin, jugé à la lecture ET gardé dans le `WHERE` de l'écriture. Sans
 * cette règle, un `PATCH /projects/A/deliverables` portant l'identifiant d'un livrable de B
 * écrirait sur B en croyant parler de A.
 */
export async function updateDeliverable(
  tenantId: string,
  projectId: string,
  id: string,
  patch: DeliverableUpdateInput,
): Promise<DeliverableUpdateResult> {
  const current = await getDeliverable(tenantId, id);
  if (!current || current.projectId !== projectId) return { ok: false, reason: "not_found" };

  const nextState = patch.state ?? current.state;
  if (patch.state !== undefined) {
    // Le client DEMANDE une transition : c'est la fonction pure qui la juge, Y COMPRIS quand il
    // redemande l'état déjà en base. FR-005 ne laisse pas au dépôt le droit de décider à sa place
    // qu'un « aller vers » identique serait sans effet : le jugerait-il sans effet, il rendrait un
    // succès là où le domaine dit « Le livrable est déjà « En cours » » (défaut révélé par la
    // preuve live T-C, corrigé et verrouillé par test en `repository.test.ts`).
    // Un patch SANS `state` reste une modification de contenu : rien n'est jugé, rien n'est tracé.
    if (!isDeliverableState(nextState)) {
      return { ok: false, reason: "illegal_transition", message: "État de livrable inconnu." };
    }
    // Le jugé est l'état RÉELLEMENT en base, pas celui que le client croit lire.
    const check = canTransitionDeliverable({ from: current.state, to: nextState });
    if (!check.ok) return { ok: false, reason: "illegal_transition", message: check.reason };
  }

  if (patch.artifactId && !(await artifactInTenant(tenantId, patch.artifactId))) {
    return { ok: false, reason: "not_found" };
  }

  const title = patch.title !== undefined ? patch.title.trim() : current.title;
  const dueOn = patch.dueOn === undefined ? current.dueOn : (patch.dueOn?.trim() ?? null);
  const artifactId = patch.artifactId === undefined ? current.artifactId : (patch.artifactId ?? null);
  const note = patch.note === undefined ? current.note : (patch.note?.trim() || null);

  let wrote = false;
  try {
    const rows = await executeRows<{ id: string }>(sql`
      WITH upd AS (
        UPDATE "prd_deliverables"
           SET "title" = ${title},
               "due_on" = ${dueOn}::date,
               "artifact_id" = ${artifactId}::uuid,
               "note" = ${note}::text,
               "state" = ${nextState},
               "updated_at" = now()
         WHERE "tenant_id" = ${tenantId} AND "id" = ${id}
           AND "kernel_project_id" = ${projectId}::uuid AND "state" = ${current.state}
         RETURNING "id", "tenant_id"
      ), ev AS (
        INSERT INTO "prd_deliverable_events" ("tenant_id", "deliverable_id", "from_state", "to_state")
        SELECT u."tenant_id", u."id", ${current.state}, ${nextState}
          FROM upd u
         WHERE ${nextState} <> ${current.state}
      )
      SELECT "id" FROM upd
    `);
    wrote = Boolean(rows[0]?.id);
  } catch (err) {
    if (pgErrorCode(err) === "23503") return { ok: false, reason: "not_found" };
    if (pgErrorCode(err) === "23514") {
      return { ok: false, reason: "illegal_transition", message: "Écriture refusée par la base : livrable incohérent." };
    }
    throw err;
  }

  const updated = await getDeliverable(tenantId, id);
  if (!updated) return { ok: false, reason: "not_found" };

  // Le garde n'a rien écrit : l'état a bougé entre la lecture et l'instruction. Rendre un
  // succès serait un mensonge sur l'écriture réellement appliquée.
  if (!wrote) {
    return {
      ok: false,
      reason: "illegal_transition",
      message: `Aucune écriture appliquée : le livrable a changé d'état pendant la modification (état actuel : « ${deliverableStateLabel(updated.state)} »).`,
    };
  }
  return { ok: true, deliverable: updated };
}

export type DeleteDeliverableResult =
  | { deleted: true }
  | { deleted: false; reason: "not_found" }
  | { deleted: false; reason: "has_time"; minutes: number; entryCount: number };

/**
 * Supprime un livrable **sans temps relevé**, dans le projet nommé par le segment d'URL. La
 * base protégerait l'intégrité en `CASCADE` (supprimer le livrable emporte ses entrées de
 * temps) — ce dépôt refuse au lieu de laisser `CASCADE` détruire du travail compté. Une durée
 * relevée est une donnée d'entrée d'honoraires : sa perte silencieuse n'est pas un effet de
 * bord acceptable, et le refus se motive par un COMPTE, pas par un « ce n'est pas possible » muet.
 */
export async function deleteDeliverable(
  tenantId: string,
  projectId: string,
  id: string,
): Promise<DeleteDeliverableResult> {
  const current = await getDeliverable(tenantId, id);
  if (!current || current.projectId !== projectId) return { deleted: false, reason: "not_found" };

  if (current.minutesTotal > 0) {
    const count = await countTimeEntriesOf(tenantId, id);
    return { deleted: false, reason: "has_time", minutes: current.minutesTotal, entryCount: count };
  }

  const deleted = await getDb()
    .delete(prdDeliverables)
    .where(
      and(
        eq(prdDeliverables.tenantId, tenantId),
        eq(prdDeliverables.id, id),
        eq(prdDeliverables.kernelProjectId, projectId),
      ),
    )
    .returning({ id: prdDeliverables.id });
  return deleted.length > 0 ? { deleted: true } : { deleted: false, reason: "not_found" };
}

async function countTimeEntriesOf(tenantId: string, deliverableId: string): Promise<number> {
  const [row] = await getDb()
    .select({ c: sql<number>`count(*)::int` })
    .from(prdTimeEntries)
    .where(and(eq(prdTimeEntries.tenantId, tenantId), eq(prdTimeEntries.deliverableId, deliverableId)));
  return row?.c ?? 0;
}

/** Historique d'états horodaté d'un livrable, du plus récent au plus ancien (US1.3). */
export async function listDeliverableEvents(
  tenantId: string,
  deliverableId: string,
  limit: number,
): Promise<DeliverableEventRow[]> {
  const rows = await getDb()
    .select({
      id: prdDeliverableEvents.id,
      deliverableId: prdDeliverableEvents.deliverableId,
      fromState: prdDeliverableEvents.fromState,
      toState: prdDeliverableEvents.toState,
      at: prdDeliverableEvents.at,
    })
    .from(prdDeliverableEvents)
    .where(and(eq(prdDeliverableEvents.tenantId, tenantId), eq(prdDeliverableEvents.deliverableId, deliverableId)))
    .orderBy(desc(prdDeliverableEvents.at))
    .limit(limit);
  return rows.map((r) => ({ ...r, at: r.at.toISOString() }));
}

// --- Temps passé -------------------------------------------------------------

export type TimeEntryResult =
  | { ok: true; entry: TimeEntryRow }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "invalid_minutes"; message: string };

/**
 * Enregistre un temps. Le contrat d'entrée a déjà borné la durée ; le dépôt la juge UNE
 * DEUXIÈME FOIS, sur la valeur qu'il va écrire — un appel interne qui n'aurait pas traversé
 * Zod ne doit pas pouvoir glisser un flottant dans une colonne d'entiers (FR-003).
 *
 * Le rattachement à un livrable est vérifié dans le DÉPÔT (même projet) **et** rendu
 * impossible par le TRIO `(tenant_id, kernel_project_id, deliverable_id)` de la migration 0019 :
 * une entrée pointant le livrable d'un autre projet lèverait `23503`, remonté en 404.
 */
export async function addTimeEntry(
  tenantId: string,
  projectId: string,
  input: TimeEntryCreateInput,
  createdBy: string | null,
): Promise<TimeEntryResult> {
  if (!isMinutesInteger(input.minutesInt)) {
    return {
      ok: false,
      reason: "invalid_minutes",
      message: "La durée doit être un entier de minutes entre 1 et 1 440.",
    };
  }
  if (!(await projectInTenant(tenantId, projectId))) return { ok: false, reason: "not_found" };

  if (input.deliverableId) {
    const deliverable = await getDeliverable(tenantId, input.deliverableId);
    // Absent, ou d'un autre espace : même réponse. L'existence d'un livrable voisin ne se
    // laisse pas sonder (FR-010).
    if (!deliverable || deliverable.projectId !== projectId) return { ok: false, reason: "not_found" };
  }

  try {
    const [entry] = await getDb()
      .insert(prdTimeEntries)
      .values({
        tenantId,
        kernelProjectId: projectId,
        deliverableId: input.deliverableId ?? null,
        minutesInt: input.minutesInt,
        loggedOn: input.loggedOn?.trim() || todayIsoUtc(),
        note: input.note?.trim() || null,
        createdBy,
      })
      .returning();
    return { ok: true, entry: toTimeEntryRow(entry) };
  } catch (err) {
    if (pgErrorCode(err) === "23503") return { ok: false, reason: "not_found" };
    if (pgErrorCode(err) === "23514") {
      return { ok: false, reason: "invalid_minutes", message: "Durée refusée par la base." };
    }
    throw err;
  }
}

type TimeEntryRecord = typeof prdTimeEntries.$inferSelect;

function toTimeEntryRow(r: TimeEntryRecord): TimeEntryRow {
  return {
    id: r.id,
    projectId: r.kernelProjectId,
    deliverableId: r.deliverableId,
    minutesInt: r.minutesInt,
    loggedOn: r.loggedOn,
    note: r.note,
    createdAt: r.createdAt.toISOString(),
  };
}

export async function listTimeEntries(
  tenantId: string,
  projectId: string,
  limit: number,
  filter: { deliverableId?: string } = {},
): Promise<TimeEntryRow[]> {
  const conditions = [eq(prdTimeEntries.tenantId, tenantId), eq(prdTimeEntries.kernelProjectId, projectId)];
  if (filter.deliverableId !== undefined) conditions.push(eq(prdTimeEntries.deliverableId, filter.deliverableId));

  const rows = await getDb()
    .select()
    .from(prdTimeEntries)
    .where(and(...conditions))
    .orderBy(desc(prdTimeEntries.loggedOn), desc(prdTimeEntries.createdAt))
    .limit(limit);
  return rows.map(toTimeEntryRow);
}

/**
 * Cumul du projet, lu par la base sur la POPULATION ENTIÈRE (aucune `limit`). La colonne
 * `minutes_int` est bornée par `CHECK` ; la somme reste donc en entiers, et le total affiché
 * ne dépend pas de la taille de la liste servie à l'écran.
 */
export async function sumProjectMinutes(tenantId: string, projectId: string): Promise<number> {
  const [row] = await getDb()
    .select({
      total: sql<number>`COALESCE(SUM(${prdTimeEntries.minutesInt}), 0)::int`,
    })
    .from(prdTimeEntries)
    .where(and(eq(prdTimeEntries.tenantId, tenantId), eq(prdTimeEntries.kernelProjectId, projectId)));
  return row?.total ?? 0;
}

/**
 * Retire une entrée de temps — dans le projet nommé par le segment d'URL uniquement. Une
 * suppression n'est pas un trou dans un cumul : le cumul se relit depuis les écritures, donc
 * l'effacement d'une fausse saisie rend le total juste sans aucune écriture de correction.
 */
export async function deleteTimeEntry(tenantId: string, projectId: string, id: string): Promise<boolean> {
  const deleted = await getDb()
    .delete(prdTimeEntries)
    .where(
      and(
        eq(prdTimeEntries.tenantId, tenantId),
        eq(prdTimeEntries.id, id),
        eq(prdTimeEntries.kernelProjectId, projectId),
      ),
    )
    .returning({ id: prdTimeEntries.id });
  return deleted.length > 0;
}

// --- Agrégats dérivés --------------------------------------------------------

/**
 * L'état DÉRIVÉ d'un livrable lu : libellé, retard. Ni l'un ni l'autre n'est stocké — le retard
 * se recalcule sur le jour passé, ce qui rend le suivi juste sans aucune planification (FR-005,
 * FR-007). La MÊME fonction sert à la route pour sa réponse et à l'écran pour ce qu'il affiche.
 */
export function deriveDeliverableState(row: DeliverableRow, todayIso: string) {
  return {
    stateLabel: deliverableStateLabel(row.state),
    overdue: isDeliverableOverdue({ state: row.state, dueOn: row.dueOn, todayIso }),
    /** Le jour sur lequel le retard a été jugé — un chiffre dérivé se date, sinon il est relu faux. */
    asOf: todayIso,
  };
}

export interface ProductionSummary {
  projectId: string;
  /** Dérivé des comptes de la population entière : jamais saisi, jamais stocké, jamais `NaN`. */
  progress: ProductionProgress;
  /** Minutes entières, sommées par la base sur la population entière. */
  totalMinutes: number;
  overdue: number;
  /** Répartition du temps sur les SEULES entrées servies — voir `truncated`. */
  byDeliverable: Record<string, number>;
  projectOnlyMinutes: number;
  asOf: string;
  limit: number;
  /** DIT à l'écran : les listes servies sont bornées, l'agrégat de base ne l'est pas (FR-012). */
  deliverablesTruncated: boolean;
  timeTruncated: boolean;
}

/**
 * L'agrégat de production d'un espace (FR-007). Deux régimes de nombres coexistent, et c'est
 * ce qui le rend honnête :
 *   - les TOTAUX (comptes par état, minutes, retards) viennent de la population entière — un
 *     pourcentage calculé sur une liste tronquée mentirait ;
 *   - la RÉPARTITION par livrable vient des listes servies, et le drapeau `truncated` le dit.
 */
export async function projectSummary(
  tenantId: string,
  projectId: string,
  limit: number,
  todayIso: string = todayIsoUtc(),
): Promise<ProductionSummary> {
  const [counts, deliverables, entries, totalMinutes, overdue] = await Promise.all([
    countStatesByProject(tenantId, projectId),
    listDeliverables(tenantId, projectId, limit),
    listTimeEntries(tenantId, projectId, limit),
    sumProjectMinutes(tenantId, projectId),
    countOverdueInProject(tenantId, projectId, todayIso),
  ]);

  // Le pourcentage se prend sur les comptes de POPULATION (`GROUP BY` sans `limit`) : un
  // avancement calculé sur les seuls livrables servis serait un chiffre faux bien présenté.
  const progress = progressFromCounts(counts);

  // LA MÊME fonction pure que l'écran (`breakDownTime`) : réécrire ici la boucle de somme
  // serait une seconde arithmétique du temps, libre de diverger à la première minute.
  const breakdown = breakDownTime(entries.map((e) => ({ deliverableId: e.deliverableId, minutesInt: e.minutesInt })));
  if (!breakdown.ok) {
    // Impossible tant que la base tient sa parole (`prd_time_entries_minutes_chk`) : une durée
    // non entière lue ici est une corruption, pas une imprécision. Elle se dit, elle ne s'affiche pas.
    throw new Error(`Cumul de temps illisible sur l'espace ${projectId} : ${breakdown.reason}`);
  }

  return {
    projectId,
    progress,
    totalMinutes,
    overdue,
    byDeliverable: breakdown.breakdown.byDeliverable,
    projectOnlyMinutes: breakdown.breakdown.projectOnlyMinutes,
    asOf: todayIso,
    limit,
    deliverablesTruncated: deliverables.length >= limit,
    timeTruncated: entries.length >= limit,
  };
}
