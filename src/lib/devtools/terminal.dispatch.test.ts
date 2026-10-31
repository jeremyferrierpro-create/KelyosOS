/**
 * Feature 020 (P055) — T021/T023 : verrous du shell gouverné (invariants de SOURCE).
 *
 * Le terminal est une vue : il ne peut pas être exercé ici sans DOM. En revanche, trois
 * choses sont mécaniquement vérifiables dans le fichier livré, et elles correspondent
 * exactement aux trois défauts MESURÉS du terrain (T002/T003) :
 *
 *  1. **Toute commande annoncée est dispatchée** : chaque commande `local` de la table
 *     d'annonce apparaît bien dans le `switch` du compositeur — sinon `help` promettrait
 *     une commande que l'écran ne traite pas.
 *  2. **La grammaire est unique** : le shell passe par `parseCommandLine` ; un `switch`
 *     recréé dans le composant redonnerait deux vérités sur ce qu'une commande fait.
 *  3. **Aucune valeur fabriquée** : les trois affirmations codées en dur mesurées dans le
 *     shell d'origine sont INTERDITES à jamais dans ce fichier (FR-008).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SHELL_COMMANDS } from "./commands";

const source = readFileSync(resolve(process.cwd(), "src/components/apps/Terminal.tsx"), "utf8");

describe("dispatch du shell (Terminal.tsx)", () => {
  it("le composant délègue la grammaire au module pur (une seule vérité de parsing)", () => {
    expect(source).toContain("parseCommandLine(cmd)");
    expect(source).toContain('from "@/lib/devtools/commands"');
    // Aucune ré-interprétation maison du premier jeton : `cmd.split(/\\s+/)` avait disparu.
    expect(source).not.toMatch(/const \[name, \.\.\.rest\] = cmd\.split/);
  });

  it("chaque commande `local` annoncée est traitée par le switch", () => {
    for (const c of SHELL_COMMANDS.filter((x) => x.scope === "local")) {
      expect(source, `commande annoncée mais non dispatchée : ${c.name}`).toContain(`case "${c.name}"`);
    }
  });

  it("les trois voies de sortie du shell existent (gouvernée, repli étiqueté, refus)", () => {
    expect(source).toContain('out.kind === "tool"');
    expect(source).toContain('out.kind === "browser"');
    expect(source).toContain('out.kind === "refusal"');
    expect(source).toContain("runGovernedTool");
    expect(source).toContain("REPLI NAVIGATEUR");
  });

  it("la décision humaine est branchée, sans relance automatique côté écran", () => {
    expect(source).toContain("decideGovernedApproval");
    expect(source).toContain("listGovernedApprovals");
    expect(source).toContain("le runtime NE relance pas");
  });

  it("les valeurs fabriquées mesurées sur le terrain sont interdites à jamais (FR-008)", () => {
    expect(source).not.toContain("Agents: 7 online");
    expect(source).not.toContain("Theme: midnight");
    expect(source).not.toContain("you — the operator");
    expect(source).not.toContain("Kernel: agent-runtime");
    expect(source).not.toContain("OS: Kelyos 1.0 (web)");
  });

  it("whoami/neofetch relisent la session au lieu d'affirmer", () => {
    expect(source).toContain("readSessionState()");
    expect(source).toMatch(/case "whoami"[\s\S]{0,200}sessionLines\(\)/);
  });
});
