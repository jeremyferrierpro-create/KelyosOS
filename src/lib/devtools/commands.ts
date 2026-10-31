/**
 * Kelyos — grammaire du shell de développement (module **PUR**, aucune I/O, aucun LLM).
 *
 * Feature 020 (P055) · FR-001, FR-009, FR-010, FR-014.
 *
 * Ce module est le **seul** endroit où une ligne de commande du terminal devient une
 * invocation d'outil du noyau. Il garantit trois choses par construction :
 *
 *  1. **Annonce ⇒ outil enregistré** : une commande qui promet un outil ne peut
 *     promettre que ce que le registre gouverné possède. La table `SHELL_COMMANDS`
 *     est comparée à `buildDefaultRegistry()` par un test
 *     (`commands.announcement.test.ts`, T019) — pas par une promesse.
 *  2. **Refus avant mission** : `{ kind: "refusal" }` est produit **avant** tout appel
 *     réseau ; aucune mission n'est créée pour une commande mal formée (US1.2).
 *  3. **Aucune simulation** : un outil que le noyau n'a pas (Python gouverné) est
 *     `blocked`, jamais déguisé en succès ni exécuté dans une fausse voie gouvernée.
 *
 * Les arguments produits respectent **exactement** les schémas serveur (`.strict()` :
 * toute clé supplémentaire serait rejetée par le noyau).
 */
import { BOUNDS, checkInt, checkRelativePath, checkText, type BoundViolation } from "./limits";

/** Portée réelle d'une commande : ce qui s'exécute vraiment derrière. */
export type CommandScope =
  /** Outil du registre gouverné, exécuté pour de vrai côté serveur. */
  | "governed"
  /** Commande d'interface (store local du navigateur) — rien n'est envoyé au noyau. */
  | "local"
  /** Promesse refusée : le noyau ne possède pas l'outil correspondant. */
  | "blocked";

export interface ShellCommandSpec {
  readonly name: string;
  readonly aliases: readonly string[];
  readonly scope: CommandScope;
  /** Identifiant d'outil du registre — présent si et seulement si `scope === "governed"`. */
  readonly tool?: string;
  /** Risque **déclaré** par la commande ; le test d'invariant le compare au risque RÉEL. */
  readonly risk?: "low" | "medium" | "high";
  /** Lecture seule déclarée ; comparée à la définition réelle par le même test. */
  readonly readOnly?: boolean;
  readonly usage: string;
  readonly summary: string;
  /**
   * Repli navigateur **étiqueté** disponible pour cette commande (`FR-007`) : `js`
   * et `py` ont un équivalent local (`src/lib/runtime/exec`). Aucune autre commande
   * ne peut s'exécuter dans le navigateur — le drapeau `--local` y est refusé.
   */
  readonly localEcho?: "js" | "py";
}

/**
 * Table d'annonce du shell. Une seule source pour `help` **et** pour le dispatch :
 * ce que l'écran liste est précisément ce qu'il sait piloter.
 */
export const SHELL_COMMANDS: readonly ShellCommandSpec[] = [
  {
    name: "js",
    aliases: ["node"],
    scope: "governed",
    tool: "code.execute",
    risk: "medium",
    readOnly: true,
    usage: "js <code> [--local]   exécution JavaScript RÉELLE sur le serveur (VM sandboxée)",
    summary: "Évalue le code dans la VM serveur ; la sortie est relue depuis la mission persistée.",
    localEcho: "js",
  },
  {
    name: "test",
    aliases: ["vitest"],
    scope: "governed",
    tool: "test.run",
    risk: "medium",
    readOnly: true,
    usage: "test [chemin] [-t motif]   lance les VRAIS tests Vitest du dépôt serveur",
    summary: "Exécute vitest sur le dépôt et rend la sortie réelle (aucun résumé fabriqué).",
  },
  {
    name: "inspect",
    aliases: ["sysinfo"],
    scope: "governed",
    tool: "system.info",
    risk: "low",
    readOnly: true,
    usage: "inspect                faits d'exécution RÉELS du serveur (plateforme, node, mémoire)",
    summary: "Lit les informations système du process serveur, pas celles de l'onglet.",
  },
  {
    name: "scan",
    aliases: ["tree"],
    scope: "governed",
    tool: "project.analyze",
    risk: "low",
    readOnly: true,
    usage: "scan [sous-rep] [--max N]  analyse en lecture seule du dépôt serveur",
    summary: "Parcourt le dépôt du serveur : comptes réels de fichiers, octets, extensions.",
  },
  {
    name: "analyze",
    aliases: [],
    scope: "governed",
    tool: "code.analyze",
    risk: "low",
    readOnly: true,
    usage: "analyze <chemin> [--analysis imports|structure|complexity] [--depth N]",
    summary: "Analyse statique (imports, structure, complexité) sur le code du serveur.",
  },
  {
    name: "write",
    aliases: ["touch"],
    scope: "governed",
    tool: "file.write",
    risk: "high",
    readOnly: false,
    usage: 'write <chemin> "<contenu>" [--overwrite]   écriture À RISQUE — demande ta décision',
    summary:
      "Outil à risque élevé : la garde #09 bloque l'exécution tant que tu n'as pas approuvé. Aucun octet écrit avant ta décision.",
  },
  {
    name: "py",
    aliases: ["python"],
    scope: "blocked",
    usage: "py <code> --local      AUCUN outil Python gouverné n'existe dans le registre",
    summary:
      "Le noyau n'enregistre pas d'outil Python : la voie gouvernée est BLOCKED ; seule l'exécution navigateur (Pyodide, NON gouvernée) est possible.",
    localEcho: "py",
  },
  // ── Commandes d'interface : rien n'est envoyé au noyau (aucune mission créée). ──
  { name: "help", aliases: [ "?" ], scope: "local", usage: "help                 cette liste, issue de la table d'annonce", summary: "Liste des commandes." },
  { name: "agents", aliases: [], scope: "local", usage: "agents               roster des agents (interface)", summary: "Roster des agents." },
  { name: "run", aliases: ["dispatch"], scope: "local", usage: "run <objectif>       mission d'équipe (vo simulée/orchestrée de l'interface)", summary: "Mission d'équipe." },
  { name: "ask", aliases: [], scope: "local", usage: "ask <message>        conversation avec Kelyos", summary: "Conversation." },
  { name: "missions", aliases: [], scope: "local", usage: "missions             missions de la session (source : store local)", summary: "Missions locales." },
  { name: "files", aliases: ["ls"], scope: "local", usage: "files | ls           artefacts de la session (source : store local)", summary: "Artefacts locaux." },
  { name: "cat", aliases: [], scope: "local", usage: "cat <nom>            contenu d'un artefact local", summary: "Lit un artefact local." },
  { name: "open", aliases: [], scope: "local", usage: "open <app>           lance une application de l'OS", summary: "Ouvre une application." },
  { name: "voice", aliases: [], scope: "local", usage: "voice on|off         voix de Kelyos", summary: "Bascule la voix." },
  { name: "clear", aliases: [], scope: "local", usage: "clear                vide l'écran", summary: "Vide l'écran." },
  { name: "whoami", aliases: [], scope: "local", usage: "whoami               identité RÉELLE résolue par le serveur (GET /api/session)", summary: "Identité de session mesurée." },
  { name: "neofetch", aliases: [], scope: "local", usage: "neofetch             faits mesurés uniquement — le reste est dit indisponible", summary: "Bilan mesuré." },
  { name: "approvals", aliases: [], scope: "local", usage: "approvals [mission]  demandes d'approbation PERSISTÉES de la dernière mission", summary: "Liste les demandes." },
  { name: "approve", aliases: [], scope: "local", usage: "approve <demande>    décision HUMAINE positive (CAS serveur, aucune relance automatique)", summary: "Approuve une demande." },
  { name: "deny", aliases: [], scope: "local", usage: "deny <demande>       décision HUMAINE négative — l'outil n'est pas appelé", summary: "Refuse une demande." },
  { name: "date", aliases: [], scope: "local", usage: "date                 horloge du navigateur", summary: "Horloge locale." },
  { name: "echo", aliases: [], scope: "local", usage: "echo <texte>         répète le texte", summary: "Répète le texte." },
];

/**
 * Motifs de refus — fermés, rendus tels quels à l'écran. Les motifs de `limits.ts`
 * (`vide`, `trop_long`, `absolu`, `hors_perimetre`, `nombre_hors_borne`) en font partie
 * **sans être écrasés** : la nuance du motif réel est ce qui rend le refus utile.
 */
export type RefusalReason =
  | "inconnue"
  | "argument_manquant"
  | "hors_borne"
  | "non_pilotable"
  | BoundViolation["reason"];

export type CommandOutcome =
  | {
      kind: "tool";
      /** Outil du registre gouverné à invoquer. */
      tool: string;
      /** Arguments EXACTEMENT au format attendu par le schéma serveur. */
      args: Record<string, unknown>;
      risk: "low" | "medium" | "high";
      readOnly: boolean;
      /** Libellé court de la commande, pour le titre de la mission gouvernée. */
      label: string;
    }
  | { kind: "local"; name: string; arg: string; spec: ShellCommandSpec }
  | { kind: "browser"; name: string; arg: string; local: boolean; spec: ShellCommandSpec }
  | { kind: "refusal"; reason: RefusalReason; message: string; usage?: string };

/* ─────────────────────────── découpage en jetons ─────────────────────────── */

/**
 * Découpe sur les blancs en respectant les guillemets **double** ( `"…"` ).
 * Aucun échappement n'est interprété : le contenu est littéral, y compris les
 * anti-obliques de chemin Windows (`C:\…` reste `C:\…`). Une guillemet ouvrante
 * sans fermante est un `argument_manquant`, pas un silence.
 */
export function tokenize(line: string): { tokens: string[]; unbalanced: boolean } {
  const tokens: string[] = [];
  let i = 0;
  while (i < line.length) {
    while (i < line.length && /\s/.test(line[i])) i++;
    if (i >= line.length) break;
    if (line[i] === '"') {
      const end = line.indexOf('"', i + 1);
      if (end === -1) return { tokens, unbalanced: true };
      tokens.push(line.slice(i + 1, end));
      i = end + 1;
      continue;
    }
    let j = i;
    while (j < line.length && !/\s/.test(line[j])) j++;
    tokens.push(line.slice(i, j));
    i = j;
  }
  return { tokens, unbalanced: false };
}

/** Sépare les jets positionnels des options `--cle valeur` / `--cle=valeur` / `-t valeur`. */
function splitFlags(tokens: readonly string[]): { positional: string[]; flags: Record<string, string>; bare: Set<string> } {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  const bare = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (!t.startsWith("-") || t === "-") {
      positional.push(t);
      continue;
    }
    const eq = t.indexOf("=");
    if (eq > -1) {
      flags[t.slice(0, eq).replace(/^-+/, "")] = t.slice(eq + 1);
      continue;
    }
    const key = t.replace(/^-+/, "");
    const next = tokens[i + 1];
    if (next !== undefined && !next.startsWith("-")) {
      flags[key] = next;
      i++;
    } else {
      bare.add(key);
    }
  }
  return { positional, flags, bare };
}

/**
 * Le refus conserve le motif EXACT de la borne violée — aucune reformulation, aucun
 * aplatissement en « hors borne » générique (FR-017).
 */
function violation(refusal: BoundViolation, spec: ShellCommandSpec): CommandOutcome {
  return { kind: "refusal", reason: refusal.reason, message: refusal.message, usage: spec.usage };
}

/* ─────────────────────────── constructeurs par commande ─────────────────────────── */

function buildJs(spec: ShellCommandSpec, rest: string): CommandOutcome {
  const code = rest.trim();
  if (!code) return { kind: "refusal", reason: "argument_manquant", message: "js : aucun code à exécuter.", usage: spec.usage };
  const checked = checkText(code, { label: "js", min: BOUNDS.codeExecute.codeMin, max: BOUNDS.codeExecute.codeMax });
  if (!checked.ok) return violation(checked, spec);
  return {
    kind: "tool",
    tool: "code.execute",
    // Le schéma serveur est `.strict()` : seules ces deux clés sont licites.
    args: { code, language: "javascript" },
    risk: "medium",
    readOnly: true,
    label: `js · ${code.slice(0, 48)}`,
  };
}

function buildTest(spec: ShellCommandSpec, rest: string): CommandOutcome {
  const { tokens, unbalanced } = tokenize(rest);
  if (unbalanced) return { kind: "refusal", reason: "argument_manquant", message: "test : guillemet non fermée.", usage: spec.usage };
  const { positional, flags } = splitFlags(tokens);
  const pathRaw = positional[0] ?? "";
  const checked = checkRelativePath(pathRaw, { label: "test", max: BOUNDS.testRun.pathMax });
  if (!checked.ok) return violation(checked, spec);
  const args: Record<string, unknown> = { path: checked.value };
  if (positional.length > 1) {
    return {
      kind: "refusal",
      reason: "argument_manquant",
      message: `test : jeton inattendu « ${positional.slice(1).join(" ")} » (une seule cible).`,
      usage: spec.usage,
    };
  }
  const pattern = flags["t"] ?? flags["pattern"];
  if (pattern !== undefined) {
    const p = checkText(pattern, { label: "test -t", min: 1, max: BOUNDS.testRun.patternMax });
    if (!p.ok) return violation(p, spec);
    args.testNamePattern = p.value;
  }
  const timeout = flags["timeout"];
  if (timeout !== undefined) {
    const n = checkInt(timeout, { label: "test --timeout", bound: BOUNDS.testRun.timeoutMs });
    if (!n.ok) return violation(n, spec);
    args.timeoutMs = n.value;
  }
  return {
    kind: "tool",
    tool: "test.run",
    args,
    risk: "medium",
    readOnly: true,
    label: `test · ${checked.value || "tout le dépôt"}`,
  };
}

function buildScan(spec: ShellCommandSpec, rest: string): CommandOutcome {
  const { tokens, unbalanced } = tokenize(rest);
  if (unbalanced) return { kind: "refusal", reason: "argument_manquant", message: "scan : guillemet non fermée.", usage: spec.usage };
  const { positional, flags } = splitFlags(tokens);
  const subpath = positional[0] ?? "";
  const checked = checkRelativePath(subpath, { label: "scan", max: BOUNDS.projectAnalyze.subpathMax });
  if (!checked.ok) return violation(checked, spec);
  const args: Record<string, unknown> = { subpath: checked.value };
  if (positional.length > 1) {
    return {
      kind: "refusal",
      reason: "argument_manquant",
      message: `scan : jeton inattendu « ${positional.slice(1).join(" ")} » (une seule cible).`,
      usage: spec.usage,
    };
  }
  const max = flags["max"];
  if (max !== undefined) {
    const n = checkInt(max, { label: "scan --max", bound: BOUNDS.projectAnalyze.maxEntries });
    if (!n.ok) return violation(n, spec);
    args.maxEntries = n.value;
  }
  return {
    kind: "tool",
    tool: "project.analyze",
    args,
    risk: "low",
    readOnly: true,
    label: `scan · ${checked.value || "."}`,
  };
}

const ANALYSES = ["imports", "structure", "complexity"] as const;

function buildAnalyze(spec: ShellCommandSpec, rest: string): CommandOutcome {
  const { tokens, unbalanced } = tokenize(rest);
  if (unbalanced) return { kind: "refusal", reason: "argument_manquant", message: "analyze : guillemet non fermée.", usage: spec.usage };
  const { positional, flags } = splitFlags(tokens);
  if (positional.length === 0) {
    return { kind: "refusal", reason: "argument_manquant", message: "analyze : chemin cible requis.", usage: spec.usage };
  }
  const checked = checkRelativePath(positional[0], {
    label: "analyze",
    min: BOUNDS.codeAnalyze.subpathMin,
    max: BOUNDS.codeAnalyze.subpathMax,
  });
  if (!checked.ok) return violation(checked, spec);
  const analysis = flags["analysis"];
  if (analysis !== undefined && !(ANALYSES as readonly string[]).includes(analysis)) {
    return {
      kind: "refusal",
      reason: "hors_borne",
      message: `analyze : type d'analyse inconnu « ${analysis} » (imports | structure | complexity).`,
      usage: spec.usage,
    };
  }
  const args: Record<string, unknown> = { subpath: checked.value, analysis: analysis ?? "imports" };
  if (positional.length > 1) {
    return {
      kind: "refusal",
      reason: "argument_manquant",
      message: `analyze : jeton inattendu « ${positional.slice(1).join(" ")} » (une seule cible).`,
      usage: spec.usage,
    };
  }
  const depth = flags["depth"];
  if (depth !== undefined) {
    const n = checkInt(depth, { label: "analyze --depth", bound: BOUNDS.codeAnalyze.maxDepth });
    if (!n.ok) return violation(n, spec);
    args.maxDepth = n.value;
  }
  return {
    kind: "tool",
    tool: "code.analyze",
    args,
    risk: "low",
    readOnly: true,
    label: `analyze · ${checked.value}`,
  };
}

/**
 * `write <chemin> "<contenu>" [--overwrite]`
 *
 * - **`createOnly` par défaut** : sans drapeau explicite, écraser un fichier existant
 *   est refusé. C'est un choix de sûreté du shell (l'outil serveur sait écraser) ;
 * - **contenu littéral sur une ligne** : pas d'échappements, donc pas de multi-ligne
 *   depuis le shell (limite assumée de la spec, § Out of Scope).
 */
function buildWrite(spec: ShellCommandSpec, rest: string): CommandOutcome {
  const line = rest.trim();
  if (!line) return { kind: "refusal", reason: "argument_manquant", message: "write : chemin requis.", usage: spec.usage };
  const first = line.split(/\s/, 1)[0];
  if (first.startsWith("--")) {
    return { kind: "refusal", reason: "argument_manquant", message: "write : chemin requis avant les options.", usage: spec.usage };
  }
  const checked = checkRelativePath(first, {
    label: "write",
    min: BOUNDS.fileWrite.subpathMin,
    max: BOUNDS.fileWrite.subpathMax,
  });
  if (!checked.ok) return violation(checked, spec);

  const remainder = line.slice(first.length);
  const bareOverwrite = /(?:^|\s)--overwrite(?:\s|$)/.test(remainder);
  const contentRaw = remainder.replace(/(?:^|\s)--overwrite(?=\s|$)/, "").trim();
  if (!contentRaw) {
    return {
      kind: "refusal",
      reason: "argument_manquant",
      message: 'write : contenu requis — write <chemin> "<contenu>".',
      usage: spec.usage,
    };
  }
  const quoted = contentRaw.startsWith('"') && contentRaw.endsWith('"') && contentRaw.length >= 2;
  if (contentRaw.startsWith('"') && !quoted) {
    return { kind: "refusal", reason: "argument_manquant", message: "write : guillemet non fermée.", usage: spec.usage };
  }
  const content = quoted ? contentRaw.slice(1, -1) : contentRaw;
  const body = checkText(content, { label: "write", min: 1, max: BOUNDS.fileWrite.contentMax });
  if (!body.ok) return violation(body, spec);
  return {
    kind: "tool",
    tool: "file.write",
    args: { subpath: checked.value, content: body.value, createOnly: !bareOverwrite },
    risk: "high",
    readOnly: false,
    label: `write · ${checked.value}`,
  };
}

/* ─────────────────────────── résolution ─────────────────────────── */

export function findCommand(name: string): ShellCommandSpec | null {
  const key = name.toLowerCase();
  for (const c of SHELL_COMMANDS) {
    if (c.name === key || c.aliases.includes(key)) return c;
  }
  return null;
}

/**
 * Le drapeau de repli navigateur est reconnu **uniquement en fin de ligne** : le
 * reste de la commande (du code JavaScript, du contenu de fichier) est littéral et
 * ne peut donc pas être « mangé » par une option qui y ressemblerait.
 */
function takeLocalFlag(rest: string): { rest: string; local: boolean } {
  const m = /(?:^|\s)--local\s*$/.exec(rest);
  if (!m) return { rest, local: false };
  return { rest: rest.slice(0, m.index).trimEnd(), local: true };
}

/**
 * Convertit une ligne saisie en une exécution **ou** en un refus. Ne déclenche
 * aucune I/O : l'appelant (le magasin) décide d'ouvrir ou non une mission.
 */
export function parseCommandLine(raw: string): CommandOutcome {
  const line = (raw ?? "").trim();
  if (!line) {
    return { kind: "refusal", reason: "argument_manquant", message: "Commande vide." };
  }
  const name = line.split(/\s/, 1)[0];
  const rawRest = line.slice(name.length);
  const spec = findCommand(name);
  if (!spec) {
    return {
      kind: "refusal",
      reason: "inconnue",
      message: `kelyos-sh : commande inconnue « ${name} » — 'help' liste ce que le shell sait réellement piloter.`,
      usage: "help",
    };
  }

  const { rest, local } = takeLocalFlag(rawRest);

  if (spec.scope === "local") {
    if (local) {
      return {
        kind: "refusal",
        reason: "non_pilotable",
        message: `${spec.name} : commande d'interface — le drapeau --local n'a pas de sens ici.`,
        usage: spec.usage,
      };
    }
    return { kind: "local", name: spec.name, arg: rest.trim(), spec };
  }

  if (spec.scope === "blocked") {
    if (local && spec.localEcho) {
      return { kind: "browser", name: spec.localEcho, arg: rest.trim(), local: true, spec };
    }
    return {
      kind: "refusal",
      reason: "non_pilotable",
      message: `${spec.name} : ${spec.summary}`,
      usage: spec.usage,
    };
  }

  // scope === "governed"
  if (local) {
    if (!spec.localEcho) {
      return {
        kind: "refusal",
        reason: "non_pilotable",
        message: `${spec.name} : aucun repli navigateur n'existe pour cette commande — le noyau seul l'exécute.`,
        usage: spec.usage,
      };
    }
    return { kind: "browser", name: spec.localEcho, arg: rest.trim(), local: true, spec };
  }

  switch (spec.tool) {
    case "code.execute":
      return buildJs(spec, rest);
    case "test.run":
      return buildTest(spec, rest);
    case "project.analyze":
      return buildScan(spec, rest);
    case "code.analyze":
      return buildAnalyze(spec, rest);
    case "file.write":
      return buildWrite(spec, rest);
    case "system.info": {
      const extra = rest.trim();
      if (extra) {
        return {
          kind: "refusal",
          reason: "argument_manquant",
          message: `inspect : aucun argument attendu (reçu « ${extra} »).`,
          usage: spec.usage,
        };
      }
      return { kind: "tool", tool: "system.info", args: {}, risk: "low", readOnly: true, label: "inspect · system.info" };
    }
    default:
      // Une commande `governed` sans constructeur est un défaut de ce module : refus, jamais envoi.
      return {
        kind: "refusal",
        reason: "non_pilotable",
        message: `${spec.name} : la commande annonce l'outil « ${spec.tool} » mais le shell ne sait pas le piloter.`,
        usage: spec.usage,
      };
  }
}

/** Texte d'aide **dérivé** de la table d'annonce : aucune liste ne peut diverger d'un dispatch. */
export function helpText(): string {
  const rows = SHELL_COMMANDS.map((c) => `  ${c.usage}`);
  return [
    "Commandes — la liste est la table d'annonce du shell (aucune commande sans outil enregistré) :",
    ...rows,
    "",
    "Voie gouvernée : `js`, `test`, `inspect`, `scan`, `analyze`, `write` pilotent les outils réels",
    "du registre du noyau ; le résultat est relu de la mission persistée et journalisé.",
    "Repli navigateur (NON gouverné, sans journal) : `js <code> --local`, `py <code> --local`.",
    "Écriture à risque : `write` passe par ta décision humaine avant qu'un octet ne soit écrit.",
  ].join("\n");
}
