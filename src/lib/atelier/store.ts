/**
 * specs/069 T005 — dépôt SQL de l'Atelier.
 *
 * RÈGLE D'OR (constitution III) : TOUT accès passe par (tenant_id,
 * principal_id) dans la clause WHERE — jamais par un id seul. Un projet,
 * une étape, un doc ou un fichier d'un autre tenant/principal est
 * structurellement introuvable : les routes traduisent l'absence en 404,
 * jamais en 403 (pas de sonde d'existence).
 *
 * Les transitions d'étape sont ATOMIQUES : `UPDATE ... WHERE state IN
 * (...) RETURNING` — deux appels concurrents ne peuvent pas faire
 * démarrer deux fois la même étape, et l'index partiel
 * `prd_project_steps_running_uq` refuse le double `running` par projet
 * même si le code se trompait.
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/lib/db";
import {
  prdProjectDocs,
  prdProjectFiles,
  prdProjectSteps,
  prdProjects,
} from "@/lib/db/schema";
import { KernelError } from "@/lib/kernel/errors";
import { isUniqueViolation } from "@/lib/db/pg-error";
import { PIPELINE_STEPS, type StepKey, type StepRowKey, type StepState } from "./pipeline-steps";
import { slugifyProjectName, type Brief } from "./brief";
import { MAX_DOC_CHARS, MAX_FILE_CHARS, MAX_PROJECT_FILES } from "./errors";
import { findSecretLike } from "./secrets";

function db() {
  if (!isDatabaseConfigured()) {
    throw KernelError.unavailable("Atelier indisponible : DATABASE_URL absent de la configuration serveur.");
  }
  return getDb();
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertUuid(value: unknown, champ: string): string {
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw KernelError.invalidInput(`Identifiant invalide : ${champ}.`);
  }
  return value;
}

// --- Vues (formes stables servies à l'API et à l'UI) ------------------------

export interface ProjectView {
  id: string;
  name: string;
  slug: string;
  brief: Brief;
  stack: string;
  stage: string;
  deliveredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StepView {
  id: string;
  projectId: string;
  key: StepRowKey;
  state: StepState;
  attempts: number;
  artifactRef: string | null;
  blockedReason: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface DocView {
  id: string;
  projectId: string;
  path: string;
  title: string;
  body: string;
  generatedBy: string;
  provenance: Record<string, unknown>;
  version: number;
  updatedAt: string;
}

export interface FileView {
  id: string;
  projectId: string;
  path: string;
  lang: string | null;
  generatedBy: string;
  size: number;
  updatedAt: string;
}

type ProjectRecord = typeof prdProjects.$inferSelect;
type StepRecord = typeof prdProjectSteps.$inferSelect;
type DocRecord = typeof prdProjectDocs.$inferSelect;
type FileRecord = typeof prdProjectFiles.$inferSelect;

function iso(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null;
}

function toProject(r: ProjectRecord): ProjectView {
  return {
    id: r.id,
    name: r.name,
    slug: r.slug,
    brief: r.brief as Brief,
    stack: r.stack,
    stage: r.stage,
    deliveredAt: iso(r.deliveredAt),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

function toStep(r: StepRecord): StepView {
  return {
    id: r.id,
    projectId: r.projectId,
    key: r.key as StepRowKey,
    state: r.state as StepState,
    attempts: r.attempts,
    artifactRef: r.artifactRef,
    blockedReason: r.blockedReason,
    startedAt: iso(r.startedAt),
    finishedAt: iso(r.finishedAt),
  };
}

function toDoc(r: DocRecord, withBody: boolean): DocView {
  return {
    id: r.id,
    projectId: r.projectId,
    path: r.path,
    title: r.title,
    body: withBody ? r.body : "",
    generatedBy: r.generatedBy,
    provenance: (r.provenance ?? {}) as Record<string, unknown>,
    version: r.version,
    updatedAt: r.updatedAt.toISOString(),
  };
}

function toFile(r: FileRecord): FileView {
  return {
    id: r.id,
    projectId: r.projectId,
    path: r.path,
    lang: r.lang,
    generatedBy: r.generatedBy,
    size: r.content.length,
    updatedAt: r.updatedAt.toISOString(),
  };
}

// --- Projets ---------------------------------------------------------------

export interface CreateProjectInput {
  name: string;
  brief: Brief;
  stack?: string;
}

/**
 * Crée le projet ET ses 6 étapes `pending` en une seule transaction logique :
 * un projet sans stepper serait un état qu'aucune route ne sait servir.
 * Le slug est dérivé du nom et rendu unique par suffixe — (tenant,principal)
 * est la seule portée d'unicité, jamais globale.
 */
export async function createProject(
  tenantId: string,
  principalId: string,
  input: CreateProjectInput,
): Promise<ProjectView> {
  const name = input.name.trim();
  if (name.length < 1 || name.length > 120) {
    throw KernelError.invalidInput("Nom de projet invalide (1–120 caractères).");
  }
  const baseSlug = slugifyProjectName(name);
  const stack = (input.stack ?? "nextjs-ts-tailwind").slice(0, 60);

  // Le slot `running` est refusé par l'index partiel : la création pose les
  // six étapes `pending`, jamais `running`.
  // PAS de `db().transaction` : le pilote neon-http ne supporte pas les
  // transactions (mesuré — « No transactions support in neon-http driver »).
  // Ordre compensé : projet → étapes ; si les étapes échouent, le projet
  // orphelin est supprimé avant de propager l'erreur.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const slug = attempt === 0 ? baseSlug : `${baseSlug}-${attempt + 1}`.slice(0, 140);
    let project: ProjectRecord | undefined;
    try {
      const inserted = await db()
        .insert(prdProjects)
        .values({
          tenantId,
          principalId,
          name,
          slug,
          brief: input.brief as unknown as Record<string, unknown>,
          stack,
          stage: "brief",
        })
        .returning();
      project = inserted[0];
      if (!project) throw new Error("insert prd_projects sans RETURNING");
      const projectId = project.id;
      await db().insert(prdProjectSteps).values(
        PIPELINE_STEPS.map((key) => ({
          projectId,
          tenantId,
          principalId,
          key,
          state: "pending" as const,
        })),
      );
      return toProject(project);
    } catch (err) {
      // Compensation : un projet sans stepper est un état non servi.
      if (project) {
        await db()
          .delete(prdProjects)
          .where(and(eq(prdProjects.id, project.id), eq(prdProjects.tenantId, tenantId), eq(prdProjects.principalId, principalId)))
          .catch(() => undefined);
      }
      // 23505 sur le slug → on réessaie avec un suffixe ; toute autre erreur remonte.
      if (isUniqueViolation(err) && attempt < 4) continue;
      throw err;
    }
  }
  throw KernelError.conflict("Impossible d'attribuer un identifiant unique au projet.");
}

export async function listProjects(
  tenantId: string,
  principalId: string,
): Promise<Array<ProjectView & { stepsDone: number; stepsTotal: number; docsCount: number; filesCount: number }>> {
  const rows = await db()
    .select()
    .from(prdProjects)
    .where(and(eq(prdProjects.tenantId, tenantId), eq(prdProjects.principalId, principalId)))
    .orderBy(desc(prdProjects.createdAt))
    .limit(200);

  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);

  const steps = await db()
    .select({ projectId: prdProjectSteps.projectId, state: prdProjectSteps.state })
    .from(prdProjectSteps)
    .where(and(eq(prdProjectSteps.tenantId, tenantId), eq(prdProjectSteps.principalId, principalId), inArray(prdProjectSteps.projectId, ids)));
  const docs = await db()
    .select({ projectId: prdProjectDocs.projectId })
    .from(prdProjectDocs)
    .where(and(eq(prdProjectDocs.tenantId, tenantId), eq(prdProjectDocs.principalId, principalId), inArray(prdProjectDocs.projectId, ids)));
  const files = await db()
    .select({ projectId: prdProjectFiles.projectId })
    .from(prdProjectFiles)
    .where(and(eq(prdProjectFiles.tenantId, tenantId), eq(prdProjectFiles.principalId, principalId), inArray(prdProjectFiles.projectId, ids)));

  const stepAgg = new Map<string, { done: number; total: number }>();
  for (const s of steps) {
    const agg = stepAgg.get(s.projectId) ?? { done: 0, total: 0 };
    agg.total += 1;
    if (s.state === "done") agg.done += 1;
    stepAgg.set(s.projectId, agg);
  }
  const docCount = new Map<string, number>();
  for (const d of docs) docCount.set(d.projectId, (docCount.get(d.projectId) ?? 0) + 1);
  const fileCount = new Map<string, number>();
  for (const f of files) fileCount.set(f.projectId, (fileCount.get(f.projectId) ?? 0) + 1);

  return rows.map((r) => ({
    ...toProject(r),
    stepsDone: stepAgg.get(r.id)?.done ?? 0,
    stepsTotal: stepAgg.get(r.id)?.total ?? PIPELINE_STEPS.length,
    docsCount: docCount.get(r.id) ?? 0,
    filesCount: fileCount.get(r.id) ?? 0,
  }));
}

/** Chargement complet d'un projet : 404 si absent OU d'un autre tenant/principal. */
export async function getProjectDetail(
  tenantId: string,
  principalId: string,
  projectId: string,
): Promise<{ project: ProjectView; steps: StepView[]; docs: DocView[]; files: FileView[] }> {
  const id = assertUuid(projectId, "projet");
  const [project] = await db()
    .select()
    .from(prdProjects)
    .where(and(eq(prdProjects.id, id), eq(prdProjects.tenantId, tenantId), eq(prdProjects.principalId, principalId)))
    .limit(1);
  if (!project) throw KernelError.notFound("Projet introuvable.");

  const [steps, docs, files] = await Promise.all([
    db()
      .select()
      .from(prdProjectSteps)
      .where(and(eq(prdProjectSteps.projectId, id), eq(prdProjectSteps.tenantId, tenantId), eq(prdProjectSteps.principalId, principalId)))
      .orderBy(asc(prdProjectSteps.createdAt)),
    db()
      .select()
      .from(prdProjectDocs)
      .where(and(eq(prdProjectDocs.projectId, id), eq(prdProjectDocs.tenantId, tenantId), eq(prdProjectDocs.principalId, principalId)))
      .orderBy(asc(prdProjectDocs.path)),
    db()
      .select()
      .from(prdProjectFiles)
      .where(and(eq(prdProjectFiles.projectId, id), eq(prdProjectFiles.tenantId, tenantId), eq(prdProjectFiles.principalId, principalId)))
      .orderBy(asc(prdProjectFiles.path)),
  ]);

  return {
    project: toProject(project),
    steps: steps.map(toStep),
    // spec 079 : les artefacts internes du moteur (.engine/) ne sont pas
    // des documents livrables — ils restent accessibles par getDoc.
    docs: docs.filter((d) => !d.path.startsWith("docs/.engine/")).map((d) => toDoc(d, false)),
    files: files.map(toFile),
  };
}

/** Vue interne au pipeline : le brief brut + la ligne projet (pas de sanitisation API). */
export async function getProjectRow(
  tenantId: string,
  principalId: string,
  projectId: string,
): Promise<ProjectRecord> {
  const id = assertUuid(projectId, "projet");
  const [row] = await db()
    .select()
    .from(prdProjects)
    .where(and(eq(prdProjects.id, id), eq(prdProjects.tenantId, tenantId), eq(prdProjects.principalId, principalId)))
    .limit(1);
  if (!row) throw KernelError.notFound("Projet introuvable.");
  return row;
}

// --- Étapes -----------------------------------------------------------------

export interface TransitionPatch {
  state: StepState;
  artifactRef?: string | null;
  blockedReason?: string | null;
  startedAt?: Date | null;
  finishedAt?: Date | null;
  incrementAttempts?: boolean;
}

/**
 * Transition ATOMIQUE : `UPDATE ... WHERE state IN (fromStates) RETURNING`.
 * Zéro ligne rendue = la transition a perdu la course (ou l'état source
 * n'était pas admis) → 409. Jamais de lecture-puis-écriture.
 */
export async function transitionStep(
  tenantId: string,
  principalId: string,
  projectId: string,
  key: StepKey,
  fromStates: StepState[],
  patch: TransitionPatch,
): Promise<StepView> {
  const values: Record<string, unknown> = {
    state: patch.state,
    updatedAt: new Date(),
  };
  if (patch.artifactRef !== undefined) values.artifactRef = patch.artifactRef;
  if (patch.blockedReason !== undefined) values.blockedReason = patch.blockedReason;
  if (patch.startedAt !== undefined) values.startedAt = patch.startedAt;
  if (patch.finishedAt !== undefined) values.finishedAt = patch.finishedAt;
  if (patch.incrementAttempts) values.attempts = sql`${prdProjectSteps.attempts} + 1`;

  const [row] = await db()
    .update(prdProjectSteps)
    .set(values)
    .where(
      and(
        eq(prdProjectSteps.projectId, projectId),
        eq(prdProjectSteps.tenantId, tenantId),
        eq(prdProjectSteps.principalId, principalId),
        eq(prdProjectSteps.key, key),
        inArray(prdProjectSteps.state, fromStates),
      ),
    )
    .returning();

  if (!row) {
    throw KernelError.conflict(
      `Transition refusée pour l'étape « ${key} » : état source non admissible ou étape déjà engagée.`,
      { step: key, fromStates },
    );
  }
  return toStep(row);
}

/** Les 6 étapes d'un projet visible (404 implicite via getProjectRow d'abord). */
export async function listSteps(
  tenantId: string,
  principalId: string,
  projectId: string,
): Promise<StepView[]> {
  const rows = await db()
    .select()
    .from(prdProjectSteps)
    .where(
      and(
        eq(prdProjectSteps.projectId, projectId),
        eq(prdProjectSteps.tenantId, tenantId),
        eq(prdProjectSteps.principalId, principalId),
      ),
    )
    .orderBy(asc(prdProjectSteps.createdAt));
  return rows.map(toStep);
}

export async function getStep(
  tenantId: string,
  principalId: string,
  projectId: string,
  key: StepKey,
): Promise<StepView | null> {
  const [row] = await db()
    .select()
    .from(prdProjectSteps)
    .where(
      and(
        eq(prdProjectSteps.projectId, projectId),
        eq(prdProjectSteps.tenantId, tenantId),
        eq(prdProjectSteps.principalId, principalId),
        eq(prdProjectSteps.key, key),
      ),
    )
    .limit(1);
  return row ? toStep(row) : null;
}

// --- Sous-étapes du générateur de code (spec 081) -----------------------------
//
// `generate.<famille>` = vraies lignes de `prd_project_steps` (même
// atomicité, scope tenant/principal, tentatives, motif de blocage).
// La clé est une `string` ici : la liste fermée est garantie par le
// CHECK `prd_project_steps_key_chk` (migration 0052) et par
// `CODE_STAGE_DEFS`, pas par le type TypeScript.

export const SUB_STEP_PREFIX = "generate.";

/** `true` si la clé est une sous-étape `generate.*` (jamais une étape canonique). */
export function isSubStepKey(key: string): boolean {
  return key.startsWith(SUB_STEP_PREFIX) && key.length <= 30;
}

/**
 * Crée la sous-étape si absente, la rend sinon — idempotent, sûr en
 * reprise : une famille `done` reste `done`, une `failed`/`blocked`
 * reste relançable par `transitionSubStep`.
 */
export async function ensureSubStep(
  tenantId: string,
  principalId: string,
  projectId: string,
  key: string,
): Promise<StepView> {
  if (!isSubStepKey(key)) {
    throw KernelError.invalidInput(`Clé de sous-étape invalide : « ${key.slice(0, 40)} ».`);
  }
  const existing = await getStepAnyKey(tenantId, principalId, projectId, key);
  if (existing) return existing;
  try {
    const [row] = await db()
      .insert(prdProjectSteps)
      .values({ projectId, tenantId, principalId, key, state: "pending" })
      .returning();
    if (!row) throw KernelError.unavailable("Sous-étape non créée.");
    return toStep(row);
  } catch (err) {
    // Course concurrente : l'autre a inséré entre le select et l'insert.
    if (isUniqueViolation(err)) {
      const again = await getStepAnyKey(tenantId, principalId, projectId, key);
      if (again) return again;
    }
    throw err;
  }
}

async function getStepAnyKey(
  tenantId: string,
  principalId: string,
  projectId: string,
  key: string,
): Promise<StepView | null> {
  const [row] = await db()
    .select()
    .from(prdProjectSteps)
    .where(
      and(
        eq(prdProjectSteps.projectId, projectId),
        eq(prdProjectSteps.tenantId, tenantId),
        eq(prdProjectSteps.principalId, principalId),
        eq(prdProjectSteps.key, key),
      ),
    )
    .limit(1);
  return row ? toStep(row) : null;
}

/**
 * Transition atomique d'une sous-étape — même sémantique que
 * `transitionStep` mais sur une clé `string`. Refus 409 si l'état
 * source n'est pas admissible (jamais de double `running`).
 */
export async function transitionSubStep(
  tenantId: string,
  principalId: string,
  projectId: string,
  key: string,
  fromStates: StepState[],
  patch: TransitionPatch,
): Promise<StepView> {
  const values: Record<string, unknown> = {
    state: patch.state,
    updatedAt: new Date(),
  };
  if (patch.artifactRef !== undefined) values.artifactRef = patch.artifactRef;
  if (patch.blockedReason !== undefined) values.blockedReason = patch.blockedReason;
  if (patch.startedAt !== undefined) values.startedAt = patch.startedAt;
  if (patch.finishedAt !== undefined) values.finishedAt = patch.finishedAt;
  if (patch.incrementAttempts) values.attempts = sql`${prdProjectSteps.attempts} + 1`;

  const [row] = await db()
    .update(prdProjectSteps)
    .set(values)
    .where(
      and(
        eq(prdProjectSteps.projectId, projectId),
        eq(prdProjectSteps.tenantId, tenantId),
        eq(prdProjectSteps.principalId, principalId),
        eq(prdProjectSteps.key, key),
        inArray(prdProjectSteps.state, fromStates),
      ),
    )
    .returning();

  if (!row) {
    throw KernelError.conflict(
      `Transition refusée pour la sous-étape « ${key} » : état source non admissible ou sous-étape déjà engagée.`,
      { step: key, fromStates },
    );
  }
  return toStep(row);
}

export async function setProjectStage(
  tenantId: string,
  principalId: string,
  projectId: string,
  stage: string,
): Promise<void> {
  await db()
    .update(prdProjects)
    .set({ stage: stage.slice(0, 30), updatedAt: new Date() })
    .where(and(eq(prdProjects.id, projectId), eq(prdProjects.tenantId, tenantId), eq(prdProjects.principalId, principalId)));
}

// --- Documents ---------------------------------------------------------------

const DOC_PATH_RE = /^[A-Za-z0-9_./-]+\.md$/;

export function assertDocPath(path: string): string {
  const p = path.trim();
  if (
    p.length > 200 ||
    !DOC_PATH_RE.test(p) ||
    p.includes("..") ||
    p.includes("//") ||
    p.startsWith("/") ||
    p.endsWith("/")
  ) {
    throw KernelError.invalidInput("Chemin de document invalide (attendu : docs/<nom>.md).");
  }
  return p;
}

/**
 * Garde anti-secret (T028) : TOUTE écriture de doc ou fichier — LLM ou
 * humain — est scannée avant persistance. Un motif connu (sk-*, AKIA,
 * PRIVATE KEY, URL de base avec credentials, secret quoté) → 422, jamais
 * de donnée persistée. La liste est bornée et documentée dans secrets.ts.
 */
function assertNoSecret(content: string, what: string): void {
  const found = findSecretLike(content);
  if (found) {
    throw KernelError.unprocessable(
      `${what} refusé : forme de secret détectée (motif ${found.pattern}).`,
      { reason: "secret_detected", pattern: found.pattern },
    );
  }
}

export async function upsertDoc(
  tenantId: string,
  principalId: string,
  projectId: string,
  doc: { path: string; title: string; body: string; generatedBy: "llm:converse" | "llm:doc-engine" | "template" | "user"; provenance?: Record<string, unknown> },
): Promise<DocView> {
  const path = assertDocPath(doc.path);
  if (doc.body.length > MAX_DOC_CHARS) {
    throw KernelError.invalidInput(`Document trop long (max ${MAX_DOC_CHARS} caractères).`);
  }
  assertNoSecret(doc.body, "Document");
  const [existing] = await db()
    .select()
    .from(prdProjectDocs)
    .where(and(eq(prdProjectDocs.projectId, projectId), eq(prdProjectDocs.path, path)))
    .limit(1);

  if (existing) {
    const [row] = await db()
      .update(prdProjectDocs)
      .set({
        title: doc.title.slice(0, 160),
        body: doc.body,
        generatedBy: doc.generatedBy,
        provenance: doc.provenance ?? existing.provenance ?? {},
        version: existing.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(prdProjectDocs.id, existing.id), eq(prdProjectDocs.tenantId, tenantId), eq(prdProjectDocs.principalId, principalId)))
      .returning();
    if (!row) throw KernelError.notFound("Document introuvable.");
    return toDoc(row, true);
  }

  const [row] = await db()
    .insert(prdProjectDocs)
    .values({
      projectId,
      tenantId,
      principalId,
      path,
      title: doc.title.slice(0, 160),
      body: doc.body,
      generatedBy: doc.generatedBy,
      provenance: doc.provenance ?? {},
      version: 1,
    })
    .returning();
  return toDoc(row, true);
}

export async function getDoc(
  tenantId: string,
  principalId: string,
  projectId: string,
  path: string,
): Promise<DocView> {
  const p = assertDocPath(path);
  const [row] = await db()
    .select()
    .from(prdProjectDocs)
    .where(
      and(
        eq(prdProjectDocs.projectId, projectId),
        eq(prdProjectDocs.tenantId, tenantId),
        eq(prdProjectDocs.principalId, principalId),
        eq(prdProjectDocs.path, p),
      ),
    )
    .limit(1);
  if (!row) throw KernelError.notFound("Document introuvable.");
  return toDoc(row, true);
}

export async function listDocsMeta(
  tenantId: string,
  principalId: string,
  projectId: string,
): Promise<DocView[]> {
  const rows = await db()
    .select()
    .from(prdProjectDocs)
    .where(and(eq(prdProjectDocs.projectId, projectId), eq(prdProjectDocs.tenantId, tenantId), eq(prdProjectDocs.principalId, principalId)))
    .orderBy(asc(prdProjectDocs.path));
  return rows.map((r) => toDoc(r, false));
}

// --- Fichiers ---------------------------------------------------------------

/** Chemin de fichier projet : même discipline que les docs, sans exiger .md. */
export function assertFilePath(path: string): string {
  const p = path.trim();
  if (
    p.length > 300 ||
    !/^[A-Za-z0-9_./-]+$/.test(p) ||
    p.includes("..") ||
    p.includes("//") ||
    p.startsWith("/") ||
    p.endsWith("/")
  ) {
    throw KernelError.invalidInput("Chemin de fichier invalide.");
  }
  return p;
}

export async function listFilesMeta(
  tenantId: string,
  principalId: string,
  projectId: string,
): Promise<FileView[]> {
  const rows = await db()
    .select()
    .from(prdProjectFiles)
    .where(and(eq(prdProjectFiles.projectId, projectId), eq(prdProjectFiles.tenantId, tenantId), eq(prdProjectFiles.principalId, principalId)))
    .orderBy(asc(prdProjectFiles.path));
  return rows.map(toFile);
}

export async function countProjectFiles(tenantId: string, principalId: string, projectId: string): Promise<number> {
  const rows = await db()
    .select({ n: sql<number>`count(*)::int` })
    .from(prdProjectFiles)
    .where(and(eq(prdProjectFiles.projectId, projectId), eq(prdProjectFiles.tenantId, tenantId), eq(prdProjectFiles.principalId, principalId)));
  return rows[0]?.n ?? 0;
}

/** Lecture d'un fichier avec contenu — 404 cross-tenant comme partout. */
export async function getFile(
  tenantId: string,
  principalId: string,
  projectId: string,
  path: string,
): Promise<FileView & { content: string }> {
  const p = assertFilePath(path);
  const [row] = await db()
    .select()
    .from(prdProjectFiles)
    .where(
      and(
        eq(prdProjectFiles.projectId, projectId),
        eq(prdProjectFiles.tenantId, tenantId),
        eq(prdProjectFiles.principalId, principalId),
        eq(prdProjectFiles.path, p),
      ),
    )
    .limit(1);
  if (!row) throw KernelError.notFound("Fichier introuvable.");
  return { ...toFile(row), content: row.content };
}

export interface UpsertFileInput {
  path: string;
  lang?: string | null;
  content: string;
  generatedBy: "scaffold" | "llm:converse" | "template" | "user";
}

/**
 * Écriture bornée d'un fichier projet (US4 la consommera ; T028 pose la
 * garde des maintenant) : chemin validé, taille bornée, nb de fichiers
 * borné, scan anti-secret — tout refus est 422/400, jamais de persistance
 * partielle. Upsert par (project_id, path).
 */
export async function upsertFile(
  tenantId: string,
  principalId: string,
  projectId: string,
  input: UpsertFileInput,
): Promise<FileView> {
  const path = assertFilePath(input.path);
  if (input.content.length > MAX_FILE_CHARS) {
    throw KernelError.invalidInput(`Fichier trop long (max ${MAX_FILE_CHARS} caractères).`);
  }
  assertNoSecret(input.content, "Fichier");

  const count = await countProjectFiles(tenantId, principalId, projectId);
  const [existing] = await db()
    .select({ id: prdProjectFiles.id })
    .from(prdProjectFiles)
    .where(and(eq(prdProjectFiles.projectId, projectId), eq(prdProjectFiles.path, path)))
    .limit(1);
  if (!existing && count >= MAX_PROJECT_FILES) {
    throw KernelError.unprocessable(`Trop de fichiers projet (max ${MAX_PROJECT_FILES}).`, {
      reason: "too_many_files",
    });
  }

  if (existing) {
    const [row] = await db()
      .update(prdProjectFiles)
      .set({
        lang: input.lang?.slice(0, 20) ?? null,
        content: input.content,
        generatedBy: input.generatedBy,
        updatedAt: new Date(),
      })
      .where(and(eq(prdProjectFiles.id, existing.id), eq(prdProjectFiles.tenantId, tenantId), eq(prdProjectFiles.principalId, principalId)))
      .returning();
    if (!row) throw KernelError.notFound("Fichier introuvable.");
    return toFile(row);
  }

  const [row] = await db()
    .insert(prdProjectFiles)
    .values({
      projectId,
      tenantId,
      principalId,
      path,
      lang: input.lang?.slice(0, 20) ?? null,
      content: input.content,
      generatedBy: input.generatedBy,
    })
    .returning();
  return toFile(row);
}

export { MAX_DOC_CHARS, MAX_FILE_CHARS, MAX_PROJECT_FILES };
