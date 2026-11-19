/**
 * KelyOS — AudioWorklet de capture vocale (spec 060).
 *
 * Reçoit des Float32 mono à la fréquence du contexte (typiquement 48 kHz),
 * rééchantillonne vers 16 kHz PCM16 et poste des chunks ~100 ms au thread
 * principal. Aucune dépendance, aucun envoi réseau ici — la sérialisation
 * (base64 + JSON Realtime) est faite par le composant.
 */
class VoiceCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._targetRate = 16000;
    this._ratio = sampleRate / this._targetRate; // ex. 48000/16000 = 3
    this._carry = 0; // accumulateur de phase de rééchantillonnage
    this._buf = []; // PCM16 accumulé pour le chunk courant
    this._chunkFrames = 1600; // 100 ms à 16 kHz
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel || channel.length === 0) return true;

    for (let i = 0; i < channel.length; i++) {
      this._carry += 1;
      if (this._carry >= this._ratio) {
        this._carry -= this._ratio;
        const s = Math.max(-1, Math.min(1, channel[i]));
        this._buf.push(s < 0 ? s * 0x8000 : s * 0x7fff);
      }
    }

    if (this._buf.length >= this._chunkFrames) {
      const pcm = new Int16Array(this._buf.splice(0, this._chunkFrames));
      // copie ArrayBuffer pour transfert (neutre côté worklet)
      this.port.postMessage(pcm.buffer, [pcm.buffer]);
    }
    return true;
  }
}

registerProcessor("kelyos-voice-capture", VoiceCaptureProcessor);
