"""Sidecar TTS local Kelyos — NeuTTS français (051).

Exposition HTTP minimale, bouclage uniquement :
  GET  /health  -> {"ok": true, "model": ..., "voice": ...}
  POST /speak   {"text": "...", "voice": null} -> WAV 24 kHz mono

Sans dépendance NeuTTS installée, le sidecar rend 503 avec le motif
(et la voix du navigateur prend le relais côté client — repli assumé).
"""

from __future__ import annotations

import io
import json
import os
import sys
import wave
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

HOST = "127.0.0.1"
PORT = 8765
MODEL_REPO = "neuphonic/neutts-nano-french"
SAMPLE_RATE = 24000


def _configure_espeak() -> None:
    """phonemizer a besoin de libespeak-ng ; sur Windows l'installateur
    winget/MSI ne l'expose pas dans le PATH. On pointe les variables
    PHONEMIZER_ESPEAK_* vers l'installation standard si besoin."""
    if os.environ.get("PHONEMIZER_ESPEAK_LIBRARY"):
        return
    if sys.platform != "win32":
        return
    candidates = [
        Path(r"C:\Program Files\eSpeak NG"),
        Path(r"C:\Program Files (x86)\eSpeak NG"),
    ]
    for base in candidates:
        dll = base / "libespeak-ng.dll"
        data = base / "espeak-ng-data"
        if dll.is_file():
            os.environ.setdefault("PHONEMIZER_ESPEAK_LIBRARY", str(dll))
            if data.is_dir():
                os.environ.setdefault("PHONEMIZER_ESPEAK_DATA_PATH", str(data))
            return


_configure_espeak()

_tts = None
_tts_error: str | None = None


def load_tts():
    global _tts, _tts_error
    if _tts is not None or _tts_error is not None:
        return _tts
    try:
        from neutts import NeuTTS  # type: ignore
    except Exception as e:  # pragma: no cover - dépendance optionnelle
        _tts_error = f"neutts non installé ({e}). Installe : pip install neutts"
        return None
    try:
        _tts = NeuTTS(backbone_repo=MODEL_REPO, codec_repo="neuphonic/neucodec")
    except Exception as e:  # pragma: no cover - modèle distant
        _tts_error = f"chargement {MODEL_REPO} impossible ({e})"
        return None
    return _tts


def wav_bytes(samples, sample_rate: int = SAMPLE_RATE) -> bytes:
    import struct

    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sample_rate)
        frames = b"".join(struct.pack("<h", max(-32768, min(32767, int(s * 32767)))) for s in samples)
        w.writeframes(frames)
    return buf.getvalue()


class Handler(BaseHTTPRequestHandler):
    server_version = "kelyos-tts/0.1"

    def log_message(self, *args):  # silence
        pass

    def _json(self, code: int, obj: dict) -> None:
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path != "/health":
            return self._json(404, {"ok": False, "error": "inconnu"})
        tts = load_tts()
        if tts is None:
            return self._json(503, {"ok": False, "model": MODEL_REPO, "error": _tts_error})
        return self._json(200, {"ok": True, "model": MODEL_REPO})

    def do_POST(self):
        if self.path != "/speak":
            return self._json(404, {"ok": False, "error": "inconnu"})
        try:
            length = int(self.headers.get("content-length") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > 50_000:
            return self._json(400, {"ok": False, "error": "corps invalide"})
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            return self._json(400, {"ok": False, "error": "JSON invalide"})
        text = str(payload.get("text") or "").strip()[:600]
        if not text:
            return self._json(400, {"ok": False, "error": "texte requis (600 max)"})
        tts = load_tts()
        if tts is None:
            return self._json(503, {"ok": False, "model": MODEL_REPO, "error": _tts_error})
        try:
            ref_audio = payload.get("ref_audio") or "samples/juliette.wav"
            ref_text = payload.get("ref_text") or ""
            ref_codes = tts.encode_reference(ref_audio)
            samples = tts.infer(text, ref_codes, ref_text)
        except Exception as e:  # pragma: no cover - inférence réelle
            return self._json(500, {"ok": False, "error": f"synthèse impossible ({e})"})
        body = wav_bytes(samples)
        self.send_response(200)
        self.send_header("content-type", "audio/wav")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    print(f"Kelyos TTS sidecar — {MODEL_REPO} — http://{HOST}:{PORT}")
    print("Sans `pip install neutts`, /health rend 503 et le navigateur prend le relais.")
    HTTPServer((HOST, PORT), Handler).serve_forever()
