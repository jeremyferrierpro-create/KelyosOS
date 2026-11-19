#!/usr/bin/env python3
"""Spike T003b — tool calling + interruption (response.cancel) sur /v1/realtime."""
import asyncio, base64, json, time
import websockets

WS_URL = "ws://127.0.0.1:8080/v1/realtime"

TOOLS = [{
    "type": "function",
    "name": "get_weather",
    "description": "Retourne la météo d'une ville",
    "parameters": {
        "type": "object",
        "properties": {"city": {"type": "string"}},
        "required": ["city"],
    },
}]


async def main():
    async with websockets.connect(WS_URL, max_size=64 * 1024 * 1024) as ws:
        got_done = asyncio.Event()
        fn_call = None
        events = {}

        async def receiver():
            nonlocal fn_call
            async for raw in ws:
                try:
                    ev = json.loads(raw)
                except Exception:
                    continue
                t = ev.get("type", "?")
                events[t] = events.get(t, 0) + 1
                if t == "response.output_item.added":
                    item = ev.get("item", {})
                    if item.get("type") == "function_call":
                        fn_call = item
                        print(f"[tools] function_call: {item.get('name')} args={item.get('arguments')}")
                if t in ("response.done", "error"):
                    print(f"[tools] {t}")
                    got_done.set()

        rt = asyncio.create_task(receiver())
        await asyncio.sleep(0.5)
        await ws.send(json.dumps({
            "type": "session.update",
            "session": {
                "instructions": "Tu es Kelyos. Utilise les outils quand nécessaire. Réponds en français.",
                "output_modalities": ["text"],
                "tools": TOOLS,
            },
        }))
        await asyncio.sleep(0.3)

        # 1) message texte → doit déclencher le tool call
        await ws.send(json.dumps({
            "type": "conversation.item.create",
            "item": {"type": "message", "role": "user",
                     "content": [{"type": "input_text", "text": "Quelle est la météo à Paris ?"}]},
        }))
        await ws.send(json.dumps({"type": "response.create"}))
        await asyncio.wait_for(got_done.wait(), timeout=120)
        rt.cancel()
        await asyncio.sleep(0.3)

        print(f"[tools] function_call reçu: {json.dumps(fn_call, ensure_ascii=False)[:300] if fn_call else 'NON'}")

        # 2) interruption : relance une réponse puis cancel après le 1er delta
        if fn_call:
            call_id = fn_call.get("call_id") or fn_call.get("id")
            # on continue la conversation avec le résultat de l'outil pour tester le 2e tour
            await ws.send(json.dumps({
                "type": "conversation.item.create",
                "item": {"type": "function_call_output", "call_id": call_id, "output": "18°C, ciel dégagé"},
            }))
            # interruption : on demande une longue réponse puis on cancel vite
            await ws.send(json.dumps({
                "type": "conversation.item.create",
                "item": {"type": "message", "role": "user",
                         "content": [{"type": "input_text", "text": "Raconte-moi en détail l'histoire de Paris."}]},
            }))
            await ws.send(json.dumps({"type": "response.create"}))
            await asyncio.sleep(1.0)  # laisser partir le début
            t_cancel = time.time()
            await ws.send(json.dumps({"type": "response.cancel"}))
            # attendre un event d'annulation ou un nouveau response.done
            try:
                ev = json.loads(await asyncio.wait_for(ws.recv(), timeout=30))
                print(f"[barge] après cancel: {ev.get('type')} en {(time.time()-t_cancel)*1000:.0f} ms")
            except asyncio.TimeoutError:
                print("[barge] aucun event après cancel (30 s)")

asyncio.run(main())
