import { describe, expect, it } from "vitest";
import { normalizeEventInput } from "./calendar-input";

describe("agenda natif — validation", () => {
  it("refuse titre vide et dates invalides", () => {
    expect(() => normalizeEventInput({ title: "  ", startAt: "2026-11-12T10:00" })).toThrow(/Titre/);
    expect(() => normalizeEventInput({ title: "Test", startAt: "pas-une-date" })).toThrow(/Début|Date/);
    expect(() => normalizeEventInput({ title: "Test", startAt: "2026-11-12T12:00", endAt: "2026-11-12T10:00" })).toThrow(/précède/);
  });
  it("ignore les champs API (op, confirmed, id, accountId) et valide les UUID liés", () => {
    const v = normalizeEventInput({ op: "create", confirmed: true, id: "x", accountId: "y", title: "Démo", startAt: "2026-11-12T10:00" });
    expect(v.title).toBe("Démo");
    expect(() => normalizeEventInput({ title: "Démo", startAt: "2026-11-12T10:00", contactId: "pas-un-uuid" })).toThrow(/Contact invalide/);
  });
  it("normalise un événement valide lié CRM", () => {
    const v = normalizeEventInput({
      title: "Démo client", startAt: "2026-11-12T10:00", endAt: "2026-11-12T11:00",
      location: "Paris", contactId: "11111111-1111-4111-8111-111111111111",
    });
    expect(v.title).toBe("Démo client");
    expect(v.contactId).toBe("11111111-1111-4111-8111-111111111111");
    expect(v.endAt!.getTime()).toBeGreaterThan(v.startAt.getTime());
  });
});
