/**
 * Phase 1 — Set A : tests fonctionnels de la fondation du kernel.
 *
 * Vérifient le scénario nominal des briques pures de la frontière de sécurité :
 * identifiant de corrélation, enveloppe de réponse, contrats d'entrée, erreurs
 * typées et timeout. Aucun accès réseau ni base — déterministe et hors-ligne.
 */
import { describe, it, expect } from "vitest";
import {
  normalizeCorrelationId,
  newCorrelationId,
  resolveCorrelationId,
} from "@/lib/kernel/correlation";
import { ok, fail, statusOf } from "@/lib/kernel/envelope";
import { KernelError } from "@/lib/kernel/errors";
import { mustParse, paramsToObject, PaginationSchema } from "@/lib/kernel/contracts";
import { withTimeout } from "@/lib/kernel/asyncutil";
import type { RuntimeContext } from "@/lib/kernel/types";

const ctx: RuntimeContext = { correlationId: "corr-1", receivedAt: new Date().toISOString(), auth: null };

describe("A1 · corrélation", () => {
  it("accepte un id entrant valide et le normalise", () => {
    expect(normalizeCorrelationId("  abc:DEF-123_x  ")).toBe("abc:DEF-123_x");
  });
  it("rejette un id trop long ou malveillant (injection de log)", () => {
    expect(normalizeCorrelationId("a".repeat(65))).toBeNull();
    expect(normalizeCorrelationId("bad\ninjection")).toBeNull();
    expect(normalizeCorrelationId("")).toBeNull();
  });
  it("génère un id quand absent/unsafe, jamais vide", () => {
    expect(resolveCorrelationId(null)).toHaveLength(21);
    expect(resolveCorrelationId("x".repeat(200))).toHaveLength(21);
    expect(newCorrelationId()).toMatch(/^[0-9A-Za-z_:\-.]+$/);
  });
});

describe("A2 · enveloppe", () => {
  it("produit une enveloppe de succès corrélée", () => {
    const e = ok(ctx, { hello: "world" });
    expect(e).toEqual({ ok: true, data: { hello: "world" }, correlationId: "corr-1" });
  });
  it("produit une enveloppe d'erreur sans fuite d'internes", () => {
    const e = fail(ctx, KernelError.forbidden("Refusé."));
    expect(e.ok).toBe(false);
    if (!e.ok) {
      expect(e.error).toEqual({ code: "forbidden", message: "Refusé." });
    }
  });
  it("mappe le statut et échoue fermé (500) sur une erreur inconnue", () => {
    expect(statusOf(KernelError.unauthorized())).toBe(401);
    expect(statusOf(KernelError.unavailable())).toBe(503);
    expect(statusOf(new Error("boom"))).toBe(500);
  });
});

describe("A3 · contrats d'entrée", () => {
  it("applique les valeurs par défaut du schéma de pagination", () => {
    expect(mustParse(PaginationSchema, {})).toEqual({ limit: 50 });
    expect(mustParse(PaginationSchema, { limit: "10" })).toEqual({ limit: 10 });
  });
  it("rejette une entrée malformée avec invalid_input (400)", () => {
    expect(() => mustParse(PaginationSchema, { limit: 0 })).toThrowError();
    try {
      mustParse(PaginationSchema, { limit: 999 });
      throw new Error("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(KernelError);
      expect((err as KernelError).code).toBe("invalid_input");
      expect((err as KernelError).status).toBe(400);
    }
  });
  it("convertit les paramètres d'URL en objet", () => {
    expect(paramsToObject(new URLSearchParams("limit=5&x=y"))).toEqual({ limit: "5", x: "y" });
  });
});

describe("A4 · timeout / annulation", () => {
  it("renvoie le résultat d'une opération rapide", async () => {
    await expect(withTimeout(async () => 42, { ms: 1000 })).resolves.toBe(42);
  });
  it("échoue en timeout (504) si le délai est dépassé", async () => {
    const hanging = (signal: AbortSignal) =>
      new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
      });
    await expect(withTimeout(hanging, { ms: 20 })).rejects.toMatchObject({ code: "timeout", status: 504 });
  });
  it("échoue en canceled (499) si le signal externe est déjà aborti", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const honors = (signal: AbortSignal) => {
      if (signal.aborted) throw signal.reason;
      return Promise.resolve(1);
    };
    await expect(withTimeout(honors, { ms: 1000, signal: ctrl.signal })).rejects.toMatchObject({
      code: "canceled",
    });
  });
});
