/**
 * Feature 020 (P055) — T015 : grammaire du shell (module PUR).
 *
 * Verrouille : FR-001 (refus avant mission), FR-009 (bornes serveur appliquées ici),
 * FR-007 (repli navigateur opt-in étiqueté), FR-010 (Python jamais simulé en voie
 * gouvernée), et la forme EXACTE des arguments (les schémas serveur sont `.strict()` :
 * une clé de trop = `invalid_input` côté noyau).
 */
import { describe, expect, it } from "vitest";
import { SHELL_COMMANDS, findCommand, helpText, parseCommandLine, tokenize, type CommandOutcome } from "./commands";
import { BOUNDS } from "./limits";

const tool = (o: CommandOutcome) => {
  if (o.kind !== "tool") throw new Error(`attendu un envoi d'outil, reçu ${o.kind} : ${JSON.stringify(o)}`);
  return o;
};
const refusal = (o: CommandOutcome) => {
  if (o.kind !== "refusal") throw new Error(`attendu un refus, reçu ${o.kind} : ${JSON.stringify(o)}`);
  return o;
};

describe("devtools/commands — js → code.execute", () => {
  it("convertit la commande en arguments stricts du schéma serveur", () => {
    const t = tool(parseCommandLine('js console.log(2**10)'));
    expect(t.tool).toBe("code.execute");
    expect(t.args).toEqual({ code: "console.log(2**10)", language: "javascript" });
    expect(t.risk).toBe("medium");
    expect(t.readOnly).toBe(true);
  });

  it("garde le code littéral : aucune interprétation d'échappements (chemins Windows)", () => {
    const t = tool(parseCommandLine("js const p = 'C:\\temp'"));
    expect(t.tool).toBe("code.execute");
    expect(t.args.code).toBe("const p = 'C:\\temp'");
    expect(String(t.args.code)).not.toContain("\t");
  });

  it("ne découpe PAS le code en options : --local n'est retiré qu'en FIN de ligne", () => {
    const keep = tool(parseCommandLine("js console.log('--local')"));
    expect(keep.args.code).toBe("console.log('--local')");
    const local = parseCommandLine("js console.log(1) --local");
    expect(local.kind).toBe("browser");
    if (local.kind === "browser") expect(local.arg).toBe("console.log(1)");
  });

  it("refuse le code vide et le code hors borne SERVEUR, sans créer d'envoi", () => {
    expect(refusal(parseCommandLine("js")).reason).toBe("argument_manquant");
    expect(refusal(parseCommandLine("   ")).reason).toBe("argument_manquant");
    const big = refusal(parseCommandLine("js " + "x".repeat(BOUNDS.codeExecute.codeMax + 1)));
    expect(big.reason).toBe("trop_long");
    expect(big.message).toContain(`borne serveur ${BOUNDS.codeExecute.codeMax}`);
  });
});

describe("devtools/commands — test → test.run", () => {
  it("cible une sous-arborescence et passe le motif -t", () => {
    const t = tool(parseCommandLine("test src/lib/devtools -t devtools"));
    expect(t.tool).toBe("test.run");
    expect(t.args).toEqual({ path: "src/lib/devtools", testNamePattern: "devtools" });
  });

  it("une cible absente est licite (tout le dépôt, comme le serveur)", () => {
    expect(tool(parseCommandLine("test")).args).toEqual({ path: "" });
  });

  it("refuse `..` et un chemin trop long AVANT tout appel réseau", () => {
    expect(refusal(parseCommandLine("test ../outside")).reason).toBe("hors_perimetre");
    expect(refusal(parseCommandLine("test " + "a".repeat(BOUNDS.testRun.pathMax + 1))).reason).toBe("trop_long");
  });

  it("refuse deux cibles et un timeout hors fenêtre", () => {
    expect(refusal(parseCommandLine("test src a src b")).reason).toBe("argument_manquant");
    expect(refusal(parseCommandLine("test src --timeout 9")).reason).toBe("nombre_hors_borne");
    expect(refusal(parseCommandLine("test src --timeout 999999")).reason).toBe("nombre_hors_borne");
  });
});

describe("devtools/commands — inspect / scan / analyze", () => {
  it("inspect n'envoie AUCUN argument (schéma serveur strict vide)", () => {
    expect(tool(parseCommandLine("inspect")).args).toEqual({});
    expect(tool(parseCommandLine("inspect")).tool).toBe("system.info");
    expect(refusal(parseCommandLine("inspect --all")).reason).toBe("argument_manquant");
  });

  it("scan porte la cible et maxEntries dans les bornes serveur", () => {
    expect(tool(parseCommandLine("scan src/lib")).args).toEqual({ subpath: "src/lib" });
    expect(tool(parseCommandLine("scan --max 500")).args).toEqual({ subpath: "", maxEntries: 500 });
    expect(refusal(parseCommandLine("scan --max 0")).reason).toBe("nombre_hors_borne");
    expect(refusal(parseCommandLine("scan --max 50001")).reason).toBe("nombre_hors_borne");
  });

  it("analyze exige une cible et un type d'analyse connu", () => {
    expect(tool(parseCommandLine("analyze src/lib/devtools/limits.ts")).args).toEqual({
      subpath: "src/lib/devtools/limits.ts",
      analysis: "imports",
    });
    expect(tool(parseCommandLine("analyze src --analysis complexity --depth 4")).args).toEqual({
      subpath: "src",
      analysis: "complexity",
      maxDepth: 4,
    });
    expect(refusal(parseCommandLine("analyze")).reason).toBe("argument_manquant");
    expect(refusal(parseCommandLine("analyze src --analysis trucs")).reason).toBe("hors_borne");
    expect(refusal(parseCommandLine("analyze src --depth 11")).reason).toBe("nombre_hors_borne");
  });
});

describe("devtools/commands — write → file.write (à risque)", () => {
  it("produit les trois clés exactes du schéma, createOnly PAR DÉFAUT (jamais d'écrasement silencieux)", () => {
    const t = tool(parseCommandLine('write notes/hello.txt "bonjour le monde"'));
    expect(t.tool).toBe("file.write");
    expect(t.args).toEqual({ subpath: "notes/hello.txt", content: "bonjour le monde", createOnly: true });
    expect(t.risk).toBe("high");
    expect(t.readOnly).toBe(false);
  });

  it("--overwrite est le seul chemin vers createOnly:false", () => {
    expect(tool(parseCommandLine('write notes/hello.txt "x" --overwrite')).args).toEqual({
      subpath: "notes/hello.txt",
      content: "x",
      createOnly: false,
    });
  });

  it("contenu littéral : les anti-obliques Windows ne sont pas interprétées", () => {
    expect(tool(parseCommandLine('write out/a.txt "C:\\users\\jerem"')).args.content).toBe("C:\\users\\jerem");
  });

  it("refuse chemin absent, contenu absent, guillemet non fermée, chemin absolu", () => {
    expect(refusal(parseCommandLine("write")).reason).toBe("argument_manquant");
    expect(refusal(parseCommandLine("write notes/a.txt")).reason).toBe("argument_manquant");
    expect(refusal(parseCommandLine('write notes/a.txt "pas de fermante')).reason).toBe("argument_manquant");
    expect(refusal(parseCommandLine('write /etc/passwd "x"')).reason).toBe("absolu");
    expect(refusal(parseCommandLine('write ../../outside "x"')).reason).toBe("hors_perimetre");
  });
});

describe("devtools/commands — voie navigateur et promesses non tenues", () => {
  it("py SANS --local est refusé comme non pilotable (FR-010 : aucune simulation de voie gouvernée)", () => {
    const r = refusal(parseCommandLine("py print(1)"));
    expect(r.reason).toBe("non_pilotable");
    expect(r.message).toContain("BLOCKED");
  });

  it("py AVEC --local bascule sur le repli navigateur étiqueté", () => {
    const o = parseCommandLine("py print(1) --local");
    expect(o.kind).toBe("browser");
    if (o.kind === "browser") {
      expect(o.name).toBe("py");
      expect(o.local).toBe(true);
    }
  });

  it("une commande gouvernée sans équivalent navigateur refuse --local au lieu de tomber dans le sable", () => {
    for (const line of ["test src --local", "write a.txt \"x\" --local", "scan --local", "inspect --local"]) {
      const r = refusal(parseCommandLine(line));
      expect(r.reason, line).toBe("non_pilotable");
      expect(r.message, line).toContain("repli navigateur");
    }
  });

  it("une commande inconnue est refusée AVANT toute mission (FR-001)", () => {
    const r = refusal(parseCommandLine("git status"));
    expect(r.reason).toBe("inconnue");
    expect(r.message).toContain("commande inconnue");
  });

  it("les commandes d'interface restent locales (aucune mission créée)", () => {
    for (const line of ["help", "agents", "missions", "ls", "neofetch", "whoami"]) {
      expect(parseCommandLine(line).kind, line).toBe("local");
    }
  });
});

describe("devtools/commands — table d'annonce", () => {
  it("les alias résolvent et aucune commande gouvernée n'est sans outil", () => {
    expect(findCommand("NODE")?.name).toBe("js");
    expect(findCommand("vitest")?.name).toBe("test");
    expect(findCommand("touch")?.name).toBe("write");
    const governed = SHELL_COMMANDS.filter((c) => c.scope === "governed");
    expect(governed.length).toBeGreaterThan(0);
    for (const c of governed) expect(typeof c.tool, c.name).toBe("string");
    for (const c of SHELL_COMMANDS.filter((x) => x.scope !== "governed")) expect(c.tool, c.name).toBeUndefined();
  });

  it("l'aide est dérivée de la table : toute commande annoncée y figure", () => {
    const h = helpText();
    for (const c of SHELL_COMMANDS) expect(h, c.name).toContain(c.usage);
  });

  it("les 5 outils du catalogue #17 plus system.info sont pilotables", () => {
    const tools = SHELL_COMMANDS.filter((c) => c.scope === "governed")
      .map((c) => c.tool as string)
      .sort();
    expect(tools).toEqual(
      ["code.analyze", "code.execute", "file.write", "project.analyze", "system.info", "test.run"].sort(),
    );
  });

  it("tokenize respecte les guillemets et signale une guillemet non fermée", () => {
    expect(tokenize('a "b c" d')).toEqual({ tokens: ["a", "b c", "d"], unbalanced: false });
    expect(tokenize('a "b c').unbalanced).toBe(true);
  });
});
