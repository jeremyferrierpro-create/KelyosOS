import { describe, expect, it } from "vitest";
import { arm, consume, clear, isPending, type ExpectedContextStore } from "./expected-context";

const mk = (): ExpectedContextStore => ({ current: null });

describe("EXPECTED_CONTEXT", () => {
  it("arme puis consomme la réponse comme contexte", () => {
    const s = mk();
    arm(s, "user_name", "Nouveau prénom ?", 1000, 30_000);
    expect(isPending(s, 2000)).toBe(true);
    const r = consume(s, "Kelyos", 3000);
    expect(r).toEqual({ type: "consumed", kind: "user_name", value: "Kelyos" });
    expect(s.current).toBeNull();
  });

  it("une attente = une seule réponse (pas de réarmement automatique)", () => {
    const s = mk();
    arm(s, "choice", "Lequel ?", 0, 30_000);
    consume(s, "bureau", 1000);
    expect(consume(s, "encore une phrase", 2000)).toEqual({ type: "none" });
  });

  it("expire au-delà du TTL — jamais d'attente éternelle", () => {
    const s = mk();
    arm(s, "choice", "Lequel ?", 0, 10_000); // plancher 1s, plafond 120s
    expect(consume(s, "trop tard", 11_000)).toEqual({ type: "expired" });
    expect(s.current).toBeNull();
  });

  it("borne le TTL entre 1s et 120s", () => {
    const s = mk();
    const c = arm(s, "confirm", "OK ?", 0, 999_999);
    expect(c.expiresAt).toBe(120_000);
  });

  it("clear() purge une attente armée", () => {
    const s = mk();
    arm(s, "user_name", "Nom ?", 0);
    clear(s);
    expect(consume(s, "x", 100)).toEqual({ type: "none" });
  });
});
