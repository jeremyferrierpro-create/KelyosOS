/**
 * KelyOS — VAD Silero côté client (spec 060, boucle full-duplex).
 *
 * Silero VAD v5 en ONNX, exécuté en WebAssembly dans le navigateur —
 * local, CPU, aucun envoi réseau. Entrée : PCM 16 kHz mono ; sortie :
 * probabilité de parole par trame de 32 ms (512 échantillons).
 *
 * Le modèle est stateful : `state`/`stateN` [2,1,128] sont conservés
 * entre les appels (`reset()` les remet à zéro — fin de tour ou
 * barge-in pour ne pas contaminer la détection suivante).
 */
import * as ort from "onnxruntime-web";

const FRAME_SAMPLES = 512; // 32 ms à 16 kHz — fenêtre glissante
const CONTEXT_SAMPLES = 64; // contexte exigé par le ONNX : input = 64 + 512
const STATE_SIZE = 2 * 128;

export class SileroVad {
  private session: ort.InferenceSession | null = null;
  private state = new Float32Array(STATE_SIZE);
  private context = new Float32Array(CONTEXT_SAMPLES);
  private pending = new Float32Array(0);
  private inputName = "input";
  private stateName = "state";
  private srName = "sr";
  private outName = "output";
  private stateOutName = "stateN";

  /** Charge le modèle une seule fois. Throws si ONNX indisponible. */
  async load(model: string | Uint8Array = "/models/silero_vad.onnx"): Promise<void> {
    if (this.session) return;
    if (typeof window !== "undefined") {
      ort.env.wasm.wasmPaths = "/ort/";
    }
    ort.env.wasm.numThreads = 1; // VAD = charge légère, un thread suffit
    const opts = { executionProviders: ["wasm" as const] };
    this.session =
      typeof model === "string"
        ? await ort.InferenceSession.create(model, opts)
        : await ort.InferenceSession.create(model, opts);
    // Noms réels du graphe (robustesse selon la version du ONNX).
    const ins = this.session.inputNames;
    const outs = this.session.outputNames;
    this.inputName = ins.find((n) => /input|audio|x/i.test(n)) ?? ins[0];
    this.stateName = ins.find((n) => /state/i.test(n) && !/N$/.test(n)) ?? ins[1];
    this.srName = ins.find((n) => /sr|sample/i.test(n)) ?? ins[ins.length - 1];
    this.outName = outs.find((n) => /out|prob/i.test(n)) ?? outs[0];
    this.stateOutName = outs.find((n) => /state/i.test(n)) ?? outs[outs.length - 1];
  }

  get ready(): boolean {
    return this.session !== null;
  }

  /**
   * Pousse des échantillons PCM 16 kHz (Float32 [-1,1] ou Int16) et
   * retourne les probabilités de parole pour chaque trame de 32 ms
   * complétée. Async : l'inférence wasm est awaitée, les trames sont
   * traitées en série (le modèle est stateful — l'ordre compte).
   */
  async pushAsync(samples: Float32Array | Int16Array): Promise<number[]> {
    if (!this.session) return [];
    const floats =
      samples instanceof Int16Array
        ? Float32Array.from(samples, (v) => v / 0x8000)
        : samples;
    const merged = new Float32Array(this.pending.length + floats.length);
    merged.set(this.pending);
    merged.set(floats, this.pending.length);

    const probs: number[] = [];
    let offset = 0;
    while (offset + FRAME_SAMPLES <= merged.length) {
      const frame = merged.slice(offset, offset + FRAME_SAMPLES);
      // Le ONNX Silero attend contexte(64) + fenêtre(512) = 576 échantillons
      // (utils_vad.py : x = cat([context, x])). Sans ce contexte la sortie
      // reste ~0 — défaut mesuré le 13/11 sur parole réelle.
      const input = new Float32Array(CONTEXT_SAMPLES + FRAME_SAMPLES);
      input.set(this.context, 0);
      input.set(frame, CONTEXT_SAMPLES);
      const feeds: Record<string, ort.Tensor> = {
        [this.inputName]: new ort.Tensor("float32", input, [1, input.length]),
        [this.stateName]: new ort.Tensor("float32", this.state.slice(), [2, 1, 128]),
        [this.srName]: new ort.Tensor("int64", BigInt64Array.from([BigInt(16000)]), []),
      };
      const out = await this.session.run(feeds);
      const prob = (out[this.outName].data as Float32Array)[0];
      probs.push(prob);
      const newState = out[this.stateOutName]?.data as Float32Array | undefined;
      if (newState && newState.length === STATE_SIZE) this.state = new Float32Array(newState);
      // contexte = 64 derniers échantillons de la fenêtre traitée
      this.context = frame.slice(FRAME_SAMPLES - CONTEXT_SAMPLES);
      offset += FRAME_SAMPLES;
    }
    this.pending = merged.slice(offset);
    return probs;
  }

  reset(): void {
    this.state = new Float32Array(STATE_SIZE);
    this.context = new Float32Array(CONTEXT_SAMPLES);
    this.pending = new Float32Array(0);
  }
}
