/**
 * Spec 060 / T022 — contrat HTTP de `POST /api/voice/brief`.
 *
 * Prouvé ici (ce que les modules purs ne voient pas) :
 *   - `voice:read` exigé, session exigée — dépôt jamais appelé sans eux ;
 *   - opt-out `voice.brief.enabled` → `disabled: true`, AUCUNE réclamation
 *     consommée et aucune lecture de notifications ;
 *   - la réclamation datée est atomique : un second appel le même jour rend
 *     `alreadySpoken` sans recompiler ;
 *   - aucun fait urgent → `brief: null` ET la réclamation est remboursée
 *     (supprimée) pour que le jour ne soit pas « brûlé » sans énonciation ;
 *   - des faits → brief compilé, une seule fois.
 *
 * `resolveAuth` est mocké ; `requireScope`, `runGuarded`, `compileBrief` et
 * `isNotificationVisible` restent RÉELS. Le dépôt notifications est simulé ;
 * `getDb` est remplacé par un faux `settings` en mémoire (la table est un
 * simple KV clé/valeur — la chaîne drizzle est stubée à ses trois formes
 * utilisées par la route).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { listNotifications, type NotificationRow } from "@/lib/notifications/repository";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/notifications/repository", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, listNotifications: vi.fn() };
});

const resolveAuthMock = vi.mocked(resolveAuth);
const listMock = vi.mocked(listNotifications);

const TENANT = "11111111-1111-4111-8111-111111111111";
const PRINCIPAL = "22222222-2222-4222-8222-222222222222";

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "espace-reel", name: "Espace réel", isDemo: false, createdAt: now },
    principal: { id: PRINCIPAL, tenantId: TENANT, label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: PRINCIPAL, tenantId: TENANT, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function req(): NextRequest {
  return new NextRequest("http://localhost/api/voice/brief", { method: "POST", headers: { host: "localhost" } });
}

function notifRow(over: Partial<NotificationRow> = {}): NotificationRow {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    kind: "invoice_overdue",
    dedupeKey: "erp_documents:x:invoice_overdue",
    title: "Facture FA-2026-0001 en retard de paiement",
    body: null,
    severity: "urgent",
    entityKind: "document",
    entityId: "e1",
    projectId: null,
    asOf: "2026-11-14",
    createdAt: "2026-11-14T08:00:00.000Z",
    readAt: null,
    dismissedAt: null,
    revokedAt: null,
    state: "unread",
    ...over,
  };
}

// --- Faux `settings` : la table est un KV ; on stubbe la chaîne drizzle ----

interface FakeDb {
  db: unknown;
  rows: Map<string, string>;
  deletes: number;
}

function fakeDb(initial: Record<string, string> = {}): FakeDb {
  const rows = new Map(Object.entries(initial));
  const state: FakeDb = { db: null, rows, deletes: 0 };

  const chain = {
    // select().from().where().limit()
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            // La route ne sélectionne que `voice.brief.enabled` : on rend la
            // valeur configurée pour cette clé, rien sinon.
            const v = rows.get("voice.brief.enabled");
            return v === undefined ? [] : [{ value: v }];
          },
        }),
      }),
    }),
    // insert().values().onConflictDoNothing().returning()
    insert: () => ({
      values: (v: { key: string; value: string }) => ({
        onConflictDoNothing: () => ({
          returning: async () => {
            if (rows.has(v.key)) return [];
            rows.set(v.key, v.value);
            return [{ key: v.key }];
          },
        }),
      }),
    }),
    // delete().where() — le faux ne peut pas évaluer le SQL. Ordre réel de la
    // route : purge hygiénique AVANT `listNotifications`, remboursement de la
    // clé APRÈS. `listMock` sert de repère : un delete postérieur à la lecture
    // est le remboursement → on retire les clés `spoken.` pour de vrai.
    delete: () => {
      state.deletes += 1;
      return {
        where: async () => {
          if (listMock.mock.calls.length > 0) {
            for (const k of [...rows.keys()]) {
              if (k.startsWith("voice.brief.claim.")) rows.delete(k);
            }
          }
          return { rowCount: 1 };
        },
      };
    },
  };
  state.db = chain;
  return state;
}

let dbState: FakeDb;

vi.mock("@/lib/db", () => ({
  isDatabaseConfigured: () => true,
  getDb: () => dbState.db,
}));

beforeEach(() => {
  resolveAuthMock.mockReset();
  listMock.mockReset();
  dbState = fakeDb();
});

describe("POST /api/voice/brief — gardes", () => {
  it("sans session → 401, rien n'est lu ni réclamé", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const res = await POST(req());
    expect(res.status).toBe(401);
    expect(listMock).not.toHaveBeenCalled();
    expect(dbState.rows.size).toBe(0);
  });

  it("session sans voice:read → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.voiceWrite]));
    const res = await POST(req());
    expect(res.status).toBe(403);
    expect(listMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/voice/brief — cycle de vie", () => {
  it("opt-out : disabled=true, aucune réclamation, aucune lecture", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.voiceRead]));
    dbState = fakeDb({ "voice.brief.enabled": "false" });
    const res = await POST(req());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.disabled).toBe(true);
    expect(body.brief).toBeNull();
    expect(listMock).not.toHaveBeenCalled();
    // Aucune clé de réclamation consommée.
    expect([...dbState.rows.keys()].some((k) => k.startsWith("voice.brief.claim."))).toBe(false);
  });

  it("faits urgents → brief servi une fois ; second appel → alreadySpoken", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.voiceRead]));
    listMock.mockResolvedValue({
      notifications: [notifRow()],
      count: 1,
      truncated: false,
      unread: 1,
    });

    const res1 = await POST(req());
    const b1 = await res1.json();
    expect(res1.status).toBe(200);
    expect(b1.brief).not.toBeNull();
    expect(b1.brief.items[0].title).toContain("Facture");
    expect(b1.alreadySpoken).toBe(false);

    const res2 = await POST(req());
    const b2 = await res2.json();
    expect(b2.alreadySpoken).toBe(true);
    expect(b2.brief).toBeNull();
  });

  it("aucun fait urgent → brief null ET réclamation remboursée (jour non brûlé)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.voiceRead]));
    listMock.mockResolvedValue({ notifications: [], count: 0, truncated: false, unread: 0 });

    const res = await POST(req());
    const body = await res.json();
    expect(body.brief).toBeNull();
    expect(body.alreadySpoken).toBe(false);
    // 2 deletes : la purge hygiénique des anciennes réclamations PUIS le
    // remboursement de la clé du jour — aucune clé `spoken.` restante.
    expect(dbState.deletes).toBe(2);
    expect([...dbState.rows.keys()].some((k) => k.startsWith("voice.brief.claim."))).toBe(false);
  });

  it("notifications dismissées non visibles → ignorées par le compilateur", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.voiceRead]));
    listMock.mockResolvedValue({
      notifications: [notifRow({ state: "dismissed", dismissedAt: "2026-11-14T09:00:00.000Z", readAt: "2026-11-14T08:30:00.000Z" })],
      count: 1,
      truncated: false,
      unread: 0,
    });
    const res = await POST(req());
    const body = await res.json();
    expect(body.brief).toBeNull();
  });
});
