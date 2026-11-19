import * as ort from "onnxruntime-web";
import { readFileSync } from "node:fs";
ort.env.wasm.wasmPaths = "file:///D:/ALL_JARVIS/aria/node_modules/onnxruntime-web/dist/";
const session = await ort.InferenceSession.create(readFileSync("public/models/silero_vad.onnx"), { executionProviders: ["wasm"] });
console.log("inputMeta:", JSON.stringify(session.inputMetadata ?? {}, null, 1).slice(0,1500));
