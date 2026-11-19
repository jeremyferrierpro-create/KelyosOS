import { describe, expect, it } from "vitest";
import { APPS, APP_MAP, DOCK_GROUPS, DOCK_APP_GROUP } from "@/lib/apps";
import { parseAccountsResponse } from "@/lib/mailAccountsClient";

describe("049 — navigation et messagerie", () => {
  it("ajoute Mail et Agenda sans retirer les onze applications (+ production 042, 051 inchangé)", () => {
    // 049 admettait 15 (13 ateliers + mail + agenda) ; 042 a ajouté `production` → 14.
    // 051 n'ajoute AUCUNE app (boutons Jarvis dans Window/Dock/Desktop existants, APPS inchangé).
    expect(APPS).toHaveLength(14);
    expect(APP_MAP.mail.name).toBe("Mail");
    expect(APP_MAP.calendar.name).toBe("Agenda");
    expect(DOCK_APP_GROUP.calendar).toBe("gestion");
  });
  it("classe toutes les applications dans un des six espaces 051 (Gestion/Projet/IA/Outils/Pilotage/Système)", () => {
    expect(DOCK_GROUPS.map(g => g.label)).toEqual(["Gestion", "Projet", "IA", "Outils", "Pilotage", "Système"]);
    for (const app of APPS) expect(DOCK_GROUPS.some(g => g.id === DOCK_APP_GROUP[app.id])).toBe(true);
    expect(DOCK_APP_GROUP.workspaces).toBe("projet");
    expect(DOCK_APP_GROUP.mail).toBe("gestion");
    expect(DOCK_APP_GROUP.code).toBe("outils");
  });
  it("accepte la vraie vue serveur avec provider et scopes, mais refuse un secret", () => {
    const a = { id: "a", provider: "gmail", email: "a@example.com", label: null, state: "connected", isDefault: true, connectedAt: null, lastAuthError: null, scopes: ["https://www.googleapis.com/auth/calendar", "https://www.googleapis.com/auth/calendar.events"] };
    const envelope = (account: unknown) => ({ accounts: [account], oauth: { configured: true, reason: null, redirectUri: "http://127.0.0.1/callback" } });
    expect(parseAccountsResponse(envelope(a)).ok).toBe(true);
    expect(parseAccountsResponse(envelope({ ...a, refreshToken: "secret" })).ok).toBe(false);
  });
});
