/**
 * KelyOS — gates AIDF sur les productions web (specs/065 phase 3,
 * FR-010 / T203).
 *
 * Un artefact « production web » généré par KelyOS (workspace projet de
 * la suite dev, specs/062) ne peut être déclaré livré que si les gates
 * AIDF applicables passent — jamais de « done » sans preuve. Ce module
 * rend le verdict HONNÊTE :
 *
 *  - workspace SANS `.aidf/` → `not_applicable` explicite (un workspace
 *    non gouverné n'a pas de gates AIDF — on ne prétend pas qu'elles
 *    passent) ;
 *  - workspace AVEC `.aidf/` → `aidf validate --phase <courante>
 *    --kind exit` réellement exécuté (execFile borné, sans shell),
 *    code de sortie rapporté tel quel ;
 *  - sondes statiques (package.json/tsconfig) rapportées `declared`,
 *    JAMAIS exécutées implicitement (lint/tests d'un workspace tiers
 *    restent des actes séparés, pas un effet de bord d'une lecture).
 */
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const GATE_TIMEOUT_MS = 60_000;

export type AidfGateStatus = "pass" | "fail" | "not_applicable" | "declared" | "error";

export interface AidfGate {
  gate: string;
  status: AidfGateStatus;
  detail: string;
}

export interface AidfGatesReport {
  governed: boolean;
  projectRoot: string;
  currentPhase: string | null;
  gates: AidfGate[];
  /** true seulement si TOUS les gates applicables passent — jamais sinon. */
  deliverable: boolean;
}

function readJsonSafe<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

/** Sonde statique : le manifeste déclare-t-il le gate ? (jamais exécuté ici) */
function declaredScript(root: string, script: string): AidfGate {
  const pkg = readJsonSafe<{ scripts?: Record<string, string> }>(path.join(root, "package.json"));
  const has = !!pkg?.scripts?.[script];
  return {
    gate: `script:${script}`,
    status: has ? "declared" : "not_applicable",
    detail: has ? `package.json déclare « ${script} » — exécution non faite par ce rapport` : "aucun script correspondant",
  };
}

/**
 * Évalue les gates AIDF d'un workspace projet. `root` = racine résolue
 * (déjà bornée par resolveProjectRoot côté appelant).
 */
export async function reportAidfGates(root: string): Promise<AidfGatesReport> {
  const aidfDir = path.join(root, ".aidf");
  const governed = existsSync(path.join(aidfDir, "bin", "aidf.mjs"));
  const gates: AidfGate[] = [];

  // Sondes statiques — rapportées telles quelles, jamais jouées.
  gates.push(declaredScript(root, "lint"));
  gates.push(declaredScript(root, "test"));
  gates.push({
    gate: "types:tsconfig",
    status: existsSync(path.join(root, "tsconfig.json")) ? "declared" : "not_applicable",
    detail: existsSync(path.join(root, "tsconfig.json")) ? "tsconfig.json présent — tsc non exécuté par ce rapport" : "pas de tsconfig.json",
  });

  if (!governed) {
    gates.push({
      gate: "aidf-validate",
      status: "not_applicable",
      detail: "workspace sans .aidf/ — aucun gate AIDF applicable (statut honnête, pas de vert par défaut)",
    });
    return { governed: false, projectRoot: root, currentPhase: null, gates, deliverable: false };
  }

  const workflow = readJsonSafe<{ currentPhase?: string }>(path.join(aidfDir, "state", "workflow.json"));
  const phase = typeof workflow?.currentPhase === "string" ? workflow.currentPhase : "implementation";
  const cli = path.join(aidfDir, "bin", "aidf.mjs");

  try {
    const { stdout } = await execFileAsync(
      process.execPath,
      [cli, "validate", "--phase", phase, "--kind", "exit", "--allow-exec"],
      { cwd: root, timeout: GATE_TIMEOUT_MS, maxBuffer: 1024 * 512, windowsHide: true },
    );
    gates.push({
      gate: "aidf-validate",
      status: "pass",
      detail: `validate --phase ${phase} --kind exit → exit 0${stdout.trim() ? ` (${stdout.trim().slice(0, 160)})` : ""}`,
    });
  } catch (e) {
    const err = e as { code?: number | string; killed?: boolean; stdout?: string; stderr?: string; message?: string };
    const tail = [err.stdout, err.stderr, err.message].filter(Boolean).join(" ").trim().slice(0, 300);
    gates.push({
      gate: "aidf-validate",
      status: err.killed ? "error" : "fail",
      detail: `validate --phase ${phase} --kind exit → ${err.killed ? "timeout" : `exit ${err.code}`} ${tail}`,
    });
  }

  const blocking = gates.filter((g) => g.status === "fail" || g.status === "error");
  const applicablePass = gates.every((g) => g.status === "pass" || g.status === "declared" || g.status === "not_applicable");
  return {
    governed: true,
    projectRoot: root,
    currentPhase: phase,
    gates,
    // Livré = gate AIDF passé ET aucune sonde en échec. Les `declared`
    // ne bloquent pas (elles signalent des gates non joués, honnêtement).
    deliverable: blocking.length === 0 && applicablePass && gates.some((g) => g.gate === "aidf-validate" && g.status === "pass"),
  };
}
