import { beforeEach, describe, expect, it, vi } from "vitest";

/** specs/070 T025 — store de l'overlay briefing : openToday/openById/
 *  refreshHistory contre fetch mocké. */
import { useBriefing } from "./useBriefing";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

function jsonResponse(data: unknown, status = 200) {
  return Promise.resolve({
    ok: status < 400,
    status,
    json: () => Promise.resolve({ ok: status < 400, data }),
  } as Response);
}

beforeEach(() => {
  fetchMock.mockReset();
  useBriefing.setState({ open: false, currentId: null, detail: null, history: [], loading: false, error: null });
});

describe("useBriefing", () => {
  it("openToday charge l'artefact du jour et l'ouvre", async () => {
    fetchMock
      .mockReturnValueOnce(jsonResponse({ briefing: { id: "b1", kind: "briefing", spoken: "Bonjour.", localDate: "2026-02-01" } }))
      .mockReturnValueOnce(jsonResponse({ briefings: [] }));
    await useBriefing.getState().openToday("briefing");
    const s = useBriefing.getState();
    expect(s.open).toBe(true);
    expect(s.currentId).toBe("b1");
    expect(s.detail?.spoken).toBe("Bonjour.");
    expect(fetchMock).toHaveBeenCalledWith("/api/voice/briefings/today?kind=briefing");
  });

  it("openToday sans artefact → detail null, pas d'erreur", async () => {
    fetchMock
      .mockReturnValueOnce(jsonResponse({ briefing: null }))
      .mockReturnValueOnce(jsonResponse({ briefings: [] }));
    await useBriefing.getState().openToday("debriefing");
    const s = useBriefing.getState();
    expect(s.open).toBe(true);
    expect(s.detail).toBeNull();
    expect(s.error).toBeNull();
  });

  it("openById charge le détail complet", async () => {
    fetchMock.mockReturnValueOnce(jsonResponse({ briefing: { id: "b9", sections: [{ key: "s", title: "S", text: "t", ok: true }] } }));
    await useBriefing.getState().openById("b9");
    expect(useBriefing.getState().detail?.id).toBe("b9");
    expect(fetchMock).toHaveBeenCalledWith("/api/voice/briefings/b9");
  });

  it("erreur HTTP → error nommée, jamais de throw", async () => {
    fetchMock.mockReturnValueOnce(jsonResponse({ error: { message: "HTTP 503" } }, 503));
    await useBriefing.getState().openToday();
    expect(useBriefing.getState().error).toBe("HTTP 503");
  });
});
