/**
 * Fraîcheur des limitations du catalogue — module PUR (feature 041, FR-005).
 *
 * Pourquoi ce module existe : `evidence.test.ts` (feature 017) vérifie que chaque preuve
 * DÉSIGNE un artefact réel. Rien ne vérifiait que ce que le catalogue raconte dans ses
 * `limitations` reste VRAI dans le temps. Huit lignes affirmaient encore le 03/11/2026
 * qu'une feature était « non committée (arbre de travail) » alors que la consolidation
 * `35635f6` du 31/10/2026 l'a suivie par git — une phrase devenue fausse, en silence.
 *
 * PURETÉ : aucune lecture de fichier, aucun `process`, aucun réseau, aucun `git`.
 * L'appelant injecte le résolveur `feature → nombre de fichiers suivis` (côté test : le vrai
 * `git ls-files`). C'est le même patron que `evidence-index.ts` : la règle est vérifiable sur
 * des index synthétiques ET partagée entre le garde et le rapport d'audit.
 *
 * Le périmètre est VOLONTAIREMENT étroit (D-1) : trois marqueurs d'état de dépôt, rien d'autre.
 * Élargir le motif aurait fait rougir la garde sur de la prose technique honnête.
 */
import type { EngineEntry } from "./types";

/* ── Marqueurs ─────────────────────────────────────────────────────────────────── */

/**
 * Un énoncé de limitation peut affirmer trois choses vérifiables sur le dépôt :
 * - `"committed"` : le travail ne serait **pas committé** ;
 * - `"worktree"` : il serait encore **dans l'arbre de travail** ;
 * - `"pushed"` : il ne serait **pas poussé**.
 *
 * `pushed` est traité à part : le principe VII du projet interdit tout push sans demande
 * explicite, donc « non poussé » est une affirmation **vraie par construction** et ne devient
 * jamais périmée. La relever aurait fait de la garde une machine à réécrire la gouvernance.
 */
const MARKERS: ReadonlyArray<{ kind: "committed" | "worktree" | "pushed"; re: RegExp }> = [
  { kind: "committed", re: /non\s+commit(?:ée|e|és|es|é)?/i },
  { kind: "committed", re: /\buncommitted\b/i },
  { kind: "worktree", re: /arbre de travail/i },
  { kind: "pushed", re: /non\s+pouss(?:ée|e|é|és|es)?/i },
  { kind: "pushed", re: /jamais pouss/i },
];

/** Ce que l'on peut citer pour qu'une allégation de committment soit vérifiable. */
const OBJECT_RE = /(?:Feature|feature|specs?\/)\s*(\d{3})/g;

/* ── Formes ────────────────────────────────────────────────────────────────────── */

export interface CommitClaim {
  engineId: string;
  legacyNumber: number | null;
  /** Quel état de dépôt la phrase affirme (ou nie). */
  kind: "committed" | "worktree" | "pushed";
  /** `Feature NNN` / `specs/NNN` cités — vide = rien à vérifier contre git. */
  objects: string[];
  /** La limitation telle qu'écrite dans le catalogue. */
  phrase: string;
}

export interface FreshnessViolation {
  claim: CommitClaim;
  /**
   * - `"stale"` : le dépôt **dément** la phrase (l'objet cité est suivi par git alors que
   *   la limitation dit qu'il n'est pas committé) ;
   * - `"unverifiable"` : la phrase affirme un état de dépôt **sans nommer d'objet** — elle ne
   *   peut pas être mesurée, donc elle ne peut pas être tenue pour vraie (FR-003).
   */
  reason: "stale" | "unverifiable";
  /** Fichiers suivis trouvés pour l'objet cité (0 pour `"unverifiable"`). */
  trackedFiles: number;
}

/** Ce que l'appelant sait du dépôt : combien de fichiers git SUIT pour un objet cité. */
export type TrackedResolver = (object: string) => number;

/* ── Extraction ────────────────────────────────────────────────────────────────── */

/** Toutes les affirmations d'état de dépôt portées par les limitations du catalogue. */
export function extractCommitClaims(engines: readonly EngineEntry[]): CommitClaim[] {
  const out: CommitClaim[] = [];
  for (const e of engines) {
    for (const phrase of e.limitations) {
      for (const { kind, re } of MARKERS) {
        if (!re.test(phrase)) continue;
        const objects = [...phrase.matchAll(OBJECT_RE)].map((m) => m[1]);
        out.push({
          engineId: e.id,
          legacyNumber: e.legacyNumber,
          kind,
          objects: [...new Set(objects)].sort(),
          phrase,
        });
      }
    }
  }
  return out;
}

/* ── Verdict ───────────────────────────────────────────────────────────────────── */

/**
 * Les affirmations que le dépôt dément, et celles qu'il ne peut pas vérifier.
 * Une affirmation « non poussée » n'entre JAMAIS dans la liste (FR-002).
 */
export function findStaleClaims(
  claims: readonly CommitClaim[],
  resolveTracked: TrackedResolver,
): FreshnessViolation[] {
  const out: FreshnessViolation[] = [];
  for (const claim of claims) {
    if (claim.kind === "pushed") continue;
    if (claim.objects.length === 0) {
      out.push({ claim, reason: "unverifiable", trackedFiles: 0 });
      continue;
    }
    for (const object of claim.objects) {
      const tracked = resolveTracked(object);
      if (tracked > 0) out.push({ claim, reason: "stale", trackedFiles: tracked });
    }
  }
  return out;
}

/** Forme lisible d'une violation — le garde ÉCHOUE en nommant, jamais en comptant seul. */
export function formatViolation(v: FreshnessViolation): string {
  const c = v.claim;
  const obj = c.objects.length > 0 ? `objet ${c.objects.join(", ")}` : "AUCUN objet nommé";
  return (
    `#${c.legacyNumber ?? "-"} ${c.engineId} · ${v.reason} (${c.kind} : ${obj}` +
    (v.reason === "stale" ? `, ${v.trackedFiles} fichier(s) suivis par git` : "") +
    `) — « ${c.phrase.slice(0, 120)}${c.phrase.length > 120 ? "…" : ""} »`
  );
}
