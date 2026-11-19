import WebSocket from "ws";
import { voiceToolDefinitions } from "../src/lib/voice/catalog-voice.ts";
const ws = new WebSocket("ws://127.0.0.1:8080/v1/realtime");
const tools = voiceToolDefinitions();
console.log("tools:", tools.length, tools[0]?.name);
let step = 0;
ws.on("open", () => console.log("open"));
ws.on("message", (d) => {
  const m = JSON.parse(d.toString());
  console.log("<<", m.type, m.error ? JSON.stringify(m.error).slice(0,300) : "");
  if (m.type === "session.created" && step === 0) {
    step = 1;
    ws.send(JSON.stringify({ type: "session.update", session: {
      instructions: "Tu es Kelyos.",
      tools,
      output_modalities: ["audio", "text"],
    }}));
    console.log(">> session.update AVEC tools");
  } else if (m.type === "session.updated" || m.type === "error") {
    process.exit(0);
  }
});
setTimeout(() => { console.log("TIMEOUT"); process.exit(1); }, 15000);
