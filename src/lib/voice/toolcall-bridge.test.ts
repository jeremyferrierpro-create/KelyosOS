import { describe, expect, it } from "vitest";
import { decideToolCall, parseFunctionCallEvent, proposalFingerprint } from "./toolcall-bridge";

describe("parseFunctionCallEvent", () => {
  it("extrait name + arguments JSON d'un output_item function_call", () => {
    const r = parseFunctionCallEvent({
      type: "response.output_item.done",
      item: { type: "function_call", name: "web.search", arguments: '{"query":"meteo pamiers"}' },
    });
    expect(r).toEqual({ name: "web.search", arguments: { query: "meteo pamiers" } });
  });

  it("null pour les autres types d'items et JSON cassé", () => {
    expect(parseFunctionCallEvent({ type: "response.output_item.done", item: { type: "message" } })).toBeNull();
    expect(parseFunctionCallEvent({ type: "response.done" })).toBeNull();
    expect(parseFunctionCallEvent({
      type: "response.output_item.done",
      item: { type: "function_call", name: "x", arguments: "{cassé" },
    })).toBeNull();
  });

  it("capture call_id et accepte les noms realtime à underscores", () => {
    const r = parseFunctionCallEvent({
      type: "response.output_item.done",
      item: { type: "function_call", name: "memory_remember", call_id: "call_abc", arguments: '{"key":"k","value":"v"}' },
    });
    expect(r?.callId).toBe("call_abc");
    const d = decideToolCall(r!);
    expect(d.kind).toBe("local"); // memory_remember → memory.remember
  });
});

describe("decideToolCall — routage gouverné", () => {
  it("local → exécution locale", () => {
    const d = decideToolCall({ name: "memory.remember", arguments: { key: "ville", value: "Pamiers" } });
    expect(d.kind).toBe("local");
    if (d.kind === "local") expect(d.params.value).toBe("Pamiers");
  });

  it("governed → proposition #09 avec fingerprint, JAMAIS d'exécution", () => {
    const d = decideToolCall({ name: "web.search", arguments: { query: "actualités IA" } });
    expect(d.kind).toBe("governed");
    if (d.kind === "governed") {
      expect(d.proposal.intent).toBe("web.search");
      expect(d.proposal.fingerprint).toMatch(/^v1-[0-9a-f]+$/);
    }
  });

  it("hors catalogue → rejet explicite", () => {
    const d = decideToolCall({ name: "os.format_disk", arguments: {} });
    expect(d.kind).toBe("rejected");
    if (d.kind === "rejected") expect(d.reason).toContain("hors catalogue");
  });

  it("params invalides → rejet avant routage", () => {
    const d = decideToolCall({ name: "web.search", arguments: { query: "x".repeat(500) } });
    expect(d.kind).toBe("rejected");
    const d2 = decideToolCall({ name: "web.search", arguments: {} });
    expect(d2.kind).toBe("rejected");
  });

  it("declared → signalé honnêtement", () => {
    const d = decideToolCall({ name: "mcp.connector.call", arguments: { connector: "notion", tool: "search" } });
    expect(d.kind).toBe("declared");
  });
});

describe("proposalFingerprint — idempotence", () => {
  it("stable quel que soit l'ordre des params", () => {
    const a = proposalFingerprint("os.app.open", { app: "mail", x: "1" });
    const b = proposalFingerprint("os.app.open", { x: "1", app: "mail" });
    expect(a).toBe(b);
    expect(proposalFingerprint("os.app.open", { app: "mail" })).not.toBe(a);
  });
});
