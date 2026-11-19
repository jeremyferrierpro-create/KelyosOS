import { describe, expect, it } from "vitest";
import { APP_ACTIONS, appAction } from "@/lib/apps/actions";
import { VOICE_CATALOGUE, voiceToolByCallName } from "./catalog-voice";
import { decideToolCall } from "./toolcall-bridge";

describe("registre des actions applicatives (FR-026)", () => {
  it("chaque action du registre est exposée dans le catalogue vocal", () => {
    for (const a of APP_ACTIONS) {
      const tool = voiceToolByCallName(a.id.replace(/\./g, "_"));
      expect(tool, `catalogue manque ${a.id}`).toBeDefined();
    }
  });

  it("lecture = statut local, écriture = gouverné (jamais declared simulé)", () => {
    for (const a of APP_ACTIONS) {
      const tool = voiceToolByCallName(a.id.replace(/\./g, "_"));
      expect(tool?.status).toBe(a.access === "read" ? "local" : "governed");
    }
  });

  it("un intent inconnu n'est jamais exécutable", () => {
    expect(appAction("crm.delete.all")).toBeUndefined();
    expect(voiceToolByCallName("crm_delete_all")).toBeUndefined();
    expect(VOICE_CATALOGUE.every((t) => ["local", "governed", "declared"].includes(t.status))).toBe(true);
  });

  it("les écritures passent par le chemin gouverné #09", () => {
    const d = decideToolCall({ name: "calendar_event_create", arguments: { title: "RDV", start: "2026-01-01T10:00" } });
    expect(d.kind).toBe("governed");
  });
});
