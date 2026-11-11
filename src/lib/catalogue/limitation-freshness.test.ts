/**
 * GARDE D'INVARIANT — fraîcheur des limitations du catalogue (feature 041, FR-004).
 *
 * Écrit AVANT la correction des huit phrases périmées, et sa rougeur est jouée
 * (`log/v5-guard-freshness-rouge.log`) : la garde n'a pas été écrite pour trouver le dépôt
 * propre, elle a été trouvée rouge par le dépôt tel qu'il était.
 *
 * Ce que la garde refuse :
 * - une limitation qui affirme « non committé » alors que git SUIT l'objet cité (`stale`) ;
 * - une limitation qui affirme un état de dépôt **sans nommer d'objet** (`unverifiable`) —
 *   on ne peut pas être périmé « en général » (FR-003).
 *
 * Ce qu'elle ne refuse PAS : « non poussé ». Le principe VII interdit tout push sans demande
 * explicite, donc cette affirmation est vraie par construction ; la relever aurait mis la garde
 * en contradiction avec la gouvernance du dépôt (FR-002).
 *
 * Le cinquième test appelle le **vrai** `git` : un état de committment est un fait du dépôt, pas
 * une opinion que l'on peut simuler. Les quatre premiers injectent un faux résolveur, pour que
 * les deux verdicts — et l'exclusion de `pushed` — soient démontrés même quand le dépôt est propre.
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ENGINES } from "./engines";
import type { EngineEntry } from "./types";
import { extractCommitClaims, findStaleClaims, formatViolation } from "./limitation-freshness";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** Ce que git SUIT réellement comme fichiers pour un dossier `specs/NNN-*`. */
function trackedInGit(object: string): number {
  const out = execFileSync("git", ["ls-files", `specs/${object}-*`], {
    cwd: ROOT,
    encoding: "utf8",
  });
  return out.trim().split(/\r?\n/).filter(Boolean).length;
}

function fakeEngine(id: string, limitations: string[]): EngineEntry {
  return {
    id,
    legacyNumber: null,
    name: id,
    version: "0.0",
    description: "entrée de test",
    family: "A-KERNEL",
    domain: "test",
    responsibilities: [],
    inputContract: { schema: "In", description: "test" },
    outputContract: { schema: "Out", description: "test" },
    dependencies: [],
    skillRefs: [],
    toolRefs: [],
    permissions: [],
    executionMode: "server",
    resourceRequirements: [],
    errorContract: [],
    evidence: [],
    implementationStatus: "PLANNED",
    validationStatus: "NOT_PROVEN",
    limitations,
  };
}

const NOTHING_TRACKED: () => number = () => 0;

describe("fraîcheur des limitations du catalogue", () => {
  it("un objet que git ne suit pas rend la limitation exacte — rien n'est relevé", () => {
    const claims = extractCommitClaims([
      fakeEngine("moteur-a", ["Feature 099 **non committée** (arbre de travail)."]),
    ]);
    expect(claims).toHaveLength(2); // `committed` ET `worktree` : deux marqueurs, une même phrase
    expect(findStaleClaims(claims, NOTHING_TRACKED)).toEqual([]);
  });

  it("un objet que git suit rend la limitation périmée, et le verdict la NOMME", () => {
    const claims = extractCommitClaims([
      fakeEngine("moteur-a", ["Feature 099 **non committée** (arbre de travail)."]),
    ]);
    const stale = findStaleClaims(claims, () => 5);
    expect(stale.length).toBeGreaterThan(0);
    for (const v of stale) {
      expect(v.reason).toBe("stale");
      expect(v.trackedFiles).toBe(5);
      expect(v.claim.engineId).toBe("moteur-a");
      expect(v.claim.objects).toEqual(["099"]);
    }
    // Le message échoue en nommant moteur, objet et phrase — pas en alignant un compteur.
    expect(formatViolation(stale[0])).toContain("moteur-a");
    expect(formatViolation(stale[0])).toContain("objet 099");
  });

  it("« non poussé » n'est JAMAIS relevé : c'est le principe VII, pas une phrase périmée", () => {
    const claims = extractCommitClaims([
      // git suit 012 : la partie « non committée » est fausse, la partie « non poussée » est vraie.
      fakeEngine("moteur-b", ["Feature 012 non committée, et jamais poussée."]),
      fakeEngine("moteur-c", ["Unité 044 écrite, jamais poussée (principe VII)."]),
    ]);
    // Les deux moteurs portent bien une affirmation de push surveillable…
    expect(claims.filter((c) => c.kind === "pushed").map((c) => c.engineId).sort()).toEqual([
      "moteur-b",
      "moteur-c",
    ]);
    // …et une seule est relevée : celle qui dit aussi « non committée » là où git suit le dossier.
    const violations = findStaleClaims(claims, (o) => (o === "012" ? 5 : 0));
    expect(violations.map((v) => v.claim.engineId)).toEqual(["moteur-b"]);
    expect(violations.every((v) => v.claim.kind !== "pushed")).toBe(true);
  });

  it("une allégation d'état de dépôt sans objet nommé est refusée : elle est invérifiable", () => {
    const claims = extractCommitClaims([
      fakeEngine("moteur-d", ["Le code est encore dans l'arbre de travail, sans précision."]),
    ]);
    expect(claims).toHaveLength(1);
    expect(claims[0].objects).toEqual([]);
    const violations = findStaleClaims(claims, NOTHING_TRACKED);
    expect(violations).toHaveLength(1);
    expect(violations[0].reason).toBe("unverifiable");
  });

  it("le catalogue réel ne porte AUCUNE limitation périmée (SC-001, git réel)", () => {
    const claims = extractCommitClaims(ENGINES);
    // Toute affirmation extraite du catalogue doit être vérifiable : donc nommer un objet.
    const unanchored = claims.filter((c) => c.objects.length === 0);
    expect(
      unanchored.map((c) => `${c.engineId} : ${c.phrase.slice(0, 80)}`),
      "affirmations d'état de dépôt sans objet nommé",
    ).toEqual([]);

    const cache = new Map<string, number>();
    const violations = findStaleClaims(claims, (o) => {
      const n = cache.get(o) ?? trackedInGit(o);
      cache.set(o, n);
      return n;
    });
    expect(
      violations.map(formatViolation),
      `limitations périmées dans src/lib/catalogue/engines.ts :\n${violations.map(formatViolation).join("\n")}`,
    ).toEqual([]);
    // Le garde ne tourne pas à vide : il y a bien des affirmations de committment à surveiller.
    expect(claims.length).toBeGreaterThan(0);
  });

  it("le catalogue réel ancre chaque affirmation de committment sur un objet mesurable", () => {
    const claims = extractCommitClaims(ENGINES);
    // Mesure, pas décorations : le nombre d'affirmations surveillées est consigné dans le rapport
    // d'audit, et la garde refuse celles qui ne désignent rien (FR-003).
    expect(claims.length).toBeGreaterThan(0);
    const unanchored = claims.filter((c) => c.objects.length === 0 && c.kind !== "pushed");
    expect(
      unanchored.map((c) => `${c.engineId} : ${c.phrase.slice(0, 80)}`),
      "affirmations « non committé / arbre de travail » sans objet nommé",
    ).toEqual([]);
  });

  it("un chemin de test : la même phrase, corrigée, ne rougit plus", () => {
    const avant = extractCommitClaims([
      fakeEngine("moteur-a", ["Feature 099 **non committée** (arbre de travail)."]),
    ]);
    const apres = extractCommitClaims([
      fakeEngine("moteur-a", [
        "Feature 099 **committée** par la consolidation `35635f6` (31/10/2026), **non poussée** (principe VII).",
      ]),
    ]);
    expect(findStaleClaims(avant, () => 5).length).toBeGreaterThan(0);
    expect(findStaleClaims(apres, () => 5)).toEqual([]);
  });
});
