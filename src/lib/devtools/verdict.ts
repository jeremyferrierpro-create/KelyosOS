/**
 * Kelyos — verdict d'une exécution gouvernée (module **PUR**, aucune I/O, aucun LLM).
 *
 * Feature 020 (P055) · FR-002, FR-004, FR-017 · ADR-0001.
 *
 * Ce module interprète **le résultat persisté** d'une mission relue après exécution.
 * Il distingue cinq réalités **jamais confondues** :
 *
 *  - `success`            l'outil s'est exécuté pour de vrai ET son verdict lu dit
 *    « réussi » ;
 *  - `runtime-error`      l'outil s'est exécuté pour de vrai et a **échoué** (le code
 *    a levé, les tests sont rouges) : exécution réelle, pas un refus du gouvernail ;
 *  - `governed-refusal`   le noyau/a refusé et **persisté** un état terminal `failed`
 *    ou `cancelled` (dont `denied` : refus humain) ;
 *  - `awaiting-decision`  la mission est `awaiting_approval` : **rien n'a été exécuté**,
 *    le système attend une décision humaine. Ce n'est NI un succès NI un refus — c'est
 *    exactement l'interprétation que le client étroit rendait à tort en `rejected`
 *    (défaut mesuré T005, corrigé ici et verrouillé par test) ;
 *  - `incomplete`         état non terminal, ou terminal sans résultat reconnaissable :
 *    le shell **dit qu'il ne sait pas**, il n'invente aucun verdict.
 *
 * Règle absolue : aucun message serveur n'est adouci ni reformulé (`FR-017`) ; les
 * champs persistés (`code`, `message`, `durationMs`) sont transmis **tels quels**.
 */

/** Sous-ensemble structurel d'une mission relue — évite tout import serveur ici. */
export interface MissionLike {
  readonly id: string;
  readonly correlationId: string;
  /**
   * État **largement typé** volontairement : un état que le navigateur ne connaît
   * pas encore doit être rendu comme « non compris », jamais faire croire à un succès.
   */
  readonly state: string;
  readonly result: unknown;
  readonly error: { code: string; message: string } | null;
  readonly createdAt: string;
  readonly finishedAt: string | null;
}

export type VerdictKind =
  | "success"
  | "runtime-error"
  | "governed-refusal"
  | "awaiting-decision"
  | "incomplete";

export interface ToolVerdict {
  kind: VerdictKind;
  /** En-tête français rendu tel quel — jamais un euphémisme. */
  title: string;
  /** Lignes de sortie (résultat réel de l'outil, ou motif persisté). */
  lines: string[];
  /** Code d'erreur PERSISTÉ (refus gouverné) — jamais réinventé. */
  code?: string;
  /** Message PERSISTÉ — rendu à l'identique. */
  message?: string;
  /** Durée mesurée : celle que le noyau a écrite, sinon celle de la mission. */
  durationMs: number | null;
  missionId: string;
  correlationId?: string;
  /** Nom de l'outil réellement lu dans le résultat persisté (traçabilité). */
  tool?: string;
}

const TERMINAL_FAILURE_STATES = ["failed", "cancelled"] as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Le noyau persiste `{ audit: { tool, durationMs, … }, output: <retour d'outil> }`. */
interface Unwrapped {
  output: Record<string, unknown> | null;
  audit: Record<string, unknown> | null;
}

function unwrap(result: unknown): Unwrapped {
  const r = asRecord(result);
  if (!r) return { output: null, audit: null };
  const output = asRecord(r.output);
  const audit = asRecord(r.audit);
  // Deux formes persistées selon les chemins : enveloppe {audit,output} ou retour nu.
  return { output: output ?? (r.tool ? r : null), audit };
}

function durationOf(output: Record<string, unknown> | null, audit: Record<string, unknown> | null): number | null {
  return num(output?.durationMs) ?? num(audit?.durationMs);
}

/**
 * Complète un verdict : `missionId`/`correlationId` viennent TOUJOURS de la mission
 * relue, jamais d'une valeur inventée par l'appelant.
 */
function base(v: Omit<ToolVerdict, "missionId" | "correlationId">, m: MissionLike): ToolVerdict {
  return { ...v, missionId: m.id, correlationId: m.correlationId };
}

/**
 * Verdict de l'outil lui-même.
 *
 * Les outils qui **émettent** un champ `ok` (`code.execute`, `test.run`, `file.write`,
 * `code.analyze`) n'autorisent un succès que sur `ok === true` relu. Les outils de
 * constat (`system.info`, `project.analyze`) ne produisent pas de `ok` : leur résultat
 * n'est reconnu comme exécution réelle que s'il porte leur identité d'outil **et**
 * `real: true` — sinon le verdict est `incomplete`, jamais `success` par défaut.
 * Cette nuance est mesurée et verrouillée par test (`verdict.test.ts`).
 */
export function toolSaysSuccess(tool: string | null, output: Record<string, unknown>): "yes" | "no" | "unmarked" | "unknown" {
  if ("ok" in output) return output.ok === true ? "yes" : "no";
  if (typeof tool === "string" && output.real === true) return "unmarked";
  // Ni verdict `ok`, ni identité d'outil marquée « réelle » : le shell NE SE PRONONCE PAS.
  return "unknown";
}

/* ─────────────────────────── rendu par outil ─────────────────────────── */

function renderForTool(tool: string | null, output: Record<string, unknown>): string[] {
  switch (tool) {
    case "code.execute": {
      const lines: string[] = [];
      const consoleOut = str(output.output);
      lines.push(consoleOut ?? "(aucune sortie console)");
      const returned = output.result;
      if (returned !== undefined && returned !== null && returned !== "") {
        lines.push(`→ ${typeof returned === "string" ? returned : JSON.stringify(returned)}`);
      }
      return lines;
    }
    case "test.run": {
      const lines: string[] = [`résumé : ${str(output.summary) ?? "(non lu)"}`];
      const out = str(output.output);
      if (out) lines.push("…", out.split("\n").slice(-12).join("\n"));
      return lines;
    }
    case "file.write": {
      // Seuls les champs RÉELLEMENT relus sont affichés (FR-008 : rien d'inventé).
      return [
        `fichier : ${str(output.subpath) ?? "(non lu)"}`,
        `octets écrits : ${String(output.bytesWritten ?? "(non lu)")}`,
      ];
    }
    case "system.info": {
      return [
        `plateforme : ${str(output.platform) ?? "?"} · ${str(output.arch) ?? "?"}`,
        `node : ${str(output.nodeVersion) ?? "?"} · cpus : ${String(output.cpus ?? "?")}`,
        `mémoire : ${String(output.totalMemoryMb ?? "?")} Mo (libre ${String(output.freeMemoryMb ?? "?")} Mo)`,
        `uptime process : ${String(output.processUptimeSec ?? "?")} s`,
      ];
    }
    case "project.analyze": {
      const markers = asRecord(output.markers);
      const ext = asRecord(output.byExtension);
      const top = ext
        ? Object.entries(ext)
            .sort((a, b) => (b[1] as number) - (a[1] as number))
            .slice(0, 6)
            .map(([k, n]) => `${k}:${n}`)
            .join(" ")
        : "";
      return [
        `fichiers : ${String(output.fileCount ?? "?")} · répertoires : ${String(output.dirCount ?? "?")}`,
        `volume : ${String(output.totalBytes ?? "?")} octets`,
        `marqueurs : ${markers ? Object.entries(markers).filter(([, v]) => v === true).map(([k]) => k).join(" ") || "(aucun)" : "?"}`,
        top ? `extensions : ${top}` : "",
        output.truncated === true ? "analyse TRONQUÉE (maxEntries atteint)" : "",
      ].filter(Boolean);
    }
    case "code.analyze": {
      const analysis = str(output.analysis) ?? "imports";
      const lines = [`analyse : ${analysis} · cible : ${str(output.target) ?? "?"}`];
      if (analysis === "imports") lines.push(`fichiers analysés : ${String(output.filesAnalyzed ?? "?")}`);
      if (analysis === "structure") lines.push(`fichiers : ${String(output.totalFiles ?? "?")}`);
      return lines;
    }
    default:
      return [JSON.stringify(output, null, 2)];
  }
}

/** Ce que le shell relit du résultat persisté, champ par champ (aucune invention). */
export interface PersistedReading {
  tool: string | null;
  output: Record<string, unknown> | null;
  audit: Record<string, unknown> | null;
  durationMs: number | null;
}

/**
 * Lecture **partagée** du résultat persisté : le store (`interpretCodeResult`, LOT 22)
 * et le shell (verdicts) extraient ainsi les mêmes champs, depuis le même code — il ne
 * peut donc plus y avoir deux arithmétiques de verdict divergentes (T020).
 */
export function readPersisted(result: unknown): PersistedReading {
  const { output, audit } = unwrap(result);
  return {
    tool: str(output?.tool) ?? str(audit?.tool) ?? null,
    output,
    audit,
    durationMs: durationOf(output, audit),
  };
}

/* ─────────────────────────── interprétation ─────────────────────────── */

/**
 * Interprète la mission **telle qu'elle est persistée**. Aucune I/O, aucun appel :
 * l'appelant fournit la relecture (`readGovernedMission`).
 */
export function interpretToolResult(m: MissionLike): ToolVerdict {
  // 1) Attente de décision humaine — jamais un refus, jamais un succès (US3.1).
  if (m.state === "awaiting_approval") {
    return base(
      {
        kind: "awaiting-decision",
        title: "En attente de ta décision humaine — aucun octet écrit",
        lines: [
          "La garde d'écriture à risque (#09) a bloqué l'outil : il n'a PAS été appelé.",
          "Une demande d'approbation est persistée. Décide, puis relance la commande.",
        ],
        durationMs: null,
      },
      m,
    );
  }

  // 2) Échec / annulation PERSISTÉS = refus gouverné (dont le refus humain `denied`).
  if ((TERMINAL_FAILURE_STATES as readonly string[]).includes(m.state)) {
    const code = m.error?.code ?? m.state;
    const message = m.error?.message ?? "Échec gouverné sans détail persisté.";
    return base(
      {
        kind: "governed-refusal",
        title: code === "denied" ? "Refusé par décision humaine" : `Mission gouvernée : ${m.state}`,
        lines: [`code : ${code}`, `message : ${message}`, "_Aucun résultat simulé n'est substitué._"],
        code,
        message,
        durationMs: null,
      },
      m,
    );
  }

  // 3) État non terminal (ou inconnu du client) : on dit qu'on ne sait pas.
  if (m.state !== "completed") {
    return base(
      {
        kind: "incomplete",
        title: `Mission gouvernée en état « ${m.state} »`,
        lines: ["Résultat non disponible : la mission n'est pas terminée.", "_Aucune valeur n'est inventée._"],
        durationMs: null,
      },
      m,
    );
  }

  const p = readPersisted(m.result);
  const { output } = p;
  if (!output) {
    return base(
      {
        kind: "incomplete",
        title: "Mission `completed` sans résultat persisté reconnaissable",
        lines: ["La mission est terminée mais sa relecture ne contient aucun résultat d'outil.", "_Aucun succès affirmé._"],
        durationMs: p.durationMs,
      },
      m,
    );
  }

  const tool = p.tool;
  const durationMs = p.durationMs;
  const said = toolSaysSuccess(tool, output);

  if (said === "unknown") {
    return base(
      {
        kind: "incomplete",
        title: "Résultat persisté non reconnaissable",
        lines: [
          "La relecture ne porte ni verdict `ok` de l'outil, ni identité d'outil marquée réelle.",
          "_Aucun succès n'est affirmé sur une forme inconnue._",
        ],
        durationMs,
      },
      m,
    );
  }

  if (said === "no") {
    // Exécution RÉELLE ayant échoué (code levé, tests rouges) — distinct d'un refus du gouvernail.
    const err = str(output.error) ?? str(output.summary) ?? "L'outil a renvoyé un verdict négatif.";
    return base(
      {
        kind: "runtime-error",
        title: `Erreur d'exécution réelle (${tool ?? "outil"})`,
        lines: [...renderForTool(tool, output), "✗ " + err],
        message: err,
        durationMs,
        tool: tool ?? undefined,
      },
      m,
    );
  }

  if (said === "unmarked") {
    // Outil de constat sans champ `ok` : identité + marqueur `real` relus = exécution réelle.
    return base(
      {
        kind: "success",
        title: `Exécution réelle (${tool}) — relu de la mission persistée`,
        lines: renderForTool(tool, output),
        durationMs,
        tool: tool ?? undefined,
      },
      m,
    );
  }

  return base(
    {
      kind: "success",
      title: `Succès réel (${tool ?? "outil"}) — ok relu`,
      lines: renderForTool(tool, output),
      durationMs,
      tool: tool ?? undefined,
    },
    m,
  );
}

/** Le verdict autorise-t-il à dire « terminé avec succès » ? Une seule réponse : `success`. */
export function isSuccessVerdict(v: ToolVerdict): boolean {
  return v.kind === "success";
}

/** Le verdict attend-il une décision humaine ? (pilote la surface d'approbation) */
export function needsHumanDecision(v: ToolVerdict): boolean {
  return v.kind === "awaiting-decision";
}
