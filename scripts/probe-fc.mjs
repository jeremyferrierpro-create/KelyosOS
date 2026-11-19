import WebSocket from "ws";
const ws = new WebSocket("ws://127.0.0.1:8080/v1/realtime");
let step = 0;
ws.on("open", () => {});
ws.on("message", (d) => {
  const m = JSON.parse(d.toString());
  const t = m.type;
  if (t === "response.output_item.done" && m.item?.type === "function_call") {
    console.log("FUNCTION_CALL:", m.item.name, String(m.item.arguments).slice(0,120));
  }
  if (["response.created","response.done","error","session.created","session.updated"].includes(t)) {
    console.log("<<", t, m.error ? JSON.stringify(m.error).slice(0,200) : "");
  }
  if (t === "session.created" && step === 0) {
    step = 1;
    ws.send(JSON.stringify({type:"session.update",session:{
      instructions:"Tu es Kelyos. Quand on te demande l'heure, appelle system_info.",
      tools:[{type:"function",name:"system_info",description:"État des moteurs",parameters:{type:"object",properties:{}}}],
      output_modalities:["text"],
    }}));
  } else if (t === "session.updated") {
    ws.send(JSON.stringify({type:"conversation.item.create",item:{type:"message",role:"user",content:[{type:"input_text",text:"Quelle est l'heure et l'état des systèmes ?"}]}}));
    ws.send(JSON.stringify({type:"response.create"}));
  } else if (t === "response.done") process.exit(0);
});
setTimeout(()=>{console.log("TIMEOUT");process.exit(1)},30000);
