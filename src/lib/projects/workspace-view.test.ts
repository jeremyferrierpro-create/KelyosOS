/**
 * Feature 039 (C-118) — T012 : test du modèle de RENDU PUR de l'atelier.
 *
 * Le vitest du dépôt est en environnement `node` (pas de DOM). La DÉCISION de l'écran —
 * quel libellé, et surtout **le bouton d'écriture apparaît-il ou non** — vit dans
 * `projectWorkspaceView` (module pur), testée ici. Le composant React n'est qu'un
 * projecteur de ce modèle ; son comportement à l'écran est prouvé par l'E2E (T015).
 *
 * Règle cardinale figée (FR-017) : le bouton n'apparaît QUE sur `missing` AVEC
 * `project:write`. Sur `missing` SANS portée, aucun bouton mais ON DIT pourquoi. Sur
 * `provisioned`/`refused`/`unreadable`, aucun bouton, jamais.
 */
import { describe, it, expect } from "vitest";
import { projectWorkspaceView, WORKSPACE_PROVISION_SCOPE } from "./workspace-view";
import type { WorkspaceStateView } from "./workspace-client";

const provisioned: WorkspaceStateView = { state: "provisioned", root: "C:/atelier/x" };
const missing: WorkspaceStateView = { state: "missing" };
const refused: WorkspaceStateView = { state: "refused", refusal: "root_outside_workshop" };
const unreadable: WorkspaceStateView = { state: "unreadable" };

describe("projectWorkspaceView — la décision d'affichage du bouton d'écriture", () => {
  it("`missing` + project:write → formulaire de provisionnement, sans avertissement", () => {
    const m = projectWorkspaceView(missing, { canWrite: true });
    expect(m.showProvisionForm).toBe(true);
    expect(m.hint).toBeNull();
    expect(m.label).toBe("Atelier non provisionné.");
  });

  it("`missing` SANS project:write → AUCUN bouton, et on DIT pourquoi (jamais un 403 muet)", () => {
    const m = projectWorkspaceView(missing, { canWrite: false });
    expect(m.showProvisionForm).toBe(false);
    expect(m.hint).toContain(WORKSPACE_PROVISION_SCOPE);
  });

  it("`provisioned` → aucun bouton d'écriture ; le libellé porte le chemin lu", () => {
    const m = projectWorkspaceView(provisioned, { canWrite: true });
    expect(m.showProvisionForm).toBe(false);
    expect(m.hint).toBeNull();
    expect(m.label).toContain("C:/atelier/x");
  });

  it("`refused` → aucun bouton ; le motif nommé reste visible dans le libellé (FR-016)", () => {
    const m = projectWorkspaceView(refused, { canWrite: true });
    expect(m.showProvisionForm).toBe(false);
    expect(m.label).toContain("root_outside_workshop");
  });

  it("`unreadable` → aucun bouton, même avec la portée ; aucun état fabrication", () => {
    const m = projectWorkspaceView(unreadable, { canWrite: true });
    expect(m.showProvisionForm).toBe(false);
    expect(m.hint).toBeNull();
    expect(m.label).toContain("illisible");
  });
});
