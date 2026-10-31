/**
 * Feature 023 (P058) — l'état de navigation est ÉPHÉMÈRE, unique et non rejouable.
 *
 * Ces tests figent trois comportements que l'écran ne peut pas garantir seul :
 *   1. une cible ne crée jamais une seconde fenêtre (FR-003) ;
 *   2. elle se consomme UNE fois, puis disparaît (FR-002) ;
 *   3. une cible construite sous une autre identité (epoch différent) est refusée ET purgée
 *      (D4) — jamais appliquée à l'écran d'une identité qui n'est plus la bonne.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { useOS } from "./useOS";
import { buildNavTarget } from "@/lib/navigation/target";

const CONTACT = "11111111-1111-4111-8111-111111111111";
const PROJECT = "22222222-2222-4222-8222-222222222222";

const contactTarget = (epoch = 0) =>
  buildNavTarget({ to: "erp", kind: "contact", id: CONTACT, label: "Jean Martin", epoch, at: 1 })!;
const projectTarget = (epoch = 0) =>
  buildNavTarget({ to: "workspaces", kind: "project", id: PROJECT, label: "Refonte portail", epoch, at: 1 })!;

beforeEach(() => {
  useOS.setState({ wins: [], topZ: 10, navTarget: null });
});

describe("ouverture ciblée", () => {
  it("ouvre une fenêtre et transporte la cible", () => {
    useOS.getState().openApp("erp", contactTarget(2));
    const s = useOS.getState();
    expect(s.wins.filter((w) => w.appId === "erp")).toHaveLength(1);
    expect(s.navTarget).toMatchObject({ to: "erp", kind: "contact", id: CONTACT, epoch: 2 });
  });

  it("ne crée JAMAIS une seconde fenêtre pour la même application", () => {
    useOS.getState().openApp("erp");
    useOS.getState().openApp("erp", contactTarget(0));
    expect(useOS.getState().wins.filter((w) => w.appId === "erp")).toHaveLength(1);
    expect(useOS.getState().navTarget).not.toBeNull();
  });

  it("écarte une cible qui vise une autre application au lieu de l'appliquer au hasard", () => {
    useOS.getState().openApp("erp", projectTarget(0));
    expect(useOS.getState().wins.filter((w) => w.appId === "erp")).toHaveLength(1);
    expect(useOS.getState().navTarget).toBeNull();
  });

  it("une ouverture sans cible ne détruit pas une intention déjà en attente", () => {
    useOS.getState().openApp("erp", contactTarget(0));
    useOS.getState().openApp("crm");
    expect(useOS.getState().navTarget).toMatchObject({ to: "erp" });
  });
});

describe("consommation unique et invalidation par epoch", () => {
  it("rend la cible une fois, puis plus rien", () => {
    useOS.getState().openApp("erp", contactTarget(4));
    expect(useOS.getState().consumeNavTarget("erp", 4)).toMatchObject({ id: CONTACT });
    expect(useOS.getState().navTarget).toBeNull();
    expect(useOS.getState().consumeNavTarget("erp", 4)).toBeNull();
  });

  it("refuse ET purge une cible d'une autre identité", () => {
    useOS.getState().openApp("erp", contactTarget(4));
    expect(useOS.getState().consumeNavTarget("erp", 5)).toBeNull();
    expect(useOS.getState().navTarget).toBeNull();
  });

  it("une autre application ne peut pas voler la cible : elle RESTE pour son destinataire", () => {
    useOS.getState().openApp("erp", contactTarget(4));
    expect(useOS.getState().consumeNavTarget("crm", 4)).toBeNull();
    // Une cible purgée par un écran qui n'est pas le sien était perdue pour tout le monde :
    // le CRM ouvert en arrière-plan vidait l'intention destinée à la facturation (défaut
    // constaté en preuve navigateur N1). Elle doit survivre intacte.
    expect(useOS.getState().navTarget).toMatchObject({ to: "erp", id: CONTACT });
    expect(useOS.getState().consumeNavTarget("erp", 4)).toMatchObject({ id: CONTACT });
    expect(useOS.getState().navTarget).toBeNull();
  });

  it("clearNavTarget purge sans rien rendre", () => {
    useOS.getState().openApp("erp", contactTarget(4));
    useOS.getState().clearNavTarget();
    expect(useOS.getState().navTarget).toBeNull();
  });
});

describe("fermeture de la fenêtre visée", () => {
  it("fermer l'application ciblée emporte l'intention", () => {
    useOS.getState().openApp("erp", contactTarget(0));
    const win = useOS.getState().wins.find((w) => w.appId === "erp")!;
    useOS.getState().closeWin(win.id);
    expect(useOS.getState().navTarget).toBeNull();
  });

  it("fermer une AUTRE fenêtre laisse l'intention intacte", () => {
    useOS.getState().openApp("erp", contactTarget(0));
    const crm = useOS.getState().wins.find((w) => w.appId === "crm");
    useOS.getState().openApp("crm");
    const win = useOS.getState().wins.find((w) => w.appId === "crm") ?? crm;
    if (win) useOS.getState().closeWin(win.id);
    expect(useOS.getState().navTarget).toMatchObject({ to: "erp" });
  });
});
