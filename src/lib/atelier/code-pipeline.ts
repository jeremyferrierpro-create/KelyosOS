/**
 * specs/081 — orchestrateur du code multi-étapes.
 *
 * `runCodePipeline` enchaîne les 6 familles de `CODE_STAGE_DEFS`
 * dans l'ordre strict. Chaque famille est une sous-étape
 * `generate.<clé>` de `prd_project_steps` :
 *
 *   ensureSubStep (idempotent) → skip si `done`
 *   → transition atomique pending|blocked|failed → running
 *   → budget vérifié AVANT émission (fichiers, tailles, appels LLM)
 *   → émission + persistance fichier par fichier (upserts idempotents)
 *   → transition → done avec artifactRef `files:N[,docs:M]`
 *   → échec : transition → failed + blocked_reason nommant la famille,
 *     puis propagation — l'étape `generate` canonique échoue avec elle.
 *
 * Reprise (FR-002) : re-run de `generate` = les familles `done` sont
 * sautées, la famille en échec repart à zéro. Jamais de rejeu d'une
 * famille `done`, jamais de transaction géante.
 */
import { KernelError } from "@/lib/kernel/errors";
import { createOllamaProvider, type OllamaProvider } from "@/lib/planner/providers/ollama";
import { STEP_BLOCK_REASON } from "./errors";
import { briefSchema } from "./brief";
import { upsertDoc, upsertFile, ensureSubStep, transitionSubStep } from "./store";
import { budgetForStage, budgetViolations, type CodeStageKey } from "./code-budget";
import {
  CODE_STAGE_DEFS,
  subStepKey,
  type CodeStageContext,
  type StageResult,
} from "./code-stages";
import type { GenerateDeps } from "./generate";
import type { ScaffoldFile } from "./scaffold";

export interface CodePipelineDeps extends GenerateDeps {
  upsertFile?: typeof upsertFile;
  upsertDocFn?: typeof upsertDoc;
  ensureSubStep?: typeof ensureSubStep;
  transitionSubStep?: typeof transitionSubStep;
}

export interface CodePipelineResult {
  filesWritten: number;
  docsWritten: number;
  stages: StageResult[];
}

interface ProjectLike {
  id: string;
  name: string;
  slug: string;
  brief: unknown;
}

interface Scope {
  tenantId: string;
  principalId: string;
}

const SUBSTEP_FROM = ["pending", "blocked", "failed"] as const;

/** Enveloppe provider : compte les appels et refuse au-delà du budget LLM. */
function countingProvider(base: OllamaProvider, maxCalls: number): OllamaProvider {
  let calls = 0;
  const guard = () => {
    calls += 1;
    if (calls > maxCalls) {
      throw KernelError.unprocessable(
        `Budget LLM de la famille dépassé (${maxCalls} appel(s) max).`,
        { reason: STEP_BLOCK_REASON.generationFailed },
      );
    }
  };
  return {
    generateJson: async (messages, opts) => {
      guard();
      return base.generateJson(messages, opts);
    },
    generateText: async (messages, opts) => {
      guard();
      return base.generateText(messages, opts);
    },
    embed: (texts, opts) => base.embed(texts, opts),
    ...(base.streamText ? { streamText: base.streamText.bind(base) } : {}),
  };
}

function providerFor(deps: CodePipelineDeps, budgetCalls: number): OllamaProvider {
  const base = deps.provider ?? createOllamaProvider({ config: deps.config });
  // Toujours enveloppé : une famille à 0 appel LLM refuse le 1er appel.
  return countingProvider(base, budgetCalls);
}

/** Vérifie le budget sur la sortie AVANT toute écriture. Exporté pour les tests. */
export function assertEmitWithinBudget(
  stage: CodeStageKey,
  files: ScaffoldFile[],
  docs: number,
): void {
  const b = budgetForStage(stage);
  const violations = budgetViolations(stage);
  if (violations.length > 0) {
    throw KernelError.unprocessable(`Budget de famille « ${stage} » invalide : ${violations.join(", ")}.`, {
      reason: STEP_BLOCK_REASON.generationFailed,
    });
  }
  if (files.length + docs > b.maxFiles) {
    throw KernelError.unprocessable(
      `Budget fichiers de « ${stage} » dépassé : ${files.length + docs} > ${b.maxFiles}.`,
      { reason: STEP_BLOCK_REASON.tooManyFiles },
    );
  }
  for (const f of files) {
    if (f.content.length > b.maxFileChars) {
      throw KernelError.unprocessable(
        `Fichier trop long pour « ${stage} » : ${f.path} (${f.content.length} > ${b.maxFileChars}).`,
        { reason: STEP_BLOCK_REASON.outputRejected },
      );
    }
  }
}

/** Timeout de famille : l'émission ne peut pas dépasser budget.timeoutMs. */
async function withStageTimeout<T>(stage: CodeStageKey, ms: number, work: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              KernelError.unprocessable(`Sous-étape « ${stage} » expirée (${ms} ms).`, {
                reason: STEP_BLOCK_REASON.generationFailed,
              }),
            ),
          ms,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Corps de l'étape `generate` : 6 familles ordonnées, chacune soldée
 * dans `prd_project_steps` avant la suivante. Retourne le décompte
 * pour `artifact_ref` de l'étape canonique.
 */
export async function runCodePipeline(
  project: ProjectLike,
  scope: Scope,
  deps: CodePipelineDeps = {},
): Promise<CodePipelineResult> {
  const ensure = deps.ensureSubStep ?? ensureSubStep;
  const transit = deps.transitionSubStep ?? transitionSubStep;
  const putFile = deps.upsertFile ?? upsertFile;
  const putDoc = deps.upsertDocFn ?? upsertDoc;

  const brief = briefSchema.parse(project.brief);
  const at = (deps.now ?? (() => new Date()))().toISOString();
  const results: StageResult[] = [];
  let filesWritten = 0;
  let docsWritten = 0;

  for (const def of CODE_STAGE_DEFS) {
    const key = def.key;
    const subKey = subStepKey(key);
    const budget = budgetForStage(key);

    // 1. Ligne d'état — idempotente, jamais d'insert en double.
    const sub = await ensure(scope.tenantId, scope.principalId, project.id, subKey);

    // 2. Reprise : une famille soldée est conservée telle quelle.
    if (sub.state === "done") {
      results.push({
        stage: key,
        subStepKey: subKey,
        state: "skipped",
        files: 0,
        artifactRef: sub.artifactRef,
      });
      continue;
    }

    // 3. Transition atomique — un `running` concurrent est refusé par la base.
    await transit(scope.tenantId, scope.principalId, project.id, subKey, [...SUBSTEP_FROM], {
      state: "running",
      startedAt: new Date(),
      finishedAt: null,
      blockedReason: null,
      incrementAttempts: true,
    });

    try {
      // 4. Émission bornée : provider compté, timeout de famille.
      const stageDeps: CodePipelineDeps = {
        ...deps,
        provider: providerFor(deps, budget.maxLlmCalls),
      };
      const ctx: CodeStageContext = {
        project,
        scope,
        brief,
        at,
        deps: stageDeps,
        results,
      };
      const emit = await withStageTimeout(key, budget.timeoutMs, () => def.emit(ctx));

      // 5. Budget sur la SORTIE, avant toute écriture.
      assertEmitWithinBudget(key, emit.files, emit.docs.length);

      // 6. Persistance séquentielle et idempotente.
      for (const d of emit.docs) {
        await putDoc(scope.tenantId, scope.principalId, project.id, d);
        docsWritten += 1;
      }
      for (const f of emit.files) {
        await putFile(scope.tenantId, scope.principalId, project.id, {
          path: f.path,
          lang: f.lang,
          content: f.content,
          generatedBy: f.generatedBy,
        });
        filesWritten += 1;
      }

      const artifactRef = `files:${emit.files.length}${emit.docs.length ? `,docs:${emit.docs.length}` : ""}`;
      await transit(scope.tenantId, scope.principalId, project.id, subKey, ["running"], {
        state: "done",
        artifactRef,
        finishedAt: new Date(),
        blockedReason: null,
      });
      results.push({ stage: key, subStepKey: subKey, state: "done", files: emit.files.length, artifactRef });
    } catch (err) {
      const reason = err instanceof KernelError ? err.code : STEP_BLOCK_REASON.generationFailed;
      const publicMsg = err instanceof KernelError ? err.publicMessage : "La génération a échoué.";
      await transit(scope.tenantId, scope.principalId, project.id, subKey, ["running"], {
        state: "failed",
        finishedAt: new Date(),
        blockedReason: `${reason}:${publicMsg}`.slice(0, 300),
      });
      throw err;
    }
  }

  return { filesWritten, docsWritten, stages: results };
}
