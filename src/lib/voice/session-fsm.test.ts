import { describe, expect, it } from "vitest";
import {
  isListening,
  isSpeaking,
  transition,
  type VoiceEvent,
  type VoiceState,
} from "./session-fsm";

describe("session-fsm — transitions légales", () => {
  const legal: Array<[VoiceState, VoiceEvent, VoiceState]> = [
    ["idle", "start", "listening"],
    ["idle", "end", "ended"],
    ["listening", "utterance-end", "thinking"],
    ["listening", "error", "idle"],
    ["listening", "end", "ended"],
    ["thinking", "response-start", "speaking"],
    ["thinking", "tool-call", "waiting-approval"],
    ["thinking", "barge-in", "interrupted"],
    ["thinking", "error", "idle"],
    ["thinking", "end", "ended"],
    ["speaking", "response-end", "listening"],
    ["speaking", "barge-in", "interrupted"],
    ["speaking", "error", "idle"],
    ["speaking", "end", "ended"],
    ["waiting-approval", "approve", "thinking"],
    ["waiting-approval", "reject", "listening"],
    ["waiting-approval", "end", "ended"],
    ["interrupted", "utterance-end", "thinking"],
    ["interrupted", "end", "ended"],
  ];

  it.each(legal)("%s + %s → %s", (from, ev, to) => {
    const r = transition(from, ev);
    expect(r.state).toBe(to);
    expect(r.accepted).toBe(true);
  });
});

describe("session-fsm — transitions illégales refusées sans effet", () => {
  const illegal: Array<[VoiceState, VoiceEvent]> = [
    ["idle", "utterance-end"],
    ["idle", "response-start"],
    ["idle", "barge-in"],
    ["idle", "tool-call"],
    ["idle", "approve"],
    ["idle", "reject"],
    ["listening", "response-start"],
    ["listening", "tool-call"],
    ["listening", "approve"],
    ["listening", "barge-in"], // pas de réponse à couper : événement sans objet
    ["thinking", "utterance-end"],
    ["thinking", "response-end"],
    ["thinking", "approve"],
    ["speaking", "utterance-end"],
    ["speaking", "tool-call"],
    ["speaking", "approve"],
    ["waiting-approval", "utterance-end"],
    ["waiting-approval", "response-start"],
    ["waiting-approval", "barge-in"], // une approbation ne s'improvise pas
    ["interrupted", "start"],
    ["interrupted", "response-start"],
    ["ended", "start"],
    ["ended", "end"],
    ["ended", "barge-in"],
  ];

  it.each(illegal)("%s + %s → refusé, état inchangé", (from, ev) => {
    const r = transition(from, ev);
    expect(r.state).toBe(from);
    expect(r.accepted).toBe(false);
  });
});

describe("session-fsm — prédicats", () => {
  it("isListening : listening et interrupted seulement", () => {
    expect(isListening("listening")).toBe(true);
    expect(isListening("interrupted")).toBe(true);
    expect(isListening("thinking")).toBe(false);
    expect(isListening("speaking")).toBe(false);
    expect(isListening("waiting-approval")).toBe(false);
    expect(isListening("idle")).toBe(false);
    expect(isListening("ended")).toBe(false);
  });

  it("isSpeaking : speaking seulement", () => {
    expect(isSpeaking("speaking")).toBe(true);
    expect(isSpeaking("thinking")).toBe(false);
    expect(isSpeaking("listening")).toBe(false);
  });
});
