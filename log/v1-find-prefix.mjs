import { readFileSync } from "node:fs";

const TX = "C:/Users/jerem/.qoder/projects/D--ALL_JARVIS-aria/77dbf384-5d35-4174-bf74-f6b0ae5711b6.jsonl";
const TARGET = "D:/ALL_JARVIS/aria/specs/CHANTIERS.md";

let opening = null;
for (const line of readFileSync(TX, "utf8").split("\n")) {
  if (!line.includes("call_f458cef8017049fda5d502ac")) continue;
  let rec; try { rec = JSON.parse(line); } catch { continue; }
  const blocks = rec?.message?.content;
  if (!Array.isArray(blocks)) continue;
  for (const b of blocks) if (b?.type === "tool_use" && b.id === "call_f458cef8017049fda5d502ac") opening = b.input?.new_string ?? null;
}
const row = opening.split("\n")[0];
const raw = readFileSync(TARGET, "utf8");
const lines = raw.split("\n");
const tailIdx = lines.findIndex((l) => l.startsWith("---probe-routes.log"));
const tail = lines[tailIdx].replace(/\r$/, "");
const tailBody = tail.replace(/^---/, "");
console.log("row len", row.length, "tail len", tail.length);
console.log("row inclut tailBody ?", row.includes(tailBody));
console.log("row se termine par tailBody ?", row.endsWith(tailBody));
const at = row.indexOf(tailBody);
console.log("index de tailBody dans row :", at);
if (at > 0) console.log("prefix consomme :", JSON.stringify(row.slice(at - 60, at)));
