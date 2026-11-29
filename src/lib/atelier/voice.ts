/**
 * specs/069 T044/T047 — intentions vocales `atelier.*` (FR-007/FR-008).
 *
 * Deux natures, jamais mélangées :
 *   - LECTURE (`atelier.status`, `atelier.list`, `atelier.pdf`) :
 *     exécutée directement par `/api/atelier/voice` sous la session —
 *     aucune proposition #09 pour lire son propre projet.
 *   - ÉCRITURE (`atelier.step.run`, `atelier.doc.gen`, `atelier.deliver`) :
 *     `governed` dans le catalogue fermé → proposition #09 via
 *     `/api/voice/proposals` → décision humaine → EXÉCUTION par
 *     `/api/atelier/voice/apply` (consommation unique, empreinte
 *     intent+params revérifiée — jamais de paramètre deviné).
 *
 * Honnêteté vocale (T047) : chaque réponse est un FAIT mesuré —
 * étape courante réelle, derniers artefacts réels, blocages réels
 * (`blocked_reason`), compteurs exacts. Aucun statut inventé.
 */
import { KernelError } from "@/lib/kernel/errors";
import { argsHash } from "@/lib/kernel/approval";
import { defaultApprovalStore, type ApprovalStore } from "@/lib/kernel/approvalstore";
import { rememberActionFact } from "@/lib/voice/memory-store";
import { PIPELINE_STEPS, isStepKey, type StepKey } from "./pipeline-steps";
import { runStep } from "./pipeline";
import { getDoc, getProjectDetail, getProjectRow, listProjects, assertDocPath } from "./store";
import { REGENERABLE_DOCS } from "./docs";
import type { AuthContext } from "@/lib/kernel/types";

// --- Catalogue des actions (partagé catalogue vocal + apply) -------------------

export const ATELIER_VOICE_ACTIONS = {
  "atelier.status": "read",
  "atelier.list": "read",
  "atelier.pdf": "read",
  "atelier.step.run": "write",
  "atelier.doc.gen": "write",
  "atelier.deliver": "write",
} as const;
export type AtelierVoiceAction = keyof typeof ATELIER_VOICE_ACTIONS;
export const ATELIER_WRITE_ACTIONS = new Set(
  Object.entries(ATELIER_VOICE_ACTIONS)
    .filter(([, a]) => a === "write")
    .map(([k]) => k),
);

export function isAtelierVoiceAction(id: string): id is AtelierVoiceAction {
  return id in ATELIER_VOICE_ACTIONS;
}

interface Scope {
  tenantId: string;
  principalId: string;
}
const scopeOf = (auth: AuthContext): Scope => ({
  tenantId: auth.tenant.id,
  principalId: auth.principal.id,
});

// --- Résolution « projet » : id UUID ou nom/slug (borné, ambiguïté dite) -------

async function resolveProject(auth: AuthContext, ref: string | undefined) {
  const q = (ref ?? "").trim();
  if (!q) throw KernelError.invalidInput("Paramètre « project » requis (nom ou id du projet Atelier).");
  if (/^[0-9a-f-]{36}$/i.test(q)) {
    return getProjectRow(auth.tenant.id, auth.principal.id, q);
  }
  const projects = await listProjects(auth.tenant.id, auth.principal.id);
  const needle = q.toLowerCase();
  // specs/072 SC-004 — un nom EXACT (casse/diacritiques insensibles) l'emporte
  // sur le match partiel : « Coab » doit résoudre Coab même si « Coab2 »
  // contient la chaîne — sinon la clarification ne peut jamais aboutir.
  const exact = projects.filter(
    (p) => p.name.toLowerCase() === needle || p.slug.toLowerCase() === needle,
  );
  if (exact.length === 1) return getProjectRow(auth.tenant.id, auth.principal.id, exact[0].id);
  const matches = projects.filter(
    (p) => p.name.toLowerCase().includes(needle) || p.slug.toLowerCase().includes(needle),
  );
  if (matches.length === 0) {
    throw KernelError.notFound(`Aucun projet Atelier ne correspond à « ${q.slice(0, 60)} » (${projects.length} projet(s) au total).`);
  }
  if (matches.length > 1) {
    throw KernelError.invalidInput(
      `Plusieurs projets correspondent à « ${q.slice(0, 60)} » : ${matches.slice(0, 5).map((p) => p.name).join(", ")}. Précisez le nom.`,
    );
  }
  return getProjectRow(auth.tenant.id, auth.principal.id, matches[0].id);
}

// --- Lectures (T044/T047) ------------------------------------------------------

/** `atelier.status` — étape courante + artefacts + blocages, tout mesuré. */
export async function atelierStatus(auth: AuthContext, params: Record<string, string>): Promise<string> {
  const project = await resolveProject(auth, params.project);
  const detail = await getProjectDetail(auth.tenant.id, auth.principal.id, project.id);
  const { steps, docs, files } = detail;

  const current = steps.find((s) => s.state === "running") ?? steps.find((s) => s.state === "pending");
  const blocked = steps.filter((s) => s.state === "blocked" || s.state === "failed");
  const done = steps.filter((s) => s.state === "done");
  const lastDocs = docs.slice(-3).map((d) => d.path).join(", ") || "aucun";
  const blockers = blocked
    .map((s) => `${s.key} (${s.state}${s.blockedReason ? ` : ${s.blockedReason.slice(0, 80)}` : ""})`)
    .join(" ; ") || "aucun";

  const parts = [
    `Projet « ${project.name} » : ${done.length}/${steps.length} étapes terminées.`,
    current ? `Étape courante : ${current.key} (${current.state}).` : "Toutes les étapes sont soldées.",
    `Derniers documents : ${lastDocs}.`,
    files.length ? `${files.length} fichier(s) de code produits.` : "Aucun fichier de code encore.",
    project.deliveredAt ? `Livré le ${project.deliveredAt.toISOString().slice(0, 10)}.` : "Pas encore livré.",
  ];
  if (blocked.length) parts.push(`Blocage(s) : ${blockers}.`);
  return parts.join(" ");
}

/** `atelier.list` — les projets du (tenant, principal), compteurs réels. */
export async function atelierList(auth: AuthContext): Promise<string> {
  const projects = await listProjects(auth.tenant.id, auth.principal.id);
  if (projects.length === 0) return "Aucun projet Atelier pour l'instant.";
  const items = projects.slice(0, 6).map(
    (p) => `${p.name} (${p.stepsDone}/${p.stepsTotal} étapes, ${p.docsCount} docs, ${p.filesCount} fichiers)`,
  );
  return `${projects.length} projet(s) Atelier : ${items.join(" ; ")}${projects.length > 6 ? "…" : ""}.`;
}

/**
 * `atelier.pdf` — vérifie que le document existe et que le PDF est
 * produisible (rendu à la demande, pas ici : Playwright est lourd pour
 * une réponse vocale). Réponse honnête : titre, version, chemin.
 */
export async function atelierPdf(auth: AuthContext, params: Record<string, string>): Promise<string> {
  const project = await resolveProject(auth, params.project);
  const docPath = (params.doc ?? "docs/cdc.md").trim();
  assertDocPath(docPath);
  const doc = await getDoc(auth.tenant.id, auth.principal.id, project.id, docPath);
  return `Le PDF de « ${doc.title} » (${docPath}, version ${doc.version}) est disponible dans l'Atelier, onglet Docs — bouton PDF.`;
}

// --- Exécution des écritures (T046, via apply #09) ------------------------------

export interface VoiceApplyDeps {
  runStepFn?: typeof runStep;
  approvalStore?: ApprovalStore | null;
  rememberFn?: typeof rememberActionFact;
}

/**
 * Exécute l'action gouvernée après approbation #09 consomée par l'apply.
 * `intent` ∈ {step.run, doc.gen, deliver} — les lectures n'arrivent
 * jamais ici (refus explicite).
 */
export async function executeAtelierVoiceWrite(
  auth: AuthContext,
  intent: AtelierVoiceAction,
  params: Record<string, string>,
  deps: VoiceApplyDeps = {},
): Promise<string> {
  const scope = scopeOf(auth);
  const project = await resolveProject(auth, params.project);
  const run = deps.runStepFn ?? runStep;

  let spoken: string;
  if (intent === "atelier.step.run") {
    const step = (params.step ?? "").trim();
    if (!isStepKey(step)) {
      const known = PIPELINE_STEPS.join(", ");
      throw KernelError.invalidInput(`Étape inconnue « ${step.slice(0, 30)} » — attendues : ${known}.`);
    }
    const res = await run(auth.tenant.id, auth.principal.id, project.id, step as StepKey);
    if (res.step.state !== "done") {
      throw KernelError.unprocessable(`L'étape ${step} n'a pas abouti (${res.step.state}) : ${res.step.blockedReason ?? "raison non précisée"}.`);
    }
    spoken = `Étape ${step} de « ${project.name} » terminée — artefact : ${res.artifactRef ?? "aucun"}.`;
  } else if (intent === "atelier.doc.gen") {
    const docPath = (params.doc ?? "").trim();
    if (!docPath || !REGENERABLE_DOCS[docPath]) {
      throw KernelError.invalidInput(`Document non régénérable « ${docPath.slice(0, 60)} ».`);
    }
    const gen = REGENERABLE_DOCS[docPath];
    const produced = await gen.generate(project, scope);
    spoken = `Document « ${docPath} » de « ${project.name} » régénéré (version ${produced.version}).`;
  } else if (intent === "atelier.deliver") {
    const res = await run(auth.tenant.id, auth.principal.id, project.id, "deliver");
    if (res.step.state !== "done") {
      throw KernelError.unprocessable(`La livraison n'a pas abouti (${res.step.state}) : ${res.step.blockedReason ?? "raison non précisée"}.`);
    }
    spoken = `Livrable de « ${project.name} » préparé (${res.artifactRef ?? "bundle"}) — le push GitHub reste une action séparée sous #09.`;
  } else {
    throw KernelError.invalidInput(`${intent} est une lecture — pas d'exécution gouvernée.`);
  }

  // Fait mémoire `source=action` (T046) — jamais bloquant.
  const remember = deps.rememberFn ?? rememberActionFact;
  await remember(auth.tenant.id, auth.principal.id, `atelier.voice.${intent}`, spoken).catch(() => null);
  return spoken;
}

// --- Apply #09 (T046) : empreinte + consommation unique --------------------------

/**
 * Rejoue la garde d'approbation pour une intention vocale Atelier :
 * l'approbation `approved` est re-trouvée PAR EMPREINTE
 * (argsHash(intent, params) — le client fournit les params validés,
 * le serveur re-valide contre le catalogue), vérifiée par id, puis
 * CONSOMMÉE une seule fois avant l'effet.
 */
export async function applyAtelierVoiceProposal(
  auth: AuthContext,
  body: { missionId?: string; approvalId?: string; intent?: string; params?: Record<string, string> },
  deps: VoiceApplyDeps & { approvalStore?: ApprovalStore | null } = {},
): Promise<{ spoken: string; intent: string }> {
  const approvals = deps.approvalStore !== undefined ? deps.approvalStore : defaultApprovalStore();
  if (!approvals) throw KernelError.unavailable("Persistance des approbations indisponible.");

  const intent = body.intent ?? "";
  if (!isAtelierVoiceAction(intent) || !ATELIER_WRITE_ACTIONS.has(intent)) {
    throw KernelError.invalidInput(`Intention vocale Atelier inconnue ou en lecture : « ${intent.slice(0, 60)} ».`);
  }
  const missionId = body.missionId ?? "";
  const approvalId = body.approvalId ?? "";
  const params = body.params && typeof body.params === "object" ? body.params : {};
  if (!missionId || !approvalId) {
    throw KernelError.invalidInput("missionId et approvalId requis.");
  }

  const hash = argsHash(intent, params);
  const now = new Date();
  const valid = await approvals.findValidApproved(auth.tenant.id, missionId, intent, hash, now);
  if (!valid || valid.id !== approvalId) {
    throw KernelError.unprocessable(
      "Aucune approbation valide pour cette intention — la décision humaine #09 est requise.",
      { reason: "approval_required" },
    );
  }
  // L'approbation doit appartenir à la mission ET au bon outil (findValid
  // couvre l'empreinte ; on vérifie l'appartenance explicite par id).
  const owned = await approvals.getForTenant(approvalId, auth.tenant.id);
  if (!owned || owned.missionId !== missionId || owned.tool !== intent) {
    throw KernelError.unprocessable("Approbation incohérente avec la mission ou l'intention.", {
      reason: "approval_mismatch",
    });
  }
  const consumed = await approvals.consumeForExecution(approvalId, auth.tenant.id, now);
  if (!consumed) {
    throw KernelError.conflict("Approbation déjà consommée ou expirée — une nouvelle décision est requise.", {
      reason: "approval_consumed",
    });
  }

  const spoken = await executeAtelierVoiceWrite(auth, intent as AtelierVoiceAction, params, deps);
  return { spoken, intent };
}
