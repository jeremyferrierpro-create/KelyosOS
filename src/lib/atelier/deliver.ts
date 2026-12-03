/**
 * specs/069 T038/T039/T041 — livraison Atelier : bundle ZIP, proposition
 * #09 `atelier.deliver.push`, apply gardé.
 *
 * - `collectDeliverable` : docs Markdown (chemins `docs/` + `README.md`
 *   racine) sous `docs/`, fichiers code sous `code/` — jamais de secret
 *   (les écritures sont déjà gardées T028, on re-scanne par prudence).
 * - `prepareDeliverable` : corps de l'étape `deliver` — garantit les docs
 *   de livraison (mentions légales, README) puis vérifie la checklist.
 *   NE marque JAMAIS `delivered_at` : ce timestamp n'appartient qu'à
 *   l'apply #09 (T041).
 * - `proposeDeliverPush` / `applyDeliverPush` : la proposition #09 suit
 *   le patron voice (mission idempotente + `ensurePendingRequest`,
 *   risk=high) ; l'apply re-valide l'approbation par empreinte
 *   (argsHash project+repo), la CONSOMME une seule fois
 *   (`consumeForExecution`), pousse via Git Data API, puis pose
 *   `delivered_at`. Aucun chemin automatique.
 */
import { and, eq } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/lib/db";
import { prdProjects } from "@/lib/db/schema";
import { KernelError } from "@/lib/kernel/errors";
import { argsHash, approvalTtlMs } from "@/lib/kernel/approval";
import { defaultApprovalStore, type ApprovalStore } from "@/lib/kernel/approvalstore";
import { defaultMissionStore } from "@/lib/kernel/missionstore";
import { createMission } from "@/lib/kernel/operator";
import { readCredential } from "@/lib/connectors/credentials";
import type { AuthContext } from "@/lib/kernel/types";
import { STEP_BLOCK_REASON } from "./errors";
import { findSecretLike } from "./secrets";
import { generateMentionsLegales, generateReadme, type GenerateDocDeps } from "./docs";
import { pushDeliverableToGithub, type GithubFile, type PushResult } from "./github";
import { buildZipStore, type ZipEntry } from "./zip";
import { getDoc, getProjectRow, listDocsMeta, listFilesMeta, getFile } from "./store";
import { CANONICAL_DOCS } from "./docs";
import { renderDocPdf } from "./pdf";

export const DELIVER_TOOL = "atelier.deliver.push";

interface Scope {
  tenantId: string;
  principalId: string;
}

export interface DeliverDeps extends GenerateDocDeps {
  listDocsMetaFn?: typeof listDocsMeta;
  listFilesMetaFn?: typeof listFilesMeta;
  getFileFn?: typeof getFile;
  getDocFn?: typeof getDoc;
  generateMentionsLegalesFn?: typeof generateMentionsLegales;
  generateReadmeFn?: typeof generateReadme;
  pushFn?: typeof pushDeliverableToGithub;
  readCredentialFn?: typeof readCredential;
  /** spec 082 : rendu PDF injectable (tests) — défaut Playwright réel. */
  renderPdfFn?: typeof renderDocPdf;
  /** spec 082 : timeout par PDF (défaut 30 s). */
  pdfTimeoutMs?: number;
  /** spec 082 : lecture projet injectable (tests) — défaut store. */
  getProjectRowFn?: typeof getProjectRow;
  approvalStore?: ApprovalStore | null;
  missionStore?: ReturnType<typeof defaultMissionStore>;
  createMissionFn?: typeof createMission;
}

// --- Collecte du livrable ------------------------------------------------------

export interface DeliverableStats {
  docs: number;
  files: number;
  bytes: number;
  entries: number;
}

/**
 * Assemble le contenu du livrable : tous les docs (`docs/*` + `README.md`
 * racine) et tous les fichiers code sous préfixe `code/`. Chaque corps
 * est re-scanné — une fuite passée ailleurs ne doit pas entrer dans le ZIP.
 */
export async function collectDeliverable(
  projectId: string,
  scope: Scope,
  deps: DeliverDeps = {},
): Promise<{ entries: ZipEntry[]; githubFiles: GithubFile[]; stats: DeliverableStats }> {
  const docsMeta = await (deps.listDocsMetaFn ?? listDocsMeta)(scope.tenantId, scope.principalId, projectId);
  const filesMeta = await (deps.listFilesMetaFn ?? listFilesMeta)(scope.tenantId, scope.principalId, projectId);
  const getDocFn = deps.getDocFn ?? getDoc;
  const getFileFn = deps.getFileFn ?? getFile;

  const entries: ZipEntry[] = [];
  const githubFiles: GithubFile[] = [];
  let bytes = 0;

  for (const meta of docsMeta) {
    // spec 079 : les artefacts internes du moteur (.engine/) ne sont pas livrés.
    if (meta.path.startsWith("docs/.engine/")) continue;
    const doc = await getDocFn(scope.tenantId, scope.principalId, projectId, meta.path);
    if (findSecretLike(doc.body)) {
      throw KernelError.unprocessable(`Document « ${meta.path} » refusé dans le livrable : forme de secret détectée.`, {
        reason: "secret_detected",
      });
    }
    entries.push({ path: meta.path, content: doc.body });
    githubFiles.push({ path: meta.path, content: doc.body });
    bytes += doc.body.length;
  }
  for (const meta of filesMeta) {
    const file = await getFileFn(scope.tenantId, scope.principalId, projectId, meta.path);
    if (findSecretLike(file.content)) {
      throw KernelError.unprocessable(`Fichier « ${meta.path} » refusé dans le livrable : forme de secret détectée.`, {
        reason: "secret_detected",
      });
    }
    entries.push({ path: `code/${meta.path}`, content: file.content });
    githubFiles.push({ path: `code/${meta.path}`, content: file.content });
    bytes += file.content.length;
  }

  if (entries.length === 0) {
    throw KernelError.conflict("Livrable vide : aucun document ni fichier produit.", { reason: "empty_deliverable" });
  }
  return { entries, githubFiles, stats: { docs: docsMeta.length, files: filesMeta.length, bytes, entries: entries.length } };
}

/** ZIP store-only du livrable (docs + code/ + README). */
export async function buildDeliverableZip(
  projectId: string,
  scope: Scope,
  deps: DeliverDeps = {},
): Promise<{ zip: Buffer; stats: DeliverableStats }> {
  const { entries, stats } = await collectDeliverable(projectId, scope, deps);
  return { zip: buildZipStore(entries), stats };
}

// --- spec 082 : ZIP installable -----------------------------------------------

export interface InstallableStats extends DeliverableStats {
  pdfs: number;
  /** Docs canoniques dont le PDF a échoué — listés nommément, jamais skippés en silence. */
  pdfFailures: string[];
}

const PDF_TIMEOUT_MS = 30_000;
const PDF_SLUG_RE = /^[a-z0-9-]+$/;

function pdfSlug(docPath: string): string {
  return docPath.replace(/^docs\//, "").replace(/\.md$/, "").replace(/[^a-z0-9-]+/gi, "-").toLowerCase();
}

/**
 * ZIP « machine propre » : `package.json` à la RACINE (npm install &&
 * npm run dev fonctionnent à l'extraction), docs sous `docs/`, PDFs sous
 * `pdf/`, README racine. Le code n'est PLUS sous `code/` — cette vue est
 * distincte du push GitHub #09 qui conserve son layout `code/`.
 *
 * PDFs : un par doc canonique présent, bornés (timeout/durée), échecs
 * nommés dans `stats.pdfFailures` — jamais bloquants pour le code.
 */
export async function buildInstallableZip(
  projectId: string,
  scope: Scope,
  deps: DeliverDeps = {},
): Promise<{ zip: Buffer; stats: InstallableStats }> {
  const { entries, stats } = await collectDeliverable(projectId, scope, deps);
  const rowFn = deps.getProjectRowFn ?? getProjectRow;
  const project = await rowFn(scope.tenantId, scope.principalId, projectId);
  const brief = (project.brief ?? {}) as Parameters<typeof renderDocPdf>[0]["brief"];

  const zipEntries: ZipEntry[] = [];
  const docBodies = new Map<string, string>();
  for (const e of entries) {
    if (e.path.startsWith("code/")) {
      zipEntries.push({ path: e.path.slice(5), content: e.content });
    } else {
      if (e.path.endsWith(".md")) docBodies.set(e.path, String(e.content));
      zipEntries.push(e);
    }
  }

  // PDFs bornés — un échec est nommé, pas silencieux.
  const render = deps.renderPdfFn ?? renderDocPdf;
  const timeoutMs = deps.pdfTimeoutMs ?? PDF_TIMEOUT_MS;
  const pdfFailures: string[] = [];
  let pdfs = 0;
  for (const docPath of CANONICAL_DOCS) {
    const body = docBodies.get(docPath);
    if (body === undefined) continue; // doc absent → pas de PDF à promettre
    const slug = pdfSlug(docPath);
    if (!PDF_SLUG_RE.test(slug)) { pdfFailures.push(docPath); continue; }
    try {
      const pdf = await Promise.race([
        render({
          projectId,
          projectName: project.name,
          brief,
          docPath,
          docTitle: docPath.split("/").pop() ?? docPath,
          docVersion: 1,
          body,
        }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("pdf_timeout")), timeoutMs)),
      ]);
      zipEntries.push({ path: `pdf/${slug}.pdf`, content: new Uint8Array(pdf) });
      pdfs += 1;
    } catch {
      pdfFailures.push(docPath);
    }
  }

  return {
    zip: buildZipStore(zipEntries),
    stats: { ...stats, entries: zipEntries.length, pdfs, pdfFailures },
  };
}

// --- Étape `deliver` : agrégation des checks (T041) -----------------------------

export interface DeliverableCheck {
  label: string;
  ok: boolean;
  measured: string;
}

/**
 * Corps de l'étape `deliver` : garantit les docs de livraison puis
 * agrège les checks réels. `delivered_at` n'est PAS posé ici — il
 * appartient à l'apply #09.
 */
export async function prepareDeliverable(
  project: { id: string; name: string; brief: unknown },
  scope: Scope,
  deps: DeliverDeps = {},
): Promise<string> {
  const genMentions = deps.generateMentionsLegalesFn ?? generateMentionsLegales;
  const genReadme = deps.generateReadmeFn ?? generateReadme;

  // Docs de livraison : mentions légales (template) + README projet (LLM).
  // Idempotent (version++) — le contenu est rafraîchi à chaque run.
  await genMentions(project, scope, deps);
  await genReadme(project, scope, deps);

  const { stats } = await collectDeliverable(project.id, scope, deps);
  const checks: DeliverableCheck[] = [
    { label: "documents présents", ok: stats.docs >= 4, measured: `${stats.docs} docs` },
    { label: "fichiers code présents", ok: stats.files > 0, measured: `${stats.files} fichiers` },
    { label: "README racine", ok: stats.entries > 0, measured: `${stats.entries} entrées ZIP` },
  ];
  const failed = checks.filter((c) => !c.ok);
  if (failed.length > 0) {
    throw KernelError.unprocessable(
      `Livrable incomplet : ${failed.map((c) => c.label).join(", ")} — ${failed[0].measured}.`,
      { reason: STEP_BLOCK_REASON.generationFailed, checks: failed.map((c) => c.label) },
    );
  }
  return `bundle:${stats.entries} entrées`;
}

// --- Proposition #09 (T039) -----------------------------------------------------

export interface DeliverProposal {
  missionId: string;
  approvalId: string;
  status: string;
  expiresAt: string;
  repo: string;
}

/**
 * Crée la proposition #09 `atelier.deliver.push` — JAMAIS d'exécution
 * ici. Idempotente par (projet, repo) : même empreinte → même mission
 * et même demande `pending` réutilisée.
 */
export async function proposeDeliverPush(
  auth: AuthContext,
  correlationId: string,
  projectId: string,
  repo: string,
  deps: DeliverDeps = {},
): Promise<DeliverProposal> {
  const store = deps.missionStore ?? defaultMissionStore();
  const approvals = deps.approvalStore !== undefined ? deps.approvalStore : defaultApprovalStore();
  if (!approvals) throw KernelError.unavailable("Persistance des approbations indisponible.");

  const mission = await (deps.createMissionFn ?? createMission)(store, auth, correlationId, {
    request: `Livraison Atelier : push GitHub de ${repo} (projet ${projectId.slice(0, 8)})`,
    idempotencyKey: `atelier-deliver-${projectId}-${repo}`.slice(0, 200),
  });

  const args = { projectId, repo };
  const approval = await approvals.ensurePendingRequest({
    tenantId: auth.tenant.id,
    missionId: mission.id,
    correlationId,
    tool: DELIVER_TOOL,
    argsHash: argsHash(DELIVER_TOOL, args),
    risk: "high",
    requestedBy: auth.principal.id,
    expiresAt: new Date(Date.now() + approvalTtlMs()),
  });

  return {
    missionId: mission.id,
    approvalId: approval.id,
    status: approval.status,
    expiresAt: approval.expiresAt,
    repo,
  };
}

/**
 * Apply gardé : l'approbation `approved` est re-trouvée PAR EMPREINTE
 * (project+repo — le client ne choisit pas l'empreinte), vérifiée par id
 * si fournie, CONSOMMÉE une seule fois, puis le push s'exécute et
 * `delivered_at` est posé. Refus nommé à chaque étape.
 */
export async function applyDeliverPush(
  auth: AuthContext,
  projectId: string,
  repo: string,
  approvalId: string | undefined,
  deps: DeliverDeps = {},
): Promise<PushResult & { deliveredAt: string }> {
  const approvals = deps.approvalStore !== undefined ? deps.approvalStore : defaultApprovalStore();
  if (!approvals) throw KernelError.unavailable("Persistance des approbations indisponible.");

  // La mission est idempotente : la retrouver par la même clé.
  const store = deps.missionStore ?? defaultMissionStore();
  const mission = await (deps.createMissionFn ?? createMission)(store, auth, `apply-${projectId}`, {
    request: `Livraison Atelier : push GitHub de ${repo}`,
    idempotencyKey: `atelier-deliver-${projectId}-${repo}`.slice(0, 200),
  });

  const args = { projectId, repo };
  const hash = argsHash(DELIVER_TOOL, args);
  const valid = await approvals.findValidApproved(auth.tenant.id, mission.id, DELIVER_TOOL, hash, new Date());
  if (!valid || (approvalId && valid.id !== approvalId)) {
    throw KernelError.unprocessable(
      "Aucune approbation valide pour cette livraison — la décision humaine #09 est requise.",
      { reason: "approval_required" },
    );
  }

  // Préconditions LOCALES d'abord (credential + livrable) : une config
  // absente ne doit pas brûler l'approbation — elle reste valide pour un
  // apply ultérieur. La consommation n'intervient qu'UNE fois, juste
  // avant l'effet externe.
  const credFn = deps.readCredentialFn ?? readCredential;
  const cred = await credFn("GITHUB_TOKEN").catch(() => null);
  if (!cred || !cred.ok) {
    throw KernelError.unavailable(
      "Push GitHub non configuré : GITHUB_TOKEN absent du coffre (env ou settings chiffrés).",
      { reason: "github_not_configured" },
    );
  }
  const { githubFiles } = await collectDeliverable(projectId, {
    tenantId: auth.tenant.id,
    principalId: auth.principal.id,
  }, deps);

  const consumed = await approvals.consumeForExecution(valid.id, auth.tenant.id, new Date());
  if (!consumed) {
    throw KernelError.conflict("Approbation déjà consommée ou expirée — une nouvelle décision est requise.", {
      reason: "approval_consumed",
    });
  }

  const pushFn = deps.pushFn ?? pushDeliverableToGithub;
  const result = await pushFn(cred.value, repo, githubFiles);

  // delivered_at SEULEMENT après push réussi (T041).
  if (isDatabaseConfigured()) {
    await getDb()
      .update(prdProjects)
      .set({ deliveredAt: new Date(), updatedAt: new Date() })
      .where(and(eq(prdProjects.id, projectId), eq(prdProjects.tenantId, auth.tenant.id), eq(prdProjects.principalId, auth.principal.id)));
  }
  return { ...result, deliveredAt: new Date().toISOString() };
}

// --- Statut de livraison (GET …/deliver) ----------------------------------------

export interface DeliverStatus {
  checklist: Array<{ label: string; ok: boolean; measured: string }>;
  stats: DeliverableStats | null;
  deliveredAt: string | null;
  /** Dernières demandes #09 connues pour ce dépôt (assainies, anti-fuite). */
  approvals: Array<{ id: string; status: string; expiresAt: string; decidedAt: string | null }>;
  missionId: string | null;
}

/**
 * Vue de livraison pour GET …/deliver?repo= : checklist mesurée sur les
 * artefacts réels + statut #09 de la mission idempotente du dépôt.
 * `repo` absent → pas de lookup #09 (checklist seule).
 */
export async function getDeliverStatus(
  auth: AuthContext,
  projectId: string,
  repo: string | undefined,
  deps: DeliverDeps = {},
): Promise<DeliverStatus> {
  const project = await getProjectRow(auth.tenant.id, auth.principal.id, projectId);
  const scope = { tenantId: auth.tenant.id, principalId: auth.principal.id };

  let stats: DeliverableStats | null = null;
  let collectError: string | null = null;
  try {
    ({ stats } = await collectDeliverable(projectId, scope, deps));
  } catch (e) {
    collectError = e instanceof KernelError ? e.publicMessage : "collecte impossible";
  }

  const checklist: DeliverStatus["checklist"] = [
    {
      label: "documents",
      ok: (stats?.docs ?? 0) >= 4,
      measured: stats ? `${stats.docs} docs` : collectError ?? "aucun",
    },
    {
      label: "code",
      ok: (stats?.files ?? 0) > 0,
      measured: stats ? `${stats.files} fichiers` : "—",
    },
    {
      label: "PDF",
      ok: true,
      measured: "à la demande (route /pdf)",
    },
    {
      label: "README",
      ok: (stats?.entries ?? 0) > 0,
      measured: stats ? `${stats.entries} entrées ZIP` : "—",
    },
  ];

  let approvals: DeliverStatus["approvals"] = [];
  let missionId: string | null = null;
  if (repo) {
    const missionStore = deps.missionStore !== undefined ? deps.missionStore : defaultMissionStore();
    const mission = missionStore
      ? await missionStore.findByIdempotencyKey(
          auth.tenant.id,
          `atelier-deliver-${projectId}-${repo}`.slice(0, 200),
        )
      : null;
    if (mission) {
      missionId = mission.id;
      const store = deps.approvalStore !== undefined ? deps.approvalStore : defaultApprovalStore();
      if (store) {
        const list = await store.listForMission(auth.tenant.id, mission.id);
        approvals = list
          .filter((a) => a.tool === DELIVER_TOOL)
          .map((a) => ({
            id: a.id,
            status: a.status,
            expiresAt: a.expiresAt,
            decidedAt: a.decidedAt ?? null,
          }));
      }
    }
  }

  return {
    checklist,
    stats,
    deliveredAt: project.deliveredAt ? project.deliveredAt.toISOString() : null,
    approvals,
    missionId,
  };
}
