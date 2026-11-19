/**
 * specs/069 T006/T012 — la machine à états du pipeline Atelier.
 *
 * Invariants (data-model.md) :
 *   pending → running → done
 *   running → blocked (stale_step_at_restart ; #09 requis = phases ultérieures)
 *   blocked → running (reprise = décision humaine explicite via `runStep`)
 *   running → failed (erreur fatale, retry manuel borné)
 *   done = terminal pour l'étape ; stage projet = étape suivante ou 'delivered'.
 *
 * `runStep` est la SEULE porte d'entrée : transition atomique
 * (pending|blocked|failed → running), dispatch par clé, transition
 * terminale. Une étape sans implémentation est refusée AVANT toute
 * transition — jamais un `running` qui ne sait pas finir.
 *
 * `reconcileOnBoot` : tout `running` au démarrage est `blocked` avec
 * `stale_step_at_restart`. Jamais de rejeu automatique — la reprise est un
 * acte humain via `runStep` (US2 le rendra visible dans PipelinePanel).
 */
import { and, eq } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/lib/db";
import { prdProjectSteps } from "@/lib/db/schema";
import { KernelError } from "@/lib/kernel/errors";
import { rememberActionFact } from "@/lib/voice/memory-store";
import { STEP_BLOCK_REASON } from "./errors";
import { isStepKey, nextStepAfter, PIPELINE_STEPS, type StepKey, type StepState } from "./pipeline-steps";
import {
  getProjectRow,
  getStep,
  setProjectStage,
  transitionStep,
  type StepView,
} from "./store";
import {
  generateArchitecture,
  generateCdc,
  generatePlanning,
  generateTasksDoc,
  generateVerificationReport,
} from "./docs";
import { generateProjectFiles, type GenerateDeps } from "./generate";
import { prepareDeliverable, type DeliverDeps } from "./deliver";

export { PIPELINE_STEPS, isStepKey, nextStepAfter };
export type { StepKey, StepState };

/** Runner injectable : les tests branchent des faux générateurs sans Ollama. */
export interface StepDeps extends GenerateDeps {
  generateCdc?: typeof generateCdc;
  generatePlanning?: typeof generatePlanning;
  generateArchitecture?: typeof generateArchitecture;
  generateTasksDoc?: typeof generateTasksDoc;
  generateVerificationReport?: typeof generateVerificationReport;
  generateProjectFiles?: typeof generateProjectFiles;
  prepareDeliverable?: typeof prepareDeliverable;
}

const scopeOf = (ctx: RunContext) => ({ tenantId: ctx.tenantId, principalId: ctx.principalId });

const STEP_DISPATCH: Partial<Record<StepKey, (ctx: RunContext, deps: StepDeps) => Promise<string>>> = {
  specify: async (ctx, deps) => {
    const doc = await (deps.generateCdc ?? generateCdc)(ctx.project, scopeOf(ctx), deps);
    return doc.path;
  },
  plan: async (ctx, deps) => {
    const d = deps;
    const [planning, architecture] = await Promise.all([
      (d.generatePlanning ?? generatePlanning)(ctx.project, scopeOf(ctx), d),
      (d.generateArchitecture ?? generateArchitecture)(ctx.project, scopeOf(ctx), d),
    ]);
    return `${planning.path},${architecture.path}`;
  },
  tasks: async (ctx, deps) => {
    const doc = await (deps.generateTasksDoc ?? generateTasksDoc)(ctx.project, scopeOf(ctx), deps);
    return doc.path;
  },
  verify: async (ctx, deps) => {
    const doc = await (deps.generateVerificationReport ?? generateVerificationReport)(ctx.project, scopeOf(ctx), deps);
    return doc.path;
  },
  generate: async (ctx, deps) => {
    const gen = deps.generateProjectFiles ?? generateProjectFiles;
    return gen(ctx.project, scopeOf(ctx), deps);
  },
  deliver: async (ctx, deps) => {
    // Agrégation des checks de livraison — `delivered_at` n'est PAS posé
    // ici : il n'appartient qu'à l'apply #09 (`applyDeliverPush`).
    const prep = deps.prepareDeliverable ?? prepareDeliverable;
    return prep(ctx.project, scopeOf(ctx), deps as DeliverDeps);
  },
};

interface RunContext {
  tenantId: string;
  principalId: string;
  projectId: string;
  project: Awaited<ReturnType<typeof getProjectRow>>;
}

/**
 * Lance une étape. Ordre des gardes :
 *   1. projet visible (404 cross-tenant) ;
 *   2. clé valide (400) ;
 *   3. étape implémentée (422 `no_generator`) ;
 *   4. précédentes `done` (409 sinon) ;
 *   5. transition atomique pending|blocked|failed → running (409 si perdue) ;
 *   6. dispatch ; succès → done + artifact_ref + stage projet ; échec → failed
 *      avec `blocked_reason` borné (le message public, jamais la stack).
 */
export async function runStep(
  tenantId: string,
  principalId: string,
  projectId: string,
  key: string,
  deps: StepDeps = {},
): Promise<{ step: StepView; artifactRef: string | null }> {
  if (!isStepKey(key)) {
    throw KernelError.invalidInput(`Étape inconnue : « ${String(key).slice(0, 30)} ».`);
  }
  const project = await getProjectRow(tenantId, principalId, projectId);

  const handler = STEP_DISPATCH[key];
  if (!handler) {
    throw KernelError.unprocessable(
      `L'étape « ${key} » n'a pas de générateur implémenté (reste : ${PIPELINE_STEPS.filter((s) => !(s in STEP_DISPATCH)).join(", ") || "aucune"}).`,
      { step: key },
    );
  }

  // Les étapes sont ordonnées : une étape ne démarre que si toutes les
  // précédentes sont `done`. `blocked`/`failed` en amont bloquent aussi —
  // il faut les résoudre d'abord, dans l'ordre.
  const idx = PIPELINE_STEPS.indexOf(key);
  for (const prev of PIPELINE_STEPS.slice(0, idx)) {
    const s = await getStep(tenantId, principalId, projectId, prev);
    if (s && s.state !== "done") {
      throw KernelError.conflict(
        `L'étape « ${prev} » doit être terminée avant « ${key} » (état : ${s.state}).`,
        { step: key, blockingStep: prev, blockingState: s.state },
      );
    }
  }

  await transitionStep(tenantId, principalId, projectId, key, ["pending", "blocked", "failed"], {
    state: "running",
    startedAt: new Date(),
    finishedAt: null,
    blockedReason: null,
    incrementAttempts: true,
  });

  const ctx: RunContext = { tenantId, principalId, projectId, project };
  try {
    const artifactRef = await handler(ctx, deps);
    const done = await transitionStep(tenantId, principalId, projectId, key, ["running"], {
      state: "done",
      artifactRef: artifactRef ?? null,
      finishedAt: new Date(),
      blockedReason: null,
    });
    const next = nextStepAfter(key);
    await setProjectStage(tenantId, principalId, projectId, next ?? "delivered");
    // Mémoire 068 : fait d'action sur aboutissement avéré seulement.
    await rememberActionFact(tenantId, principalId, `atelier.step.${key}`, `étape ${key} terminée${artifactRef ? ` — ${artifactRef}` : ""}`);
    return { step: done, artifactRef: artifactRef ?? null };
  } catch (err) {
    const reason =
      err instanceof KernelError ? err.code : STEP_BLOCK_REASON.generationFailed;
    const publicMsg =
      err instanceof KernelError ? err.publicMessage : "La génération a échoué.";
    const failed = await transitionStep(tenantId, principalId, projectId, key, ["running"], {
      state: "failed",
      finishedAt: new Date(),
      blockedReason: `${reason}:${publicMsg}`.slice(0, 300),
    });
    return { step: failed, artifactRef: null };
  }
}

/**
 * Réconciliation au boot (T006/T020) : tout `running` est une étape morte
 * avec le processus — elle passe `blocked` + `stale_step_at_restart`, jamais
 * `pending` (rejouer serait un effet de bord non décidé) et jamais `failed`
 * (ce n'est pas une erreur métier, c'est un état à trancher humainement).
 * Idempotent : un second boot ne trouve plus de `running`.
 * Retourne le nombre d'étapes réconciliées (traçabilité, pas d'invention).
 */
export async function reconcileOnBoot(): Promise<number> {
  if (!isDatabaseConfigured()) return 0;
  try {
    const res = await getDb()
      .update(prdProjectSteps)
      .set({
        state: "blocked",
        blockedReason: STEP_BLOCK_REASON.staleAtRestart,
        finishedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(prdProjectSteps.state, "running")))
      .returning({ id: prdProjectSteps.id });
    return res.length;
  } catch {
    // La réconciliation ne doit JAMAIS empêcher le boot : base absente ou
    // table pas encore migrée → 0, tracé par le silence assumé du worker.
    return 0;
  }
}
