import { beforeEach, describe, expect, it } from "vitest";
import {
  _resetVoiceSessionsForTests,
  createVoiceSession,
  endVoiceSession,
  findLiveSessionForPrincipal,
  getVoiceSession,
  voiceSessionBelongsTo,
  type VoiceSession,
} from "./sessions";

const TENANT = "tenant-a";
const PRINCIPAL = "principal-1";

beforeEach(() => _resetVoiceSessionsForTests());

describe("voice sessions — cycle de vie", () => {
  it("crée une session vivante avec TTL et horodatage", () => {
    const now = Date.parse("2026-11-13T12:00:00Z");
    const s = createVoiceSession({ tenantId: TENANT, principalId: PRINCIPAL, now });
    expect(s).not.toBeNull();
    expect(s!.tenantId).toBe(TENANT);
    expect(s!.principalId).toBe(PRINCIPAL);
    expect(s!.endedAt).toBeNull();
    expect(Date.parse(s!.expiresAt) - now).toBe(15 * 60 * 1000);
    expect(getVoiceSession(s!.id, now)).toEqual(s);
  });

  it("expire : getVoiceSession après expiresAt retourne null et purge", () => {
    const now = Date.parse("2026-11-13T12:00:00Z");
    const s = createVoiceSession({ tenantId: TENANT, principalId: PRINCIPAL, now })!;
    expect(getVoiceSession(s.id, now + 15 * 60 * 1000 + 1)).toBeNull();
  });

  it("endVoiceSession termine et rend la session inutilisable", () => {
    const s = createVoiceSession({ tenantId: TENANT, principalId: PRINCIPAL })!;
    const ended = endVoiceSession(s.id);
    expect(ended?.endedAt).not.toBeNull();
    expect(getVoiceSession(s.id)).toBeNull();
    // idempotent : une seconde terminaison ne plante pas
    expect(endVoiceSession(s.id)).toBeNull();
  });
});

describe("voice sessions — isolation tenant/principal", () => {
  const s: VoiceSession = {
    id: "s1",
    tenantId: TENANT,
    principalId: PRINCIPAL,
    createdAt: "2026-11-13T12:00:00Z",
    expiresAt: "2026-11-13T12:15:00Z",
    endedAt: null,
  };

  it("n'appartient qu'à son propre couple tenant+principal", () => {
    expect(voiceSessionBelongsTo(s, TENANT, PRINCIPAL)).toBe(true);
    expect(voiceSessionBelongsTo(s, "tenant-b", PRINCIPAL)).toBe(false);
    expect(voiceSessionBelongsTo(s, TENANT, "principal-2")).toBe(false);
    expect(voiceSessionBelongsTo(s, "tenant-b", "principal-2")).toBe(false);
  });
});

describe("voice sessions — idempotence par principal (correctif 503)", () => {
  it("findLiveSessionForPrincipal retrouve la session vivante du couple", () => {
    const s = createVoiceSession({ tenantId: TENANT, principalId: PRINCIPAL })!;
    expect(findLiveSessionForPrincipal(TENANT, PRINCIPAL)?.id).toBe(s.id);
    expect(findLiveSessionForPrincipal("tenant-b", PRINCIPAL)).toBeNull();
    expect(findLiveSessionForPrincipal(TENANT, "principal-2")).toBeNull();
  });

  it("ignore les sessions terminées ou expirées", () => {
    const now = Date.parse("2026-11-13T12:00:00Z");
    const s = createVoiceSession({ tenantId: TENANT, principalId: PRINCIPAL, now })!;
    endVoiceSession(s.id, now);
    expect(findLiveSessionForPrincipal(TENANT, PRINCIPAL, now)).toBeNull();
    const s2 = createVoiceSession({ tenantId: TENANT, principalId: PRINCIPAL, now })!;
    expect(findLiveSessionForPrincipal(TENANT, PRINCIPAL, now + 16 * 60 * 1000)).toBeNull();
    expect(s2).toBeDefined();
  });
});

describe("voice sessions — borne dure", () => {
  it("refuse la création au-delà de MAX_SESSIONS (8) sans éviction silencieuse", () => {
    const ids: string[] = [];
    for (let i = 0; i < 8; i++) {
      const s = createVoiceSession({ tenantId: TENANT, principalId: `p${i}` });
      expect(s).not.toBeNull();
      ids.push(s!.id);
    }
    // 9e session → refus (null), les 8 vivantes restent valides
    expect(createVoiceSession({ tenantId: TENANT, principalId: "p8" })).toBeNull();
    for (const id of ids) expect(getVoiceSession(id)).not.toBeNull();
    // une session terminée libère la place
    endVoiceSession(ids[0]);
    expect(createVoiceSession({ tenantId: TENANT, principalId: "p8" })).not.toBeNull();
  });
});
