/**
 * Feature 020 (P055) — T019 : **invariant d'annonce** (FR-001, critère de succès
 * « 0 commande pilotée vers un outil absent du registre »).
 *
 * Sens unique assumé : le shell ne promet que ce que le noyau peut faire. Le registre
 * peut légitimement compter PLUS d'outils que le shell n'en pilote — ce n'est pas un
 * défaut, c'est la réalité mesurée (10 outils enregistrés, 6 commandes pilotables).
 *
 * Trois choses sont comparées à la définition RÉELLE de l'outil :
 *  1. l'existence dans `buildDefaultRegistry()` ;
 *  2. le niveau de risque déclaré par la commande (= celui de l'outil, sinon la garde
 *     #09 ne se déclenche pas comme l'écran l'annonce) ;
 *  3. `readOnly` (idem : l'habillage « écriture à risque » mentrait).
 *
 * Plus un contrôle de forme : les arguments réellement construits par le shell sont
 * acceptés par le schéma de l'outil. Une commande qui produirait des arguments refusés
 * par le serveur est une annonce fausse.
 */
import { describe, expect, it } from "vitest";
import { buildDefaultRegistry, type ToolRegistry } from "@/lib/kernel/tools";
import { riskRequiresApproval } from "@/lib/kernel/approval";
import { SHELL_COMMANDS, parseCommandLine, type CommandOutcome } from "./commands";

const governed = SHELL_COMMANDS.filter((c) => c.scope === "governed");

/** Le contrôle, isolé pour être rejoué sur un registre volontairement faux. */
function announcementProblems(registry: ToolRegistry): string[] {
  const problems: string[] = [];
  for (const c of governed) {
    const tool = c.tool as string;
    const def = registry.get(tool);
    if (!def) {
      problems.push(`${c.name} annonce l'outil « ${tool} » absent du registre`);
      continue;
    }
    if (c.risk !== def.risk) problems.push(`${c.name} : risque annoncé ${c.risk} ≠ réel ${def.risk}`);
    if (c.readOnly !== def.readOnly) problems.push(`${c.name} : readOnly annoncé ${c.readOnly} ≠ réel ${def.readOnly}`);
    // La commande ne doit pas prétendre à une garde que le noyau n'appliquerait pas.
    if (riskRequiresApproval(def.risk) !== (def.risk === "high")) {
      problems.push(`${c.name} : la garde de risque du noyau ne suit pas sa déclaration`);
    }
  }
  return problems;
}

describe("invariant d'annonce du shell (FR-001)", () => {
  it("toute commande annoncée résout un outil réel, au risque et à la lecture seule exacts", () => {
    expect(announcementProblems(buildDefaultRegistry())).toEqual([]);
    expect(governed.length).toBe(6);
  });

  it("le contrôle mord vraiment : retirer un outil du registre rougit l'invariant", () => {
    const broken = new Map(buildDefaultRegistry());
    broken.delete("test.run");
    expect(announcementProblems(broken)).toContain("test annonce l'outil « test.run » absent du registre");
  });

  it("le contrôle mord sur un risque maquillé (une écriture annoncée lisible)", () => {
    const real = buildDefaultRegistry().get("file.write")!;
    const lying: ToolRegistry = new Map(buildDefaultRegistry());
    lying.set("file.write", { ...real, readOnly: true });
    // Le problème est nommé par la commande qui annonce (« write »), pas par l'identifiant
    // de l'outil : c'est bien l'annonce faite à l'écran qui est mise en défaut.
    const problems = announcementProblems(lying);
    expect(problems.join(" ")).toContain("write : readOnly annoncé");
    expect(problems.some((p) => p.startsWith("write :"))).toBe(true);
  });

  it("aucune commande `blocked` ne prétend piloter un outil (Python reste BLOCKED)", () => {
    const blocked = SHELL_COMMANDS.filter((c) => c.scope === "blocked");
    expect(blocked.length).toBeGreaterThan(0);
    for (const c of blocked) {
      expect(c.tool, c.name).toBeUndefined();
      expect(parseCommandLine(`${c.name} print(1)`).kind, c.name).toBe("refusal");
    }
  });

  it("les arguments construits par le shell sont acceptés par le schéma RÉEL de l'outil", () => {
    const registry = buildDefaultRegistry();
    const examples: Array<[string, string]> = [
      ["js console.log(2**10)", "code.execute"],
      ["test src/lib/devtools -t parité", "test.run"],
      ["inspect", "system.info"],
      ["scan src/lib --max 1000", "project.analyze"],
      ["analyze src/lib/devtools/limits.ts --analysis structure --depth 2", "code.analyze"],
      ['write notes/epreuve.txt "ligne littérale"', "file.write"],
    ];
    for (const [line, expectedTool] of examples) {
      const out: CommandOutcome = parseCommandLine(line);
      if (out.kind !== "tool") throw new Error(`${line} → ${out.kind}, pas un envoi d'outil`);
      expect(out.tool, line).toBe(expectedTool);
      const def = registry.get(expectedTool);
      if (!def) throw new Error(`outil absent : ${expectedTool}`);
      const parsed = def.inputSchema.safeParse(out.args);
      expect(parsed.success, `${line} refusé par le schéma serveur`).toBe(true);
      // Le risque/la lecture seule produits par la commande sont ceux de l'outil.
      expect(out.risk, line).toBe(def.risk);
      expect(out.readOnly, line).toBe(def.readOnly);
    }
  });

  it("`write` est le SEUL chemin piloté tombant sous la garde humaine #09", () => {
    const gated = governed.filter((c) => c.risk === "high").map((c) => c.name);
    expect(gated).toEqual(["write"]);
    const out = parseCommandLine('write notes/a.txt "x"');
    expect(out.kind).toBe("tool");
    if (out.kind === "tool") expect(riskRequiresApproval(out.risk)).toBe(true);
  });
});
