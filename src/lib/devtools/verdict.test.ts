/**
 * Feature 020 (P055) — T015 : verdict du résultat PERSISTÉ (module PUR).
 *
 * Verrouille FR-002 (aucun succès sans verdict relu), FR-004 (l'attente humaine
 * n'est pas un refus — défaut mesuré T005), FR-017 (messages serveurs rendus tels quels).
 */
import { describe, expect, it } from "vitest";
import { interpretToolResult, needsHumanDecision, toolSaysSuccess, type MissionLike } from "./verdict";

const AT = "2026-10-29T10:00:00.000Z";

function mission(over: Partial<MissionLike> = {}): MissionLike {
  return {
    id: "m-1",
    correlationId: "c-1",
    state: "completed",
    result: null,
    error: null,
    createdAt: AT,
    finishedAt: AT,
    ...over,
  };
}

/** Enveloppe réellement persistée par `recordTerminal` : `{ audit, output }`. */
function persisted(output: unknown, audit: Record<string, unknown> = {}): unknown {
  return { audit: { tool: "code.execute", risk: "medium", readOnly: true, real: true, ...audit }, output };
}

describe("devtools/verdict — attente humaine ≠ refus (défaut mesuré T005)", () => {
  it("une mission `awaiting_approval` N'EST JAMAIS rendue comme un rejet", () => {
    const v = interpretToolResult(
      mission({ state: "awaiting_approval", result: null, finishedAt: null }),
    );
    expect(v.kind).toBe("awaiting-decision");
    expect(v.kind).not.toBe("governed-refusal");
    expect(v.title).toContain("aucun octet écrit");
    expect(needsHumanDecision(v)).toBe(true);
    expect(v.lines.join(" ")).toContain("n'a PAS été appelé");
  });

  it("un refus humain persisté (`denied`) est un refus gouverné, pas une erreur d'exécution", () => {
    const v = interpretToolResult(
      mission({
        state: "failed",
        error: { code: "denied", message: "Écriture à risque refusée par décision humaine." },
      }),
    );
    expect(v.kind).toBe("governed-refusal");
    expect(v.title).toBe("Refusé par décision humaine");
    // FR-017 : le message serveur est rendu à l'identique.
    expect(v.message).toBe("Écriture à risque refusée par décision humaine.");
    expect(needsHumanDecision(v)).toBe(false);
  });
});

describe("devtools/verdict — refus gouverné persisté", () => {
  it("rend le code et le message tels que persistés", () => {
    const v = interpretToolResult(
      mission({ state: "failed", error: { code: "forbidden", message: "Écriture interdite dans node_modules/ ou .git/." } }),
    );
    expect(v.kind).toBe("governed-refusal");
    expect(v.code).toBe("forbidden");
    expect(v.lines).toContain("message : Écriture interdite dans node_modules/ ou .git/.");
  });

  it("une mission annulée est un refus gouverné, sans résultat substitué", () => {
    const v = interpretToolResult(mission({ state: "cancelled", error: null }));
    expect(v.kind).toBe("governed-refusal");
    expect(v.code).toBe("cancelled");
    expect(v.lines.join(" ")).toContain("Aucun résultat simulé");
  });

  it("un état non terminal (ou inconnu du client) n'est jamais un succès", () => {
    for (const state of ["queued", "running", "reconnaissable_par_personne"]) {
      const v = interpretToolResult(mission({ state, result: null, finishedAt: null }));
      expect(v.kind, state).toBe("incomplete");
    }
  });
});

describe("devtools/verdict — succès uniquement sur verdict relu", () => {
  it("code.execute `ok:true` relu → succès, sortie console et valeur retournée rendues", () => {
    const v = interpretToolResult(
      mission({
        result: persisted({ tool: "code.execute", real: true, ok: true, output: "1024", result: "undefined", durationMs: 7 }),
      }),
    );
    expect(v.kind).toBe("success");
    expect(v.title).toContain("ok relu");
    expect(v.lines).toContain("1024");
    expect(v.durationMs).toBe(7);
    expect(v.tool).toBe("code.execute");
  });

  it("code.execute `ok:false` → ERREUR D'EXÉCUTION RÉELLE, distincte d'un refus du gouvernail", () => {
    const v = interpretToolResult(
      mission({
        result: persisted({ tool: "code.execute", real: true, ok: false, output: "avant", error: "ReferenceError: z is not defined", durationMs: 3 }),
      }),
    );
    expect(v.kind).toBe("runtime-error");
    expect(v.message).toBe("ReferenceError: z is not defined");
    expect(v.lines.some((l) => l.startsWith("✗ "))).toBe(true);
  });

  it("test.run `ok:false` avec résumé réel reste une exécution réelle (tests rouges)", () => {
    const v = interpretToolResult(
      mission({
        result: persisted({ tool: "test.run", real: true, ok: false, summary: "12 passed, 2 failed", durationMs: 8_412, output: "FAIL src/x.test.ts" }),
      }),
    );
    expect(v.kind).toBe("runtime-error");
    expect(v.lines).toContain("résumé : 12 passed, 2 failed");
    expect(v.durationMs).toBe(8_412);
  });

  it("file.write `ok:true` → succès avec les octets écrits réellement relus", () => {
    const v = interpretToolResult(
      mission({ result: persisted({ tool: "file.write", real: true, ok: true, subpath: "notes/a.txt", bytesWritten: 12 }) }),
    );
    expect(v.kind).toBe("success");
    expect(v.lines).toContain("octets écrits : 12");
  });

  it("system.info et project.analyze (sans champ `ok`) sont reconnus sur identité + real:true", () => {
    expect(toolSaysSuccess("system.info", { real: true })).toBe("unmarked");
    const sys = interpretToolResult(
      mission({ result: persisted({ tool: "system.info", real: true, platform: "win32", nodeVersion: "v22.1.0" }) }),
    );
    expect(sys.kind).toBe("success");
    expect(sys.lines.some((l) => l.includes("win32"))).toBe(true);
    const proj = interpretToolResult(
      mission({ result: persisted({ tool: "project.analyze", real: true, fileCount: 41, dirCount: 9, totalBytes: 128, markers: { readme: true }, truncated: false }) }),
    );
    expect(proj.kind).toBe("success");
    expect(proj.lines[0]).toBe("fichiers : 41 · répertoires : 9");
  });

  it("un `ok` autre que vrai (absent, chaîne, null) ne devient JAMAIS un succès", () => {
    expect(toolSaysSuccess("code.execute", { ok: "true" })).toBe("no");
    expect(toolSaysSuccess(null, { result: 1 })).toBe("unknown");
    expect(toolSaysSuccess("code.execute", { real: true })).toBe("unmarked");
    const v = interpretToolResult(mission({ result: persisted({ tool: "code.execute", ok: "true" }) }));
    expect(v.kind).toBe("runtime-error");
    const none = interpretToolResult(mission({ result: persisted({ tool: "code.execute", stdout: "x" }) }));
    expect(none.kind).toBe("incomplete");
  });

  it("`completed` sans résultat persisté → incomplete, pas de succès par défaut", () => {
    expect(interpretToolResult(mission({ result: null })).kind).toBe("incomplete");
    expect(interpretToolResult(mission({ result: { audit: {} } })).kind).toBe("incomplete");
    expect(interpretToolResult(mission({ result: persisted({ something: "else" }) })).kind).toBe("incomplete");
  });

  it("la durée retombe sur l'audit serveur quand l'outil n'en publie pas", () => {
    const v = interpretToolResult(
      mission({ result: persisted({ tool: "system.info", real: true }, { durationMs: 42 }) }),
    );
    expect(v.durationMs).toBe(42);
  });

  it("le verbatim de l'erreur n'est jamais adouci (FR-017)", () => {
    const raw = "SQLITE_BUSY: database is locked";
    const v = interpretToolResult(mission({ result: persisted({ tool: "test.run", real: true, ok: false, error: raw }) }));
    expect(v.message).toBe(raw);
    expect(v.lines.join(" ")).toContain(raw);
  });
});
