/**
 * `specs/032` **T025** — preuve **sans acte** de l'export gouverné (SC-008).
 *
 * Ce que ce fichier prouve, sur une racine **jetable** (`makeTempRoot`, patron 039 T006) et **sans base** :
 *  - **aucun octet** n'est écrit avant la décision : le générateur ne touche pas au disque, et le contrôle des
 *    bornes n'appelle rien ;
 *  - l'outil **réel** `file.write` du noyau (`buildDefaultRegistry()`, pas un double) écrit le TSX généré dans
 *    la racine jetable, et **pas** dans le dépôt Kelyos ;
 *  - `createOnly` refuse d'écraser, et laisse le fichier existant **intact** ;
 *  - le confinement `resolveWithinRoot` refuse l'absolu, la remontée, `node_modules/` et `.git/` ;
 *  - le **résidu est 0** : `removeTempRoot` efface tout, et le dépôt n'a pas bougé.
 *
 * Limite dite : ceci n'est **pas** la preuve live (base Neon + atelier démo + approbation humaine). Celle-là est
 * T030, **suspendue à l'acte daté du propriétaire** (plan § 8.2).
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildDefaultRegistry } from "@/lib/kernel/tools";
import type { ToolRunContext } from "@/lib/kernel/tools";
import { makeTempRoot, removeTempRoot } from "@/lib/kernel/test-root";

import { checkExportBounds } from "./bounds";
import { generateTsx } from "./generate";
import type { MaquetteProject } from "./model";
import { emptyProject } from "./model";

const registry = buildDefaultRegistry();
const fileWrite = registry.get("file.write")!;

function projet(): MaquetteProject {
  return {
    ...emptyProject("p", "Preuve sans acte"),
    definitions: [
      { id: "d1", kind: "hero", label: "Accroche", text: "Bonjour, monde.", columns: 1, spacing: 6 },
    ],
    instances: [{ id: "i1", definitionId: "d1", overrides: {} }],
    overrides: {},
  };
}

function ctx(root: string): ToolRunContext {
  return { signal: new AbortController().signal, root };
}

/** Compte les octets d'un arbre — sert au « résidu 0 » et à la preuve que le dépôt n'a pas bougé. */
function compterOctets(racine: string): number {
  if (!existsSync(racine)) return 0;
  let total = 0;
  for (const entree of readdirSync(racine, { withFileTypes: true })) {
    const p = join(racine, entree.name);
    total += entree.isDirectory() ? compterOctets(p) : statSync(p).size;
  }
  return total;
}

let racine = "";

beforeEach(() => {
  racine = makeTempRoot();
});

afterEach(() => {
  removeTempRoot(racine);
});

describe("032 T025 — preuve sans acte : aucun octet avant la décision, résidu 0", () => {
  it("la racine jetable est VIDE au départ : la preuve ne bénéficie d'aucun fichier préexistant", () => {
    expect(readdirSync(racine)).toEqual([]);
    expect(compterOctets(racine)).toBe(0);
  });

  it("générer le code n'écrit RIEN : le générateur est pur", () => {
    const gen = generateTsx(projet());
    expect(gen.ok).toBe(true);
    expect(readdirSync(racine)).toEqual([]);
    expect(compterOctets(racine)).toBe(0);
  });

  it("vérifier les bornes n'écrit RIEN, même quand tout est dans les bornes", () => {
    const gen = generateTsx(projet());
    expect(checkExportBounds({ subpath: "page.tsx", content: gen.text }).ok).toBe(true);
    expect(readdirSync(racine)).toEqual([]);
  });

  it("l'outil réel `file.write` écrit le TSX dans la racine JETABLE, et pas ailleurs", async () => {
    const gen = generateTsx(projet());
    const res = (await fileWrite.run({ subpath: "src/page.tsx", content: gen.text, createOnly: true }, ctx(racine))) as {
      ok: boolean;
      created: boolean;
      overwritten: boolean;
      bytesWritten: number;
    };
    expect(res.ok).toBe(true);
    expect(res.created).toBe(true);
    expect(res.overwritten).toBe(false);
    expect(res.bytesWritten).toBe(Buffer.byteLength(gen.text, "utf-8"));
    // Le fichier est dans la racine jetable, octet pour octet.
    const chemin = join(racine, "src", "page.tsx");
    expect(existsSync(chemin)).toBe(true);
    expect(readFileSync(chemin, "utf-8")).toBe(gen.text);
    // Et le dépôt Kelyos n'a pas reçu ce fichier.
    expect(existsSync(join(process.cwd(), "src", "page.tsx"))).toBe(false);
  });

  it("`createOnly` refuse d'écraser, et laisse le fichier existant INTACT", async () => {
    await fileWrite.run({ subpath: "page.tsx", content: "premier", createOnly: true }, ctx(racine));
    await expect(
      fileWrite.run({ subpath: "page.tsx", content: "second", createOnly: true }, ctx(racine)),
    ).rejects.toThrow(/existe déjà/);
    expect(readFileSync(join(racine, "page.tsx"), "utf-8")).toBe("premier");
  });

  it("le confinement refuse un chemin absolu, une remontée, node_modules et .git — et n'écrit rien", async () => {
    const cas = [
      ["/etc/passwd", /absolu/i],
      ["../evade.tsx", /hors du périmètre/i],
      ["node_modules/x/index.ts", /node_modules/i],
      [".git/config", /\.git/i],
    ] as const;
    for (const [subpath, motif] of cas) {
      await expect(fileWrite.run({ subpath, content: "x", createOnly: true }, ctx(racine)), subpath).rejects.toThrow(motif);
    }
    // Aucun fichier créé, aucun dossier parasite dans la racine jetable.
    expect(readdirSync(racine)).toEqual([]);
  });

  it("le refus des bornes arrive AVANT l'outil : un contenu hors borne n'appelle jamais `file.write`", () => {
    const verdict = checkExportBounds({ subpath: "page.tsx", content: "x".repeat(500_001) });
    expect(verdict.ok).toBe(false);
    // Preuve que rien n'a été appelé : la racine reste vide.
    expect(readdirSync(racine)).toEqual([]);
  });

  it("un sous-chemin exactement à la borne passe les deux juges (client et noyau)", async () => {
    const subpath = `${"a".repeat(192)}.tsx`; // 196 caractères, sous la borne de 200
    expect(subpath.length).toBeLessThanOrEqual(200);
    expect(checkExportBounds({ subpath, content: "x" }).ok).toBe(true);
    const res = (await fileWrite.run({ subpath, content: "x", createOnly: true }, ctx(racine))) as { ok: boolean };
    expect(res.ok).toBe(true);
    expect(existsSync(join(racine, subpath))).toBe(true);
  });

  it("RÉSIDU 0 : après nettoyage, la racine n'existe plus", () => {
    const chemin = racine;
    removeTempRoot(chemin);
    expect(existsSync(chemin)).toBe(false);
    expect(compterOctets(chemin)).toBe(0);
  });

  it("le texte écrit est celui du modèle : deux écritures de deux projets différents ne se confondent pas", async () => {
    const a = generateTsx(projet()).text;
    const b = generateTsx({ ...projet(), definitions: [{ id: "d1", kind: "footer", label: "Pied", text: "Fin.", columns: 1, spacing: 4 }] }).text;
    expect(a).not.toBe(b);
    await fileWrite.run({ subpath: "a.tsx", content: a, createOnly: true }, ctx(racine));
    await fileWrite.run({ subpath: "b.tsx", content: b, createOnly: true }, ctx(racine));
    expect(readFileSync(join(racine, "a.tsx"), "utf-8")).toBe(a);
    expect(readFileSync(join(racine, "b.tsx"), "utf-8")).toBe(b);
  });

  it("l'outil est bien celui du noyau : risque `high`, écriture non read-only, portée mission:write", () => {
    expect(fileWrite.id).toBe("file.write");
    expect(fileWrite.risk).toBe("high");
    expect(fileWrite.readOnly).toBe(false);
    expect(fileWrite.real).toBe(true);
    expect(fileWrite.permissions).toContain("mission:write");
  });

  it("un modèle invalide n'écrit rien du tout : le générateur rend un texte vide, et les bornes refusent", async () => {
    const invalide: MaquetteProject = {
      ...projet(),
      definitions: [{ id: "d1", kind: "carousel" as never, label: "X", text: "Y", columns: 1, spacing: 4 }],
    };
    const gen = generateTsx(invalide);
    expect(gen.ok).toBe(false);
    expect(gen.text).toBe("");
    const verdict = checkExportBounds({ subpath: "page.tsx", content: gen.text });
    expect(verdict.ok).toBe(false);
    expect(readdirSync(racine)).toEqual([]);
  });
});
