import { describe, expect, it } from "vitest";
import { sanitizeFailure, FAILURE_KINDS } from "./failure-journal";

describe("journal d'échecs — sanitize (FR-015)", () => {
  it("accepte les kinds de la liste fermée", () => {
    for (const kind of FAILURE_KINDS) {
      expect(sanitizeFailure({ kind, ref: "mcp.connector.call" })?.kind).toBe(kind);
    }
  });

  it("refuse un kind inconnu — jamais de kind deviné", () => {
    expect(sanitizeFailure({ kind: "crash", ref: "x" })).toBeNull();
    expect(sanitizeFailure({ kind: "", ref: "x" })).toBeNull();
  });

  it("refuse une ref vide et borne ref/detail", () => {
    expect(sanitizeFailure({ kind: "route_error", ref: "  " })).toBeNull();
    const f = sanitizeFailure({ kind: "route_error", ref: "x".repeat(500), detail: "d".repeat(900) });
    expect(f?.ref.length).toBe(120);
    expect(f?.detail.length).toBe(300);
  });

  it("normalise les espaces et accepte detail absent", () => {
    const f = sanitizeFailure({ kind: "execute_failed", ref: "  web.search  ", detail: "  HTTP   500  " });
    expect(f).toEqual({ kind: "execute_failed", ref: "web.search", detail: "HTTP 500" });
  });
});
