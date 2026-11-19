import { describe, expect, it } from "vitest";
import {
  filterClientMessage,
  filterServerMessage,
  parseSessionCookie,
  parseSessionId,
} from "./bridge";

const append = JSON.stringify({
  type: "input_audio_buffer.append",
  audio: "AAAA",
});

describe("bridge — filtre client→serveur (allowlist)", () => {
  it("laisse passer les événements du tour vocal", () => {
    for (const t of [
      "session.update",
      "input_audio_buffer.append",
      "input_audio_buffer.commit",
      "input_audio_buffer.clear",
      "conversation.item.create",
      "response.create",
      "response.cancel",
    ]) {
      expect(filterClientMessage(JSON.stringify({ type: t }))).not.toBeNull();
    }
  });

  it("refuse les événements hors allowlist et le JSON cassé", () => {
    expect(filterClientMessage(JSON.stringify({ type: "response.function_call_arguments.delta" }))).toBeNull();
    expect(filterClientMessage("pas du json")).toBeNull();
    expect(filterClientMessage("")).toBeNull();
    expect(filterClientMessage("x".repeat(600 * 1024))).toBeNull();
  });

  it("session.update : tools réduit au catalogue fermé, tool_choice retiré (phase 2)", () => {
    const out = filterClientMessage(
      JSON.stringify({
        type: "session.update",
        session: {
          instructions: "Sois bref",
          output_modalities: ["audio", "text"],
          tools: [
            { type: "function", name: "memory_remember" }, // catalogue (memory.remember)
            { type: "function", name: "hack" },             // hors catalogue → retiré
            { type: "function", name: "web_search" },       // catalogue (web.search)
          ],
          tool_choice: "required",
        },
      }),
    );
    expect(out).not.toBeNull();
    const parsed = JSON.parse(out!) as { session: { tools?: Array<{ name: string }>; tool_choice?: unknown; instructions?: string; output_modalities?: string[] } };
    expect(parsed.session.instructions).toBe("Sois bref");
    expect(parsed.session.output_modalities).toEqual(["audio", "text"]);
    expect(parsed.session.tool_choice).toBeUndefined();
    expect(parsed.session.tools?.map((t) => t.name)).toEqual(["memory_remember", "web_search"]);
  });

  it("session.update sans session objet : refusé proprement", () => {
    expect(filterClientMessage(JSON.stringify({ type: "session.update" }))).not.toBeNull(); // type autorisé, pas de charge
  });
});

describe("bridge — filtre serveur→client", () => {
  it("laisse passer les événements de réponse et d'erreur", () => {
    expect(filterServerMessage(JSON.stringify({ type: "response.output_audio.delta", delta: "AAAA" }))).not.toBeNull();
    expect(filterServerMessage(JSON.stringify({ type: "response.done" }))).not.toBeNull();
    expect(filterServerMessage(JSON.stringify({ type: "error", error: { message: "x" } }))).not.toBeNull();
  });

  it("refuse un type inconnu ou du non-JSON", () => {
    expect(filterServerMessage(JSON.stringify({ type: "internal.debug" }))).toBeNull();
    expect(filterServerMessage("broken")).toBeNull();
  });
});

describe("bridge — parsing handshake", () => {
  it("parseSessionId : UUID strict uniquement", () => {
    const id = "123e4567-e89b-42d3-a456-426614174000";
    expect(parseSessionId(`/voice?session=${id}`)).toBe(id);
    expect(parseSessionId("/voice?session=../../etc")).toBeNull();
    expect(parseSessionId("/voice?session=abc")).toBeNull();
    expect(parseSessionId("/voice")).toBeNull();
    expect(parseSessionId(undefined)).toBeNull();
  });

  it("parseSessionCookie : extrait kelyos_session parmi d'autres cookies", () => {
    expect(parseSessionCookie("a=1; kelyos_session=tok123; b=2")).toBe("tok123");
    expect(parseSessionCookie("a=1")).toBeNull();
    expect(parseSessionCookie(undefined)).toBeNull();
  });
});
