/**
 * Feature 009 (#24) — tests UNITAIRES du module pur `audit.ts` (sans base ni réseau).
 * Verrouille : ordre chronologique, continuité, légalité `canTransition`, divergence
 * d'état, corrélation, journal vide, verdict honnête, empreinte déterministe,
 * enrichissement #09 assaini, terminal résumé sans fuite de `result`.
 */
import { describe, it, expect } from "vitest";
import { reconstructAudit, attestationHash, type AuditTrail } from "./audit";
import type { MissionEvent, MissionRecord, MissionState } from "./mission";
import type { ApprovalRecord } from "./approvalstore";

function mission(overrides: Partial<MissionRecord> = {}): MissionRecord {
  return {
    id: "mission-1",
    tenantId: "tenant-A",
    principalId: "principal-1",
    correlationId: "corr-1",
    contractVersion: 1,
    request: "démo",
    state: "completed" as MissionState,
    idempotencyKey: null,
    projectId: null,
    result: null,
    error: null,
    createdAt: "2026-10-28T10:00:00.000Z",
    startedAt: "2026-10-28T10:00:01.000Z",
    updatedAt: "2026-10-28T10:00:02.000Z",
    finishedAt: "2026-10-28T10:00:02.000Z",
    ...overrides,
  };
}

function ev(id: string, type: MissionEvent["type"], fromState: MissionState | null, toState: MissionState, at: string, correlationId = "corr-1"): MissionEvent {
  return { id, missionId: "mission-1", type, fromState, toState, correlationId, at };
}

const CHAIN_OK: MissionEvent[] = [
  ev("e1", "created", null, "queued", "2026-10-28T10:00:00.000Z"),
  ev("e2", "started", "queued", "running", "2026-10-28T10:00:01.000Z"),
  ev("e3", "completed", "running", "completed", "2026-10-28T10:00:02.000Z"),
];

describe("reconstructAudit — chaîne cohérente (US1)", () => {
  it("ordonne chronologiquement et verdict consistent=true", () => {
    const trail = reconstructAudit({ mission: mission(), events: CHAIN_OK });
    expect(trail.verdict.consistent).toBe(true);
    expect(trail.verdict.issues).toHaveLength(0);
    expect(trail.entries.map((e) => e.seq)).toEqual([0, 1, 2]);
    expect(trail.entries.map((e) => e.toState)).toEqual(["queued", "running", "completed"]);
    expect(trail.attestationHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("trie indépendamment de l'ordre renvoyé par la base (newest-first)", () => {
    const trail = reconstructAudit({ mission: mission(), events: [...CHAIN_OK].reverse() });
    expect(trail.entries.map((e) => e.type)).toEqual(["created", "started", "completed"]);
    expect(trail.verdict.consistent).toBe(true);
  });
});

describe("reconstructAudit — verdicts honnêtes sur incohérences (SC-002)", () => {
  it("transition illégale → illegal_transition, sans exception", () => {
    const bad = [
      ev("e1", "created", null, "queued", "2026-10-28T10:00:00.000Z"),
      ev("e2", "completed", "queued", "completed", "2026-10-28T10:00:01.000Z"), // queued→completed interdit
    ];
    const trail = reconstructAudit({ mission: mission({ state: "completed" }), events: bad });
    expect(trail.verdict.consistent).toBe(false);
    expect(trail.verdict.issues.some((i) => i.code === "illegal_transition")).toBe(true);
  });

  it("rupture de continuité → gap", () => {
    const bad = [
      ev("e1", "created", null, "queued", "2026-10-28T10:00:00.000Z"),
      ev("e2", "started", "running", "running", "2026-10-28T10:00:01.000Z"), // part de running, attendu queued
    ];
    const trail = reconstructAudit({ mission: mission({ state: "running" }), events: bad });
    expect(trail.verdict.consistent).toBe(false);
    expect(trail.verdict.issues.some((i) => i.code === "gap")).toBe(true);
  });

  it("dernier état divergent de l'état courant → state_divergence", () => {
    const trail = reconstructAudit({ mission: mission({ state: "failed" }), events: CHAIN_OK });
    expect(trail.verdict.consistent).toBe(false);
    expect(trail.verdict.issues.some((i) => i.code === "state_divergence")).toBe(true);
  });

  it("corrélation vide → missing_correlation", () => {
    const bad = [
      ev("e1", "created", null, "queued", "2026-10-28T10:00:00.000Z", ""),
      ev("e2", "started", "queued", "running", "2026-10-28T10:00:01.000Z"),
      ev("e3", "completed", "running", "completed", "2026-10-28T10:00:02.000Z"),
    ];
    const trail = reconstructAudit({ mission: mission(), events: bad });
    expect(trail.verdict.consistent).toBe(false);
    expect(trail.verdict.issues.some((i) => i.code === "missing_correlation")).toBe(true);
  });

  it("journal vide → empty_journal, consistent=false (jamais vide=OK)", () => {
    const trail = reconstructAudit({ mission: mission(), events: [] });
    expect(trail.verdict.consistent).toBe(false);
    expect(trail.verdict.issues.some((i) => i.code === "empty_journal")).toBe(true);
  });
});

describe("attestationHash — déterminisme (SC-003)", () => {
  const base = reconstructAudit({ mission: mission(), events: CHAIN_OK });
  const reordered = reconstructAudit({ mission: mission(), events: [...CHAIN_OK].reverse() });

  it("même ensemble d'événements = même empreinte (ordre d'entrée neutre)", () => {
    expect(base.attestationHash).toBe(reordered.attestationHash);
  });

  it("altération d'un toState = empreinte différente", () => {
    const altered = reconstructAudit({
      mission: mission(),
      events: [
        ev("e1", "created", null, "queued", "2026-10-28T10:00:00.000Z"),
        ev("e2", "started", "queued", "running", "2026-10-28T10:00:01.000Z"),
        ev("e3", "completed", "running", "cancelled", "2026-10-28T10:00:02.000Z"), // altéré
      ],
    });
    expect(altered.attestationHash).not.toBe(base.attestationHash);
  });

  it("fonction pure : re-calcul sur les mêmes entrées triées = même hash", () => {
    expect(attestationHash(base.entries)).toBe(base.attestationHash);
  });
});

describe("enrichissement additif #09 + terminal (FR-009/FR-010)", () => {
  it("les approbations apparaissent assainies (ni argsHash ni identifiants internes)", () => {
    const approval = {
      id: "approval-1",
      tenantId: "tenant-A",
      missionId: "mission-1",
      correlationId: "corr-1",
      tool: "file.write",
      argsHash: "deadbeef".repeat(8),
      risk: "high" as const,
      status: "approved" as const,
      requestedBy: "principal-1",
      decidedBy: "principal-2",
      requestedAt: "2026-10-28T10:00:00.000Z",
      decidedAt: "2026-10-28T10:00:00.500Z",
      expiresAt: "2026-10-28T10:15:00.000Z",
      executedAt: null,
    } satisfies ApprovalRecord;
    const trail: AuditTrail = reconstructAudit({ mission: mission(), events: CHAIN_OK, approvals: [approval] });
    expect(trail.approvals).toHaveLength(1);
    const json = JSON.stringify(trail.approvals);
    expect(json).not.toContain("deadbeef"); // args_hash jamais exposé
    expect(json).not.toContain("principal-"); // identifiants internes jamais exposés
    expect(trail.approvals[0]).toEqual({
      tool: "file.write",
      risk: "high",
      status: "approved",
      requestedAt: "2026-10-28T10:00:00.000Z",
      decidedAt: "2026-10-28T10:00:00.500Z",
    });
  });

  it("mission sans approbation → section vide (additif conditionnel, SC-006)", () => {
    const trail = reconstructAudit({ mission: mission(), events: CHAIN_OK });
    expect(trail.approvals).toEqual([]);
  });

  it("terminal : completed → state seul ; failed → code+message depuis error ; result jamais exposé", () => {
    const done = reconstructAudit({ mission: mission({ state: "completed", result: { secret: "contenu d'outil" } }), events: CHAIN_OK });
    expect(done.terminal).toEqual({ state: "completed" });
    expect(JSON.stringify(done.terminal)).not.toContain("contenu d'outil");

    const failed = reconstructAudit({
      mission: mission({ state: "failed", error: { code: "denied", message: "Refusé par l'opérateur." } }),
      events: [
        ev("e1", "created", null, "queued", "2026-10-28T10:00:00.000Z"),
        ev("e2", "started", "queued", "running", "2026-10-28T10:00:01.000Z"),
        ev("e3", "failed", "running", "failed", "2026-10-28T10:00:02.000Z"),
      ],
    });
    expect(failed.terminal).toEqual({ state: "failed", code: "denied", message: "Refusé par l'opérateur." });
  });
});
