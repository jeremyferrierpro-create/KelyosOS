/**
 * Feature 013 (P048) — états des panneaux de missions.
 *
 * Assertion cardinale : `503` et `401` ne sont JAMAIS rendus comme « aucune mission ».
 * C'était le défaut produit : un refus d'accès ressemblait à une base vide.
 */
import { describe, expect, it } from "vitest";
import { GovernedError } from "../cockpitClient";
import {
  panelCopy,
  panelErrorFacts,
  panelStateFromError,
  panelStateFromResult,
  truncationLabel,
  type PanelState,
} from "./mission-panel";

describe("panelStateFromError", () => {
  it("401 → unauthorized", () => {
    expect(panelStateFromError(new GovernedError("unauthorized", "Jeton d'accès requis.", 401))).toEqual({
      kind: "unauthorized",
    });
  });

  it("403 → unauthorized", () => {
    expect(panelStateFromError(new GovernedError("forbidden", "Portée manquante.", 403)).kind).toBe("unauthorized");
  });

  it("503 → unavailable, JAMAIS empty", () => {
    const state = panelStateFromError(new GovernedError("unavailable", "Persistance du runtime indisponible.", 503));
    expect(state.kind).toBe("unavailable");
    expect(state.kind).not.toBe("empty");
    if (state.kind === "unavailable") {
      expect(state.message).toBe("Persistance du runtime indisponible.");
    }
  });

  it("panne réseau (TypeError) → unavailable", () => {
    const state = panelStateFromError(new TypeError("Failed to fetch"));
    expect(state.kind).toBe("unavailable");
  });

  it("erreur inconnue → unavailable, jamais empty", () => {
    for (const err of [undefined, null, "boom", 42, new Error("")]) {
      expect(panelStateFromError(err).kind).toBe("unavailable");
    }
  });

  it("code réseau explicite conservé", () => {
    const state = panelStateFromError(new GovernedError("network", "Réponse invalide du runtime.", 0));
    if (state.kind !== "unavailable") throw new Error("état attendu : unavailable");
    expect(state.code).toBe("network");
  });
});

describe("panelErrorFacts", () => {
  it("lit status/code/message d'un client gouverné", () => {
    expect(panelErrorFacts(new GovernedError("unavailable", "Indisponible.", 503))).toEqual({
      status: 503,
      code: "unavailable",
      message: "Indisponible.",
    });
  });

  it("fournit un message de repli pour une valeur non-exploitable", () => {
    const facts = panelErrorFacts(7);
    expect(facts.status).toBe(0);
    expect(facts.code).toBe("unknown");
    expect(facts.message.length).toBeGreaterThan(0);
  });
});

describe("panelStateFromResult", () => {
  it("0 élément → empty", () => {
    expect(panelStateFromResult([], 0, 10)).toEqual({ kind: "empty" });
  });

  it("des éléments → data avec compte", () => {
    const state = panelStateFromResult(["a", "b"], 2, 10);
    expect(state.kind).toBe("data");
    if (state.kind !== "data") throw new Error("état attendu : data");
    expect(state.count).toBe(2);
    expect(state.truncated).toBe(false);
  });

  it("page pleine → tronquée", () => {
    const state = panelStateFromResult(Array.from({ length: 10 }, (_, i) => i), 10, 10);
    if (state.kind !== "data") throw new Error("état attendu : data");
    expect(state.truncated).toBe(true);
  });
});

describe("panelCopy", () => {
  it("fournit un titre non vide pour chaque état", () => {
    const states: PanelState<string>[] = [
      { kind: "loading" },
      { kind: "unauthorized" },
      { kind: "unavailable", code: "unavailable", message: "Persistance du runtime indisponible." },
      { kind: "empty" },
      { kind: "data", items: ["a"], count: 1, truncated: false },
    ];
    for (const state of states) {
      expect(panelCopy(state).title.length).toBeGreaterThan(2);
    }
  });

  it("les quatre états terminaux ont des titres DISTINCTS", () => {
    const titles = new Set(
      (
        [
          { kind: "unauthorized" },
          { kind: "unavailable", code: "x", message: "y" },
          { kind: "empty" },
          { kind: "data", items: ["a"], count: 1, truncated: false },
        ] as PanelState<string>[]
      ).map((s) => panelCopy(s).title),
    );
    expect(titles.size).toBe(4);
  });

  it("unavailable expose le message serveur tel quel", () => {
    const copy = panelCopy({ kind: "unavailable", code: "unavailable", message: "Persistance du runtime indisponible." });
    expect(copy.detail).toBe("Persistance du runtime indisponible.");
  });
});

describe("truncationLabel", () => {
  it("n'annonce rien sous la limite", () => {
    expect(truncationLabel(3, 10)).toBeNull();
  });

  it("annonce la limite atteinte", () => {
    expect(truncationLabel(10, 10)).toContain("10");
  });
});
