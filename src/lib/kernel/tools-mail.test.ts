import { describe, expect, it } from "vitest";
import { buildDefaultRegistry } from "./tools";
import { MAIL_TOOLS } from "./tools-mail";

describe("outils Mail gouvernés — catalogue d'actions locales du système IA", () => {
  it("les 15 outils Mail sont enregistrés dans le registre serveur", () => {
    const registry = buildDefaultRegistry();
    for (const t of MAIL_TOOLS) expect(registry.get(t.id)?.description.length).toBeGreaterThan(10);
    expect(MAIL_TOOLS.map((t) => t.id).sort()).toEqual([
      "mail.agenda", "mail.archive", "mail.delete", "mail.event-create", "mail.event-delete", "mail.event-get", "mail.event-update",
      "mail.list", "mail.read", "mail.read-state", "mail.spam", "mail.star", "mail.trash", "mail.unread-state", "mail.unstar",
    ]);
  });
  it("lecture et agenda sont read-only ; suppression et écritures agenda exigent approbation (high-risk)", () => {
    const registry = buildDefaultRegistry();
    expect(registry.get("mail.list")?.readOnly).toBe(true);
    expect(registry.get("mail.read")?.readOnly).toBe(true);
    expect(registry.get("mail.agenda")?.readOnly).toBe(true);
    expect(registry.get("mail.event-get")?.readOnly).toBe(true);
    expect(registry.get("mail.delete")?.risk).toBe("high");
    expect(registry.get("mail.event-create")?.risk).toBe("high");
    expect(registry.get("mail.event-update")?.risk).toBe("high");
    expect(registry.get("mail.event-delete")?.risk).toBe("high");
    expect(registry.get("mail.archive")?.risk).toBe("medium");
  });
  it("aucun outil d'envoi direct : l'envoi reste reply + revue + validation", () => {
    expect([...buildDefaultRegistry().keys()].filter((k) => k.startsWith("mail."))).not.toContain("mail.send");
  });
});
