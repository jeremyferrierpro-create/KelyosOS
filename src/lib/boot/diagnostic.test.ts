import { describe, it, expect } from "vitest";
import {
  upsertDiagnostic,
  summarize,
  blockingFailures,
  progressOf,
  isReady,
  overallStatus,
  isNominal,
  type Diagnostic,
} from "./diagnostic";

function d(id: string, status: Diagnostic["status"], blocking = false): Diagnostic {
  return { id, label: id, category: "infra", status, blocking };
}

describe("upsertDiagnostic", () => {
  it("ajoute un contrôle inexistant en fin de liste", () => {
    const out = upsertDiagnostic([], d("a", "ok"));
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("a");
  });

  it("remplace en place (ordre conservé) sans muter la liste source", () => {
    const base = [d("a", "ok"), d("b", "warn")];
    const out = upsertDiagnostic(base, d("b", "ok"));
    expect(out).toHaveLength(2);
    expect(out[1].status).toBe("ok");
    expect(out.map((x) => x.id)).toEqual(["a", "b"]);
    expect(base[1].status).toBe("warn"); // source inchangée
  });
});

describe("summarize", () => {
  it("compte chaque statut", () => {
    const s = summarize([d("a", "ok"), d("b", "warn"), d("c", "fail"), d("dd", "unavailable"), d("e", "ok")]);
    expect(s).toEqual({ total: 5, ok: 2, warn: 1, unavailable: 1, fail: 1 });
  });

  it("liste vide → zéros", () => {
    expect(summarize([])).toEqual({ total: 0, ok: 0, warn: 0, unavailable: 0, fail: 1 - 1 });
  });
});

describe("blockingFailures", () => {
  it("ne retient que les bloquants en échec", () => {
    const list = [d("x", "fail", true), d("y", "fail", false), d("z", "ok", true)];
    expect(blockingFailures(list).map((k) => k.id)).toEqual(["x"]);
  });
});

describe("progressOf", () => {
  it("0 tant qu'aucun contrôle attendu", () => {
    expect(progressOf([], 0)).toBe(0);
  });
  it("100 si terminé sans attente déclarée", () => {
    expect(progressOf([d("a", "ok")], 0)).toBe(100);
  });
  it("proportionnel aux contrôles RÉELLEMENT terminés", () => {
    expect(progressOf([d("a", "ok")], 4)).toBe(25);
    expect(progressOf([d("a", "ok"), d("b", "warn"), d("c", "fail")], 4)).toBe(75);
  });
  it("plafonné à 100", () => {
    expect(progressOf([d("a", "ok"), d("b", "ok"), d("c", "ok")], 2)).toBe(100);
  });
});

describe("isReady", () => {
  it("vrai si tout terminé et aucun bloquant en échec", () => {
    expect(isReady([d("a", "ok"), d("b", "warn")], 2)).toBe(true);
  });
  it("faux si bloquant en échec", () => {
    expect(isReady([d("a", "fail", true), d("b", "ok")], 2)).toBe(false);
  });
  it("faux si incomplet", () => {
    expect(isReady([d("a", "ok")], 2)).toBe(false);
  });
});

describe("overallStatus", () => {
  it("fail si panne bloquante", () => {
    expect(overallStatus([d("a", "fail", true)])).toBe("fail");
  });
  it("fail si échec non bloquant", () => {
    expect(overallStatus([d("a", "fail", false), d("b", "ok")])).toBe("fail");
  });
  it("warn si avertissement", () => {
    expect(overallStatus([d("a", "warn"), d("b", "ok")])).toBe("warn");
  });
  it("warn si indisponible", () => {
    expect(overallStatus([d("a", "unavailable"), d("b", "ok")])).toBe("warn");
  });
  it("ok si tous nominaux", () => {
    expect(overallStatus([d("a", "ok"), d("b", "unavailable")])).toBe("warn");
    expect(overallStatus([d("a", "ok")])).toBe("ok");
  });
});

describe("isNominal", () => {
  it("ok et unavailable sont nominaux ; warn et fail non", () => {
    expect(isNominal(d("a", "ok"))).toBe(true);
    expect(isNominal(d("a", "unavailable"))).toBe(true);
    expect(isNominal(d("a", "warn"))).toBe(false);
    expect(isNominal(d("a", "fail"))).toBe(false);
  });
});
