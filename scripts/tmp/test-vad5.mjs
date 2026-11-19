import * as ort from "onnxruntime-web";
import { readFileSync } from "node:fs";
ort.env.wasm.wasmPaths = "file:///D:/ALL_JARVIS/aria/node_modules/onnxruntime-web/dist/";
const session = await ort.InferenceSession.create(readFileSync("public/models/silero_vad_16k_op15.onnx"), { executionProviders: ["wasm"] });
async function probe(frame, state) {
  const out = await session.run({
    input: new ort.Tensor("float32", frame, [1, frame.length]),
    state: new ort.Tensor("float32", state.slice(), [2, 1, 128]),
    sr: new ort.Tensor("int64", BigInt64Array.from([16000n]), []),
  });
  return { p: out.output.data[0], s: new Float32Array(out.stateN.data) };
}
// test 1: silence
let st = new Float32Array(256);
let r = await probe(new Float32Array(512), st); console.log("silence:", r.p);
// test 2: constante forte
r = await probe(new Float32Array(512).fill(0.9), r.s); console.log("const 0.9:", r.p);
// test 3: bruit uniforme
const rnd = new Float32Array(512); for (let i=0;i<512;i++) rnd[i]=(Math.random()*2-1)*0.8;
r = await probe(rnd, r.s); console.log("noise:", r.p);
// test 4: signal réel (premières 512 du wav)
const wav = readFileSync("samples/juliette-16k.wav");
let off=12,do_=-1,dl=0;
while(off+8<=wav.length){const id=wav.toString("ascii",off,off+4),sz=wav.readUInt32LE(off+4);if(id==="data"){do_=off+8;dl=sz;break;}off+=8+sz+(sz%2);}
const pcm=new Int16Array(wav.buffer,wav.byteOffset+do_,dl/2);
const real=new Float32Array(512); for(let j=0;j<512;j++) real[j]=pcm[j]/0x8000;
r = await probe(real, r.s); console.log("real frame0:", r.p);
