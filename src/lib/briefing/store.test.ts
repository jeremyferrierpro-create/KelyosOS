import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * specs/070 T007 — dépôt briefing : dédup auto par contrainte, versioning,
 * isolation (WHERE tenant+principal), bornes. Drizzle mocké par chaînes
 * thenables — on vérifie les DÉCISIONS, pas le SQL.
 */

// --- faux Drizzle : chaque terminal (limit/orderBy/await) résout la file ---
const q = vi.hoisted(() => {
  function chain(result: unknown): Record<string, unknown> {
    const p = Promise.resolve(result);
    return {
      then: p.then.bind(p),
      catch: p.catch.bind(p),
      finally: p.finally.bind(p),
      limit: () => Promise.resolve(result),
      orderBy: () => ({ limit: () => Promise.resolve(result) }),
    };
  }
  return { chain };
});

const dbState = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],   // chaque select() consomme une entrée
  insertRows: [] as unknown[],
  insertError: null as unknown,
  lastSet: null as Record<string, unknown> | null,
  selectCalls: 0,
}));

const fakeDb = vi.hoisted(() => ({
  select: vi.fn(() => ({
    from: () => ({
      where: () => {
        const rows = dbState.selectQueue[dbState.selectCalls] ?? dbState.selectQueue[dbState.selectQueue.length - 1] ?? [];
        dbState.selectCalls++;
        return q.chain(rows);
      },
    }),
  })),
  insert: vi.fn(() => ({
    values: () => ({
      returning: () =>
        dbState.insertError
          ? Promise.reject(dbState.insertError)
          : Promise.resolve(dbState.insertRows),
    }),
  })),
  update: vi.fn(() => ({
    set: (v: Record<string, unknown>) => {
      dbState.lastSet = v;
      return { where: () => Promise.resolve() };
    },
  })),
}));

vi.mock("@/lib/db", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  return {
    ...actual,
    isDatabaseConfigured: () => true,
    getDb: () => fakeDb,
  };
});

import {
  assertBriefingId, finishBriefing, insertGenerating, toRecord, toSummary,
} from "./store";
import type { VoiceBriefingRow } from "@/lib/db/schema";

const ID = { tenantId: "t1", principalId: "p1" };
const DATE = "2026-02-01";

function row(partial: Partial<VoiceBriefingRow> = {}): VoiceBriefingRow {
  return {
    id: "b1", tenantId: "t1", principalId: "p1", kind: "briefing",
    localDate: DATE, triggerKind: "auto", version: 1, status: "generating",
    facts: {}, sections: [], spoken: "", model: "converse", sources: [],
    error: null, createdAt: new Date("2026-02-01T08:00:00Z"), finishedAt: null,
    ...partial,
  } as VoiceBriefingRow;
}

beforeEach(() => {
  vi.clearAllMocks();
  dbState.selectQueue = [];
  dbState.insertRows = [];
  dbState.insertError = null;
  dbState.lastSet = null;
  dbState.selectCalls = 0;
});

describe("toRecord / toSummary", () => {
  it("toRecord expose les champs métier", () => {
    const rec = toRecord(row({ status: "ready", spoken: "Bonjour." }));
    expect(rec.status).toBe("ready");
    expect(rec.spoken).toBe("Bonjour.");
    expect(rec.localDate).toBe(DATE);
  });
  it("toSummary tronque spoken et omet facts/sections", () => {
    const sum = toSummary(row({ spoken: "x".repeat(500) }));
    expect(sum.spoken).toHaveLength(280);
    expect("facts" in sum).toBe(false);
    expect("sections" in sum).toBe(false);
    expect(sum.id).toBe("b1");
  });
});

describe("assertBriefingId", () => {
  it("accepte un uuid, refuse le reste", () => {
    expect(assertBriefingId("123e4567-e89b-42d3-a456-426614174000")).toBe("123e4567-e89b-42d3-a456-426614174000");
    expect(() => assertBriefingId("pas-un-uuid")).toThrow();
  });
});

describe("insertGenerating — dédup auto", () => {
  it("auto existant → returned, aucun insert", async () => {
    dbState.selectQueue = [[row({ status: "ready" })]]; // findAutoForDay
    const out = await insertGenerating(ID, "briefing", DATE, "auto");
    expect(out.existing).toBe(true);
    expect(out.row.status).toBe("ready");
    expect(fakeDb.insert).not.toHaveBeenCalled();
  });

  it("auto absent → insert version=1 status generating", async () => {
    dbState.selectQueue = [[]]; // findAutoForDay → rien (pas de select version pour auto)
    dbState.insertRows = [row({ status: "generating" })];
    const out = await insertGenerating(ID, "briefing", DATE, "auto");
    expect(out.existing).toBe(false);
    expect(fakeDb.insert).toHaveBeenCalledTimes(1);
  });

  it("auto + violation 23505 en course → returned existant", async () => {
    dbState.selectQueue = [[], [row({ status: "ready" })]]; // findAuto → [] puis re-find → existant
    dbState.insertError = Object.assign(new Error("dup"), { code: "23505" });
    const out = await insertGenerating(ID, "briefing", DATE, "auto");
    expect(out.existing).toBe(true);
  });

  it("manual → version = max+1", async () => {
    // select 1 = findAuto? non — manual saute findAutoForDay ; select 1 = version query
    dbState.selectQueue = [[{ v: 2 }]];
    dbState.insertRows = [row({ triggerKind: "manual", version: 3 })];
    const out = await insertGenerating(ID, "briefing", DATE, "manual");
    expect(out.existing).toBe(false);
    expect(out.row.version).toBe(3);
  });
});

describe("finishBriefing", () => {
  it("borne spoken à 4000 et pose finishedAt", async () => {
    await finishBriefing("b1", { status: "ready", spoken: "y".repeat(5000), sources: [] });
    expect((dbState.lastSet?.spoken as string).length).toBe(4000);
    expect(dbState.lastSet?.status).toBe("ready");
    expect(dbState.lastSet?.finishedAt).toBeInstanceOf(Date);
  });
});
