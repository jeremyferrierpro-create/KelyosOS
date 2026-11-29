import { NextRequest, NextResponse } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { SCOPE } from "@/lib/kernel/types";
import { sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { transcribeWav } from "@/lib/voice/stt-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/voice/transcribe — STT local (VoiceStudio / faster-whisper).
 *
 * Le navigateur envoie l'utterance en WAV (PCM16 16 kHz mono) ; on la
 * relaie à VoiceStudio `POST /v1/audio/transcriptions` (protocole
 * OpenAI, backend par défaut `127.0.0.1:3900` — `KELYOS_STT_URL` peut
 * le remplacer) et on renvoie `{ text }`. Boucle locale uniquement,
 * timeout borné, taille bornée — jamais de repli silencieux : une
 * panne STT est une erreur nommée.
 */
const MAX_BYTES = 8 * 1024 * 1024; // ~4 min de PCM16 16 kHz

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceRead);
    c.auth = auth;

    const len = Number(req.headers.get("content-length") ?? 0);
    if (len > MAX_BYTES) throw KernelError.invalidInput("Audio trop long.");
    const wav = await req.arrayBuffer();
    if (!wav.byteLength) throw KernelError.invalidInput("Audio vide.");
    if (wav.byteLength > MAX_BYTES) throw KernelError.invalidInput("Audio trop long.");

    return { text: await transcribeWav(wav) };
  });
}
