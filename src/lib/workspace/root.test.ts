/**
 * Tests du résolveur de racine — AUCUNE I/O.
 *
 * `isDirectory` et `realpath` sont des doubles : chaque refus est éprouvé sans créer un
 * seul dossier, donc sans rien laisser derrière soi (specs/039, SC-001 et FR-013).
 */

import path from "node:path";
import { describe, expect, it } from "vitest";
import { containment, resolveProjectRoot, type RootProbe } from "./root";

// Chemins absolus portables : résolus depuis la racine du volume courant.
const workshop = path.resolve(path.sep, "atelier-kelyos");
const inside = (...segments: string[]) => path.join(workshop, ...segments);

function probe(overrides: Partial<RootProbe> = {}): RootProbe {
  return {
    workshopRoot: workshop,
    declaredRoot: inside("projet-a"),
    isDirectory: () => true,
    realpath: (candidate) => candidate,
    ...overrides,
  };
}

describe("resolveProjectRoot — cas nominal", () => {
  it("rend la racine résolue et son chemin relatif à l'atelier", () => {
    const result = resolveProjectRoot(probe());
    expect(result).toEqual({ ok: true, root: inside("projet-a"), relative: "projet-a" });
  });

  it("accepte la racine mère elle-même, avec le relatif « . »", () => {
    const result = resolveProjectRoot(probe({ declaredRoot: workshop }));
    expect(result).toEqual({ ok: true, root: workshop, relative: "." });
  });
});

describe("resolveProjectRoot — refus nommés, un par cause", () => {
  it("workshop_root_missing quand l'atelier n'est pas configuré", () => {
    expect(resolveProjectRoot(probe({ workshopRoot: null }))).toEqual({
      ok: false,
      refusal: "workshop_root_missing",
    });
    expect(resolveProjectRoot(probe({ workshopRoot: "   " }))).toEqual({
      ok: false,
      refusal: "workshop_root_missing",
    });
  });

  it("workshop_root_missing quand la racine mère est relative (elle dépendrait d'où l'on parle)", () => {
    expect(resolveProjectRoot(probe({ workshopRoot: path.join("atelier", "kelyos") }))).toEqual({
      ok: false,
      refusal: "workshop_root_missing",
    });
  });

  it("workshop_root_not_a_directory quand la racine mère est absente ou n'est pas un dossier", () => {
    expect(resolveProjectRoot(probe({ isDirectory: () => false }))).toEqual({
      ok: false,
      refusal: "workshop_root_not_a_directory",
    });
  });

  it("project_root_missing quand le projet n'a jamais été provisionné", () => {
    expect(resolveProjectRoot(probe({ declaredRoot: null }))).toEqual({
      ok: false,
      refusal: "project_root_missing",
    });
    expect(resolveProjectRoot(probe({ declaredRoot: "" }))).toEqual({
      ok: false,
      refusal: "project_root_missing",
    });
  });

  it("absolute_path_refused quand la racine déclarée est relative", () => {
    expect(resolveProjectRoot(probe({ declaredRoot: inside("projet-a").slice(workshop.length + 1) })))
      .toEqual({ ok: false, refusal: "absolute_path_refused" });
  });

  it("traversal_refused quand la racine déclarée contient « .. »", () => {
    const declared = `${inside("projet-a")}${path.sep}..${path.sep}..${path.sep}ailleurs`;
    expect(resolveProjectRoot(probe({ declaredRoot: declared }))).toEqual({
      ok: false,
      refusal: "traversal_refused",
    });
  });

  it("root_not_a_directory quand la racine déclarée est un fichier", () => {
    expect(
      resolveProjectRoot(probe({ isDirectory: (candidate) => candidate !== inside("projet-a") })),
    ).toEqual({ ok: false, refusal: "root_not_a_directory" });
  });

  it("root_not_a_directory quand la racine déclarée a disparu entre la lecture et la résolution", () => {
    const vanished = inside("projet-a");
    expect(
      resolveProjectRoot(
        probe({
          realpath: (candidate) => {
            if (candidate === vanished) throw new Error("ENOENT");
            return candidate;
          },
        }),
      ),
    ).toEqual({ ok: false, refusal: "root_not_a_directory" });
  });

  it("root_outside_workshop pour une racine sœur ou un disque différent", () => {
    const sibling = path.resolve(workshop, "..", "ailleur");
    expect(resolveProjectRoot(probe({ declaredRoot: sibling }))).toEqual({
      ok: false,
      refusal: "root_outside_workshop",
    });
  });

  it("root_outside_workshop quand un lien symbolique sort de l'atelier (résolution après réécriture)", () => {
    const symlink = inside("lien-sortant");
    const target = path.resolve(workshop, "..", "ailleur");
    expect(
      resolveProjectRoot(
        probe({
          declaredRoot: symlink,
          realpath: (candidate) => (candidate === symlink ? target : candidate),
        }),
      ),
    ).toEqual({ ok: false, refusal: "root_outside_workshop" });
  });

  it("reserved_path_refused pour node_modules et .git", () => {
    expect(resolveProjectRoot(probe({ declaredRoot: inside("node_modules", "pkg") }))).toEqual({
      ok: false,
      refusal: "reserved_path_refused",
    });
    expect(resolveProjectRoot(probe({ declaredRoot: inside("projet-a", ".git") }))).toEqual({
      ok: false,
      refusal: "reserved_path_refused",
    });
  });
});

describe("containment", () => {
  it("distingue dedans, dehors et la racine elle-même", () => {
    expect(containment(workshop, inside("projet-a"))).toBe("inside");
    expect(containment(workshop, workshop)).toBe("inside");
    expect(containment(workshop, path.resolve(workshop, "..", "ailleur"))).toBe("outside");
  });

  it("ne se laisse pas tromper par un préfixe commun", () => {
    expect(containment(inside("projet"), inside("projet-2"))).toBe("outside");
  });
});
