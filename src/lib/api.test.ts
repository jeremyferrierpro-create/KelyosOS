/**
 * Feature 046 (D-FK-02, FR-014) — contrat du client `src/lib/api.ts`.
 *
 * Ce que ce fichier fige, parce que c'est précisément là que le refus serveur se
 * transformait en mensonge à l'écran : l'ancien client renvoyait `null` sur tout
 * `!res.ok`. Un 401 devenait donc un **inventaire vide** (le composant croyait
 * « aucune clé stockée ») et un 403 un « Renseigne DATABASE_URL + ENCRYPTION_KEY ».
 * La garde était vraie, l'affichage était faux.
 *
 * Règle testée : un **refus** (400/401/403/422) est rendu comme une DÉCISION avec le
 * message et la corrélation DU SERVEUR ; une **indisponibilité** (503/500/réseau) est
 * rendue comme un ÉTAT. Aucun chemin ne renvoie `null` ni une liste vide ambiguë.
 *
 * `fetch` est stubgé : on teste ici la traduction HTTP → contrat client, pas le backend
 * (couvert par `src/app/api/settings/route.test.ts` et `src/app/api/storage/route.test.ts`,
 * puis par `e2e/settings-guard.spec.ts` pour le bout-en-bout).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { api, apiKeySettingKey, type ApiError, type ApiResult, type SettingsStatusRow } from "./api";

/** Réponse minimale : le client ne lit que `ok`, `status` et `json()`. */
function respond(status: number, body: unknown): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Enveloppe gouvernée d'erreur, telle que la produit `fail()` (`src/lib/kernel/envelope.ts`). */
function envelopeError(code: string, message: string, correlationId = "corr-1"): string {
  return JSON.stringify({ ok: false, error: { code, message }, correlationId });
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function asked(i = 0) {
  return { url: fetchMock.mock.calls[i][0] as string, init: (fetchMock.mock.calls[i][1] ?? {}) as RequestInit };
}

/** Assertion négative centrale : le refus ne se MATÉRIALISE PAS en donnée vide. */
function expectNoAmbiguousNull<T>(result: ApiResult<T>): asserts result is { ok: false; error: ApiError } {
  expect(result).not.toBeNull();
  expect(result).not.toBeUndefined();
  expect((result as { ok: boolean }).ok).toBe(false);
}

describe("046 — le client rend un refus comme un refus (SC: mensonge à l'écran corrigé)", () => {
  it("403 → refus, avec le message ET la corrélation du serveur (jamais une liste vide)", async () => {
    fetchMock.mockResolvedValue(
      respond(403, envelopeError("forbidden", "Portée manquante : settings:read", "corr-403")),
    );

    const res = await api.fetchSettingsStatus();

    expectNoAmbiguousNull(res);
    if (res.ok) throw new Error("inacceptable : un 403 aurait été rendu comme un succès");
    expect(res.error.kind).toBe("refusal");
    expect(res.error.code).toBe("forbidden");
    // Le message est celui du serveur, qui NOMME la portée — le client n'en invente pas.
    expect(res.error.message).toBe("Portée manquante : settings:read");
    expect(res.error.correlationId).toBe("corr-403");
    // Et surtout : il n'y a AUCUN `data` vide à interpréter comme « 0 clé stockée ».
    expect((res as unknown as Record<string, unknown>).data).toBeUndefined();
  });

  it("401 → refus « unauthorized » (l'anonymat n'est pas un inventaire vide)", async () => {
    fetchMock.mockResolvedValue(respond(401, envelopeError("unauthorized", "Session requise")));

    const res = await api.fetchSettingsStatus();

    expectNoAmbiguousNull(res);
    if (res.ok) throw new Error("inacceptable");
    expect(res.error.kind).toBe("refusal");
    expect(res.error.code).toBe("unauthorized");
  });

  it("422 et 400 → refus aussi (la fenêtre de clés et l'entrée client invalide sont des décisions)", async () => {
    fetchMock.mockResolvedValue(respond(422, envelopeError("unprocessable", "Clé hors fenêtre : secret.apikey.foo")));
    const unprocessable = await api.saveSecret("secret.apikey.foo", "sk-1");
    expectNoAmbiguousNull(unprocessable);
    if (!unprocessable.ok) expect(unprocessable.error.kind).toBe("refusal");

    fetchMock.mockResolvedValue(respond(400, envelopeError("invalid_input", "Le paramètre bucket n'est pas accepté")));
    const invalid = await api.getStorageUrl("dossier/fichier.png", "media");
    expectNoAmbiguousNull(invalid);
    if (!invalid.ok) expect(invalid.error.code).toBe("invalid_input");
  });

  it("Un corps d'erreur non-JSON ne fabriquerait pas un succès vide", async () => {
    fetchMock.mockResolvedValue(new Response("<html>500</html>", { status: 500, headers: { "content-type": "text/html" } }));

    const res = await api.fetchSettingsStatus();

    expectNoAmbiguousNull(res);
    if (res.ok) throw new Error("inacceptable");
    expect(res.error.kind).toBe("unavailable");
    expect(res.error.code).toBe("http_500");
    expect(res.error.message).toContain("500");
  });
});

describe("046 — une indisponibilité reste une indisponibilité", () => {
  it("503 → indisponible (et NON refus) : c'est l'état du serveur, pas une décision sur l'appelant", async () => {
    fetchMock.mockResolvedValue(respond(503, envelopeError("unavailable", "DATABASE_URL non configuré")));

    const res = await api.fetchSettingsStatus();

    expectNoAmbiguousNull(res);
    if (res.ok) throw new Error("inacceptable");
    expect(res.error.kind).toBe("unavailable");
    expect(res.error.code).toBe("unavailable");
  });

  it("500 → indisponible", async () => {
    fetchMock.mockResolvedValue(respond(500, envelopeError("internal", "Échec interne")));

    const res = await api.deleteSecret(apiKeySettingKey("openai"));

    expectNoAmbiguousNull(res);
    if (res.ok) throw new Error("inacceptable");
    expect(res.error.kind).toBe("unavailable");
  });

  it("Réseau mort → indisponible, code « network », sans corrélation inventée", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    const res = await api.fetchSettingsStatus();

    expectNoAmbiguousNull(res);
    if (res.ok) throw new Error("inacceptable");
    expect(res.error.kind).toBe("unavailable");
    expect(res.error.code).toBe("network");
    expect(res.error.message).toContain("Failed to fetch");
    expect(res.error.correlationId).toBeUndefined();
  });
});

describe("046 — succès : le client rend la donnée du serveur sans rien ajouter", () => {
  it("200 enveloppé → les lignes d'inventaire telles que servies", async () => {
    const rows: SettingsStatusRow[] = [{ key: "secret.apikey.openai", encrypted: true, updatedAt: "2026-11-02T00:00:00.000Z" }];
    fetchMock.mockResolvedValue(respond(200, { ok: true, data: rows, correlationId: "corr-ok" }));

    const res = await api.fetchSettingsStatus();

    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data).toEqual(rows);
  });

  it("200 avec payload top-level (routes de catalogue) → payload conservé tel quel", async () => {
    // Les routes catalogue gardent leur payload historique (`{engines…}`) pour ne pas casser
    // `catalogueClient.ts` ; `toResult` ne rend le contenu de `data` que lorsqu'elle existe.
    fetchMock.mockResolvedValue(respond(200, { engines: [{ id: "op" }], total: 1 }));

    const one = await api.getStorageUrl("a/b.png");

    expect(one.ok).toBe(true);
    if (one.ok) expect(one.data).toEqual({ engines: [{ id: "op" }], total: 1 });
  });
});

describe("046 — les entrées envoyées respectent le nouveau contrat serveur", () => {
  it("getStorageUrl : clé + catégorie, et JAMAIS de paramètre bucket", async () => {
    fetchMock.mockResolvedValue(respond(200, { ok: true, data: { key: "m/p.png", bucket: "bucket-media", url: "https://u", expiresInSeconds: 900 } }));

    await api.getStorageUrl("m/p.png", "media");

    const { url, init } = asked();
    expect(url).toBe("/api/storage?key=m%2Fp.png&category=media");
    expect(url).not.toMatch(/bucket=/i);
    expect(init.method).toBeUndefined();
    expect(init.credentials).toBe("same-origin");
  });

  it("getStorageUrl sans catégorie → une seule requête, sans `&` parasite", async () => {
    fetchMock.mockResolvedValue(respond(200, { ok: true, data: { key: "k", bucket: "b", url: "https://u", expiresInSeconds: 900 } }));

    await api.getStorageUrl("k");

    expect(asked().url).toBe("/api/storage?key=k");
  });

  it("saveSecret : POST avec le préfixe secret.apikey.* et isEncrypted déclaré", async () => {
    fetchMock.mockResolvedValue(respond(200, { ok: true, data: { ok: true, key: "secret.apikey.anthropic", encrypted: true } }));

    const res = await api.saveSecret(apiKeySettingKey("anthropic"), "sk-ant-xyz");

    expect(res.ok).toBe(true);
    const { url, init } = asked();
    expect(url).toBe("/api/settings");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ key: "secret.apikey.anthropic", value: "sk-ant-xyz", isEncrypted: true });
  });

  it("deleteSecret : DELETE avec la clé URL-encodée (et la valeur n'est jamais envoyée)", async () => {
    fetchMock.mockResolvedValue(respond(200, { ok: true, data: { ok: true, deleted: "secret.apikey.openai" } }));

    const res = await api.deleteSecret(apiKeySettingKey("openai"));

    expect(res.ok).toBe(true);
    const { url, init } = asked();
    expect(init.method).toBe("DELETE");
    expect(url).toBe("/api/settings?key=secret.apikey.openai");
    expect(init.body).toBeUndefined();
  });

  it("La clé d'API reste le préfixe canonique partagé avec le serveur", () => {
    expect(apiKeySettingKey("openai")).toBe("secret.apikey.openai");
    expect(apiKeySettingKey("anthropic")).toBe("secret.apikey.anthropic");
  });
});
