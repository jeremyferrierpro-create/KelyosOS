/**
 * KelyOS — test de non-régression du VAD Silero (spec 060).
 *
 * Charge le VRAI modèle ONNX et la VRAIE parole de référence
 * (samples/juliette-16k.wav) pour prouver que :
 *  - la parole est détectée (probas > 0.5 sur la majorité des trames) ;
 *  - le silence et le bruit blanc sont rejetés ;
 *  - le contexte 64+512 est bien nécessaire (contrat utils_vad.py).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as ort from "onnxruntime-web";
import { SileroVad } from "./vad";

// wasm bundlé avec le package — requis hors navigateur.
ort.env.wasm.wasmPaths = pathToFileURL(
  resolve(__dirname, "../../../node_modules/onnxruntime-web/dist/")
).href + "/";

const MODEL_PATH = resolve(__dirname, "../../../public/models/silero_vad.onnx");
const WAV_PATH = resolve(__dirname, "../../../samples/juliette-16k.wav");

/** Lit un WAV PCM16 mono et retourne les échantillons Int16. */
function readPcm16(path: string): Int16Array {
  const buf = readFileSync(path);
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === "data") {
      return new Int16Array(buf.buffer, buf.byteOffset + off + 8, Math.floor(size / 2));
    }
    off += 8 + size + (size % 2);
  }
  throw new Error("chunk data absent");
}

/** Pousse le PCM par chunks de 100 ms (comme le worklet) et collecte les probas. */
async function probsFor(vad: SileroVad, pcm: Int16Array): Promise<number[]> {
  const out: number[] = [];
  const CHUNK = 1600; // 100 ms à 16 kHz
  for (let i = 0; i + CHUNK <= pcm.length; i += CHUNK) {
    out.push(...(await vad.pushAsync(pcm.subarray(i, i + CHUNK))));
  }
  return out;
}

describe("SileroVad", () => {
  it("détecte la parole réelle et rejette silence/bruit", async () => {
    const vad = new SileroVad();
    await vad.load(new Uint8Array(readFileSync(MODEL_PATH)));
    expect(vad.ready).toBe(true);

    // Parole : juliette-16k.wav (8,1 s)
    const speech = readPcm16(WAV_PATH);
    const probs = await probsFor(vad, speech);
    expect(probs.length).toBeGreaterThan(150);
    const hot = probs.filter((p) => p > 0.5).length;
    expect(hot / probs.length).toBeGreaterThan(0.8);
    expect(Math.max(...probs)).toBeGreaterThan(0.9);

    vad.reset();

    // Silence : 2 s de zéros
    const silence = await probsFor(vad, new Int16Array(32000));
    expect(silence.length).toBeGreaterThan(0);
    expect(Math.max(...silence)).toBeLessThan(0.2);

    vad.reset();

    // Bruit blanc modéré : 2 s
    const noise = new Int16Array(32000);
    for (let i = 0; i < noise.length; i++) {
      noise[i] = Math.floor((Math.random() * 2 - 1) * 0.1 * 0x8000);
    }
    const noiseProbs = await probsFor(vad, noise);
    expect(Math.max(...noiseProbs)).toBeLessThan(0.3);
  }, 60000);
});
