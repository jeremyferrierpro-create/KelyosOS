/**
 * Feature 025 — T011 : `connectorClient.test.ts` — le client ne dévine JAMAIS un succès.
 *
 * Promesse fail-fermé (D3) : les cinq formes du contrat sont tenues distinctes ; tout ce
 * qui ne ressemble à rien — corps HTML, JSON incomplet, trace sans durée, enveloppe sans
 * data — est `unparseable`/`null`, jamais un succès, jamais une liste vide confondue avec
 * « pas de liste ».
 */
import { describe, it, expect } from "vitest";
import { parseConnectorList, parseConnectorResult } from "./connectorClient";

const envelope = (data: unknown) => ({ ok: true, data, correlationId: "c1" });

/**
 * Le contrat § 1 rend `{connectors, generatedAt}` À LA RACINE — la liste ne se lit plus
 * dans l'enveloppe. `envelope` reste utile pour prouver qu'une enveloppe n'est PAS
 * une liste (fail-fermé).
 */
describe("parseConnectorList — fail-fermé sur la liste (forme § 1 à la racine)", () => {
  it("la forme du contrat § 1 passe, missing absent = tableau vide (jamais undefined flottant)", () => {
    const list = parseConnectorList({
      connectors: [
        { id: "llm.gemini", kind: "operator", label: "Gemini", state: "blocked", missing: ["GEMINI_API_KEY"], ops: ["models"] },
        { id: "llm.openai", kind: "product", label: "OpenAI", state: "reserved", ops: ["complete"] },
      ],
      generatedAt: "2026-11-01T12:00:00.000Z",
    });
    expect(list).not.toBeNull();
    expect(list?.connectors).toHaveLength(2);
    expect(list?.connectors[0]?.missing).toEqual(["GEMINI_API_KEY"]);
    expect(list?.connectors[1]?.missing).toEqual([]);
  });

  it("une enveloppe noyau, un corps d'erreur, une liste manquante ou un état INCONNU rendent null — jamais une liste vidée", () => {
    expect(parseConnectorList({ ok: false, error: { code: "unauthorized", message: "…", correlationId: "c" } })).toBeNull();
    // L'enveloppe `{ok:true,data:{…}}` n'est PAS la forme § 1 : le client ne la dévide pas.
    expect(parseConnectorList(envelope({ connectors: [], generatedAt: "g" }))).toBeNull();
    expect(parseConnectorList({ generatedAt: "2026-11-01T12:00:00.000Z" })).toBeNull();
    expect(
      parseConnectorList({ connectors: [{ id: "x", kind: "operator", label: "X", state: "fantôme", ops: [] }], generatedAt: "g" }),
    ).toBeNull();
    // Le piège spécialement redouté : `connectors: []` EST une liste vide honnête…
    expect(parseConnectorList({ connectors: [], generatedAt: "g" })?.connectors).toEqual([]);
  });

  it("une entrée mal formée invalide TOUTE la lecture (fail-fermé, pas de filtrage doux)", () => {
    expect(
      parseConnectorList({
        connectors: [
          { id: "ok", kind: "operator", label: "OK", state: "configured", ops: [] },
          { id: 42, kind: "operator", label: "pas une chaîne", state: "configured", ops: [] },
        ],
        generatedAt: "g",
      }),
    ).toBeNull();
  });
});

describe("parseConnectorResult — les cinq formes du contrat, jamais confondues", () => {
  it("§ 2.1 succès ok + trace complète", () => {
    const r = parseConnectorResult({
      status: 200,
      body: { status: "ok", id: "llm.gemini", op: "models", data: { models: [] }, trace: { durationMs: 412, bytes: 18321, correlationId: "c" } },
    });
    expect(r.kind).toBe("ok");
    if (r.kind === "ok") {
      expect(r.trace.durationMs).toBe(412);
      expect(r.trace.bytes).toBe(18321);
    }
  });

  it("§ 2.1 un `ok` SANS trace complète n'est pas un succès", () => {
    expect(parseConnectorResult({ status: 200, body: { status: "ok", id: "x", trace: { durationMs: "412" } } }).kind).toBe("unparseable");
  });

  it("§ 2.2 blocked 503 : NOMS des clés + message, distinct de tout refus", () => {
    const r = parseConnectorResult({
      status: 503,
      body: { status: "blocked", id: "search.serpapi", missing: ["SERPAPI_API_KEY"], retryable: false, message: "Aucune requête n'a été émise." },
    });
    expect(r.kind).toBe("blocked");
    if (r.kind === "blocked") expect(r.missing).toEqual(["SERPAPI_API_KEY"]);
  });

  it("§ 2.3 403 noyau → refused avec le motif ; 400 → invalid avec les clés ; 401 → refused", () => {
    const refused = parseConnectorResult({
      status: 403,
      body: { ok: false, error: { code: "forbidden", message: "…", details: { reason: "connector_unknown" } }, correlationId: "c" },
    });
    expect(refused.kind).toBe("refused");
    if (refused.kind === "refused") expect(refused.reason).toBe("connector_unknown");

    const invalid = parseConnectorResult({
      status: 400,
      body: { ok: false, error: { code: "invalid_input", message: "…", details: { code: "invalid_request", keys: ["url"] } }, correlationId: "c" },
    });
    expect(invalid.kind).toBe("invalid");
    if (invalid.kind === "invalid") expect(invalid.keys).toEqual(["url"]);

    expect(parseConnectorResult({ status: 401, body: { ok: false, error: { code: "unauthorized", message: "Jeton d'accès requis." } } }).kind).toBe("refused");
  });

  it("§ 2.5 erreurs de sortie typées, statut fournisseur conservé", () => {
    const r = parseConnectorResult({
      status: 502,
      body: { status: "error", code: "upstream_error", id: "x", op: "models", upstreamStatus: 429, message: "quota dépassé" },
    });
    expect(r.kind).toBe("upstream_error");
    if (r.kind === "upstream_error") {
      expect(r.code).toBe("upstream_error");
      expect(r.upstreamStatus).toBe(429);
    }
    expect(parseConnectorResult({ status: 504, body: { status: "error", code: "upstream_timeout", timeoutMs: 8000 } }).kind).toBe("upstream_error");
    expect(parseConnectorResult({ status: 413, body: { status: "error", code: "upstream_too_large", maxBytes: 1024 } }).kind).toBe("upstream_error");
  });

  it("le reste du monde est `unparseable` : HTML, texte, JSON à forme inconnue, corps vide", () => {
    expect(parseConnectorResult({ status: 200, body: "<!doctype html>proxy interdit</html>" }).kind).toBe("unparseable");
    expect(parseConnectorResult({ status: 200, body: { foo: "bar" } }).kind).toBe("unparseable");
    expect(parseConnectorResult({ status: 500, body: null }).kind).toBe("unparseable");
  });
});
