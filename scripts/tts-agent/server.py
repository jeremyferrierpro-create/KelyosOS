#!/usr/bin/env python3
"""KelyOS — sidecar TTS (bibliothèque de voix, ré-implémentation vocale).

API HTTP 127.0.0.1:<port> — synthèse vocale FRANÇAISE locale via Piper
(ONNX, CPU temps réel). ZÉRO dépendance tierce au-delà de `piper-tts` :
les modèles fr_FR sont résolus dans le cache Hugging Face local
(org speaches-ai) — jamais téléchargés à la volée par ce sidecar.

  GET  /health      → { ok, service, voices:[ids…] } — voix réellement
                      résolubles (modèle présent sur disque)
  POST /synthesize  → { voice, text } → 200 audio/wav (PCM16)
                      400 texte vide/trop long ou voix inconnue
                      503 voix déclarée mais modèle absent

Gouvernance : ce sidecar ne fait AUCUNE décision d'autorisation — il
est appelé uniquement par la route authentifiée /api/voice/speak de
Kelyos (loopback). La synthèse est sérialisée (un rendu à la fois) :
Piper n'est pas thread-safe et le client découpe déjà en phrases.
"""

import io
import json
import os
import sys
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LOG_DIR = ROOT / "logs"
PORT = int(os.environ.get("KELYOS_TTS_PORT", "3781"))
BIND = "127.0.0.1"

MAX_TEXT_CHARS = 2000
MAX_BODY = 16384

# id KelyOS → dossier de voix Piper (org speaches-ai, cache HF local).
# Le catalogue canonique vit dans src/lib/voice/voices.ts — cette table
# est le MIROIR exécutable : une voix listée mais sans modèle est
# rapportée indisponible par /health, jamais simulée.
VOICES = {
    "kelyos": "siwis-medium",
    "tom": "tom-medium",
    "gilles": "gilles-low",
    "mls": "mls-medium",
}

HF_HUB = Path(os.environ.get("HF_HUB_CACHE", Path.home() / ".cache" / "huggingface" / "hub"))


def log(msg: str) -> None:
    line = f"[tts-agent] {msg}"
    print(line, flush=True)
    try:
        LOG_DIR.mkdir(parents=True, exist_ok=True)
        with open(LOG_DIR / "tts-agent.log", "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except OSError:
        pass


def voice_model_path(model: str) -> Path | None:
    """Résout models--speaches-ai--piper-fr_FR-<model>/snapshots/*/model.onnx."""
    repo = HF_HUB / f"models--speaches-ai--piper-fr_FR-{model}"
    snaps = repo / "snapshots"
    if not snaps.is_dir():
        return None
    for snap in sorted(snaps.iterdir()):
        onnx = snap / "model.onnx"
        cfg = snap / "model.onnx.json"
        if onnx.is_file() and cfg.is_file():
            return onnx
    return None


class TtsEngine:
    """Charge paresseusement les voix Piper et synthétise en WAV."""

    def __init__(self) -> None:
        self._voices = {}   # voice_id -> PiperVoice
        self._failed = set()

    def available_ids(self) -> list[str]:
        return [vid for vid, m in VOICES.items() if voice_model_path(m) is not None]

    def _load(self, voice_id: str):
        if voice_id in self._voices:
            return self._voices[voice_id]
        model = VOICES.get(voice_id)
        if model is None:
            return None
        path = voice_model_path(model)
        if path is None:
            self._failed.add(voice_id)
            return None
        try:
            from piper import PiperVoice
            voice = PiperVoice.load(str(path))
            self._voices[voice_id] = voice
            log(f"voix chargée : {voice_id} ({model})")
            return voice
        except Exception as exc:  # modèle corrompu / piper absent
            self._failed.add(voice_id)
            log(f"chargement {voice_id} impossible : {exc}")
            return None

    def synthesize_wav(self, voice_id: str, text: str) -> bytes | None:
        voice = self._load(voice_id)
        if voice is None:
            return None
        buf = io.BytesIO()
        with wave.open(buf, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(voice.config.sample_rate)
            for chunk in voice.synthesize(text):
                w.writeframes(chunk.audio_int16_bytes)
        return buf.getvalue()


ENGINE = TtsEngine()


class Handler(BaseHTTPRequestHandler):
    server_version = "KelyOS-TtsAgent/1.0"
    protocol_version = "HTTP/1.1"

    def _json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        if self.path.split("?")[0] != "/health":
            self._json(404, {"ok": False, "error": "not-found"})
            return
        self._json(200, {
            "ok": True,
            "service": "kelyos-tts-agent",
            "voices": ENGINE.available_ids(),
        })

    def do_POST(self) -> None:  # noqa: N802
        if self.path.split("?")[0] != "/synthesize":
            self._json(404, {"ok": False, "error": "not-found"})
            return
        try:
            length = int(self.headers.get("content-length") or "0")
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BODY:
            self._json(400, {"ok": False, "error": "corps invalide"})
            return
        try:
            req = json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            self._json(400, {"ok": False, "error": "JSON invalide"})
            return
        voice_id = req.get("voice")
        text = req.get("text")
        if not isinstance(voice_id, str) or voice_id not in VOICES:
            self._json(400, {"ok": False, "error": "voix inconnue"})
            return
        if not isinstance(text, str) or not text.strip():
            self._json(400, {"ok": False, "error": "texte vide"})
            return
        if len(text) > MAX_TEXT_CHARS:
            self._json(400, {"ok": False, "error": "texte trop long"})
            return
        try:
            wav = ENGINE.synthesize_wav(voice_id, text.strip())
        except Exception as exc:
            log(f"synthèse {voice_id} en échec : {exc}")
            wav = None
        if wav is None:
            self._json(503, {"ok": False, "error": "voix indisponible", "voice": voice_id})
            return
        self.send_response(200)
        self.send_header("content-type", "audio/wav")
        self.send_header("content-length", str(len(wav)))
        self.end_headers()
        self.wfile.write(wav)

    def log_message(self, fmt: str, *args) -> None:  # silence les logs HTTP
        pass


def main() -> None:
    log(f"démarrage sur {BIND}:{PORT} — {len(VOICES)} voix déclarées")
    server = ThreadingHTTPServer((BIND, PORT), Handler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        log("arrêt")


if __name__ == "__main__":
    sys.exit(main())
