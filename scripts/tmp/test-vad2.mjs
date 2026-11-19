import * as ort from "onnxruntime-web";
import { readFileSync } from "node:fs";
ort.env.wasm.wasmPaths = "file:///D:/ALL_JARVIS/aria/node_modules/onnxruntime-web/dist/";
const session = await ort.InferenceSession.create(readFileSync("public/models/silero_vad.onnx"), { executionProviders: ["wasm"] });
// lit le WAV 16k PCM16 mono
const wav = readFileSync("samples/juliette-16k.wav");
// parse header minimal : data chunk
let off = 12, dataOff = -1, dataLen = 0;
while (off + 8 <= wav.length) {
  const id = wav.toString("ascii", off, off + 4);
  const sz = wav.readUInt32LE(off + 4);
  if (id === "data") { dataOff = off + 8; dataLen = sz; break; }
  off += 8 + sz + (sz % 2);
}
const pcm = new Int16Array(wav.buffer, wav.byteOffset + dataOff, dataLen / 2);
let state = new Float32Array(2 * 128);
const probs = [];
for (let i = 0; i + 512 <= pcm.length; i += 512) {
  const frame = new Float32Array(512);
  for (let j = 0; j < 512; j++) frame[j] = pcm[i + j] / 0x8000;
  const out = await session.run({
    input: new ort.Tensor("float32", frame, [1, 512]),
    state: new ort.Tensor("float32", state.slice(), [2, 1, 128]),
    sr: new ort.Tensor("int64", BigInt64Array.from([16000n]), [1]),
  });
  probs.push(out.output.data[0]);
  state = new Float32Array(out.stateN.data);
}
const hi = probs.filter(p => p > 0.5).length;
console.log(`trames=${probs.length} speech>0.5: ${hi} (${(100*hi/probs.length).toFixed(0)}%) max=${Math.max(...probs).toFixed(2)}`);
console.log("premieres probs:", probs.slice(0, 10).map(p=>p.toFixed(2)).join(" "));
console.log("milieu:", probs.slice(40, 50).map(p=>p.toFixed(2)).join(" "));
let mx=0; for(let i=0;i<pcm.length;i++){const a=Math.abs(pcm[i]); if(a>mx)mx=a;}
console.log("pcm len",pcm.length,"max",mx,"first8",Array.from(pcm.slice(0,8)));
