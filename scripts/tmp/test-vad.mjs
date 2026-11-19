import * as ort from "onnxruntime-web";
import { readFileSync } from "node:fs";
ort.env.wasm.wasmPaths = "file:///D:/ALL_JARVIS/aria/node_modules/onnxruntime-web/dist/";
const buf = readFileSync("public/models/silero_vad.onnx");
const session = await ort.InferenceSession.create(buf, { executionProviders: ["wasm"] });
console.log("inputs:", JSON.stringify(session.inputNames));
console.log("outputs:", JSON.stringify(session.outputNames));
// inspect dims via input metadata not exposed; try canonical silero v5 feeds
const feeds = {
  input: new ort.Tensor("float32", new Float32Array(512), [1, 512]),
  state: new ort.Tensor("float32", new Float32Array(2 * 1 * 128), [2, 1, 128]),
  sr: new ort.Tensor("int64", BigInt64Array.from([16000n]), [1]),
};
const out = await session.run(feeds);
for (const [k, v] of Object.entries(out)) console.log(k, v.dims, Array.from(v.data.slice(0, 4)));
