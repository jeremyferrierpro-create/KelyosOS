/**
 * Feature 009 (#24) — tests UNITAIRES du parseur client `parseAuditResponse`
 * (fonction PURE, sans réseau). Verrouille la projection sûre : aucune valeur
 * inventée, code d'issue non contractuel normalisé, absence de fuite (le client
 * ne réinvente jamais `args_hash`/`result`).
 */
import { describe, it, expect } from "vitest";
import { parseAuditResponse, AuditError } from "./auditClient";

const TRAIL = {
  ok: true,
  correlationId: "corr",
  data: {
    audit: {
      missionId: "m1",
      correlationId: "corr",
      entries: [
        { seq: 0, at: "2026-10-28T10:00:00.000Z", type: "created", fromState: null, toState: "queued", correlationId: "corr", origin: "lifecycle" },
        { seq: 1, at: "2026-10-28T10:00:01.000Z", type: "started", fromState: "queued", toState: "running", correlationId: "corr", origin: "lifecycle" },
      ],
      approvals: [{ tool: "file.write", risk: "high", status: "approved", requestedAt: "x", decidedAt: "y" }],
      terminal: { state: "running" },
      verdict: { consistent: true, issues: [] },
      attestationHash: "abc123",
    },
  },
};

describe("parseAuditResponse — projection sûre", () => {
  it("projette une réponse valide sans inventer de valeur", () => {
    const t = parseAuditResponse(TRAIL);
    expect(t.missionId).toBe("m1");
    expect(t.entries).toHaveLength(2);
    expect(t.entries[0].fromState).toBeNull();
    expect(t.approvals[0].tool).toBe("file.write");
    expect(t.verdict.consistent).toBe(true);
    expect(t.attestationHash).toBe("abc123");
  });

  it("normalise un code d'issue non contractuel en 'gap' (jamais de code inconnu rendu)", () => {
    const t = parseAuditResponse({
      ok: true,
      data: { audit: { ...TRAIL.data.audit, verdict: { consistent: false, issues: [{ code: "MALFORMED", detail: "d" }] } } },
    });
    expect(t.verdict.issues[0].code).toBe("gap");
  });

  it("ok:false / forme inattendue → AuditError (aucune valeur par défaut silencieuse)", () => {
    expect(() => parseAuditResponse({ ok: false, error: { code: "not_found", message: "x" } })).toThrow(AuditError);
    expect(() => parseAuditResponse({})).toThrow(AuditError);
    expect(() => parseAuditResponse(null)).toThrow(AuditError);
  });

  it("ne réinvente jamais args_hash ni result : un champ absent de la vue reste absent", () => {
    const t = parseAuditResponse(TRAIL);
    const json = JSON.stringify(t);
    expect(json).not.toContain("argsHash");
    expect(json).not.toContain("args_hash");
    expect(t.approvals[0]).not.toHaveProperty("argsHash");
  });
});
