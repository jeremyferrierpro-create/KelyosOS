#!/usr/bin/env python3
"""Spike T003 — client /v1/realtime LFM3-Audio sur llama-server.

Mesure : connexion, session.created (débit modèle), latence premier chunk
audio, durée audio reçue, événements tool call, VRAM (via nvidia-smi externe).
"""
import asyncio, base64, json, sys, time, wave, audioop

import websockets

WS_URL = "ws://127.0.0.1:8080/v1/realtime"
WAV = "samples/juliette-16k.wav"   # PCM16 mono 16 kHz
OUT = "samples/spike-reply.pcm"
TARGET_RATE = 16000
CHUNK_MS = 200  # envoi par blocs de 200 ms


def read_pcm(path):
    w = wave.open(path, "rb")
    assert w.getnchannels() == 1 and w.getsampwidth() == 2, "PCM16 mono requis"
    rate, data = w.getframerate(), w.readframes(w.getnframes())
    w.close()
    if rate != TARGET_RATE:
        # conversion simple par audioop ratecv
        data, _ = audioop.ratecv(data, 2, 1, rate, TARGET_RATE, None)
    return TARGET_RATE, data


async def main():
    rate, pcm = read_pcm(WAV)
    print(f"[spike] audio={len(pcm)/2/TARGET_RATE:.1f}s @ {rate}Hz")

    t0 = time.time()
    async with websockets.connect(WS_URL, max_size=64 * 1024 * 1024) as ws:
        connect_ms = (time.time() - t0) * 1000
        print(f"[spike] ws connect: {connect_ms:.0f} ms")

        events = {}
        first_audio_ts = None
        audio_bytes = bytearray()
        transcript_deltas = []
        done = asyncio.Event()

        async def receiver():
            nonlocal first_audio_ts
            async for raw in ws:
                try:
                    ev = json.loads(raw)
                except Exception:
                    continue
                t = ev.get("type", "?")
                events[t] = events.get(t, 0) + 1
                if t == "session.created":
                    s = ev.get("session", {})
                    ir = s.get("audio", {}).get("input", {}).get("format", {}).get("rate")
                    orr = s.get("audio", {}).get("output", {}).get("format", {}).get("rate")
                    print(f"[spike] session.created input_rate={ir} output_rate={orr}")
                elif t == "response.output_audio.delta":
                    if first_audio_ts is None:
                        first_audio_ts = time.time()
                    audio_bytes.extend(base64.b64decode(ev.get("delta", "")))
                elif t == "response.output_text.delta":
                    transcript_deltas.append(ev.get("delta", ""))
                elif t in ("response.done", "error"):
                    print(f"[spike] {t}: {json.dumps(ev, ensure_ascii=False)[:400]}")
                    if t == "response.done":
                        done.set()
                elif t not in ("session.updated",):
                    print(f"[spike] evt {t}: {json.dumps(ev, ensure_ascii=False)[:200]}")

        rt = asyncio.create_task(receiver())

        # attendre session.created puis configurer
        await asyncio.sleep(0.5)
        await ws.send(json.dumps({
            "type": "session.update",
            "session": {
                "instructions": "Tu es Kelyos, un assistant vocal français. Réponds brièvement à la voix.",
                "output_modalities": ["audio", "text"],
            },
        }))
        await asyncio.sleep(0.3)

        # stream audio par chunks de 200 ms
        chunk = TARGET_RATE * 2 * CHUNK_MS // 1000  # bytes PCM16
        sent_start = time.time()
        for i in range(0, len(pcm), chunk):
            await ws.send(json.dumps({
                "type": "input_audio_buffer.append",
                "audio": base64.b64encode(pcm[i:i + chunk]).decode(),
            }))
            await asyncio.sleep(CHUNK_MS / 1000)
        sent_end = time.time()
        print(f"[spike] audio envoyé en {(sent_end - sent_start)*1000:.0f} ms")

        await ws.send(json.dumps({"type": "input_audio_buffer.commit"}))
        await ws.send(json.dumps({"type": "response.create"}))

        try:
            await asyncio.wait_for(done.wait(), timeout=180)
        except asyncio.TimeoutError:
            print("[spike] TIMEOUT 180 s sans response.done")

        rt.cancel()
        if first_audio_ts:
            print(f"[spike] PREMIER CHUNK AUDIO: {(first_audio_ts - sent_end)*1000:.0f} ms après fin d'envoi")
        print(f"[spike] audio reçu: {len(audio_bytes)/2/24000:.1f}s PCM16@24k")
        print(f"[spike] texte: {''.join(transcript_deltas)[:300]}")
        print(f"[spike] events: {events}")
        if audio_bytes:
            with open(OUT, "wb") as f:
                f.write(audio_bytes)
            print(f"[spike] PCM sauvé: {OUT}")

asyncio.run(main())
