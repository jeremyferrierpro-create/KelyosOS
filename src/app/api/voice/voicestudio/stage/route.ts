/**
 * POST /api/voice/voicestudio/stage — specs/067 FR-005 : dépôt borné
 * d'un audio (référence de clone ou consentement) pour une future
 * proposition #09. `voice:write` + origine de confiance.
 *
 * Multipart : champ `audio` (fichier ≤ 4 Mio, type audio/*). Retourne
 * { stagingId, sha256, bytes } — l'audio ne part JAMAIS dans le JSON
 * d'approbation ; la proposition lie l'empreinte, l'apply la revérifie
 * et consomme le fichier (usage unique, TTL 2 h).
 */
import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { KernelError } from "@/lib/kernel/errors";
import { stageAudio, STAGE_MAX_BYTES } from "@/lib/voice/voicestudio-stage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceWrite);
    c.auth = auth;

    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      throw KernelError.invalidInput("Multipart/form-data requis (champ « audio »).");
    }
    const file = form.get("audio");
    if (!(file instanceof File)) throw KernelError.invalidInput("Champ « audio » (fichier) requis.");
    if (file.size === 0) throw KernelError.invalidInput("Audio vide.");
    if (file.size > STAGE_MAX_BYTES) throw KernelError.invalidInput(`Audio > ${STAGE_MAX_BYTES} octets — refusé.`);

    const data = await file.arrayBuffer();
    const staged = await stageAudio(data, file.type || "application/octet-stream");
    if (!staged) {
      throw KernelError.invalidInput("Type audio non supporté (wav/mp3/ogg/m4a/flac/webm) ou contenu vide.");
    }
    return { ok: true, staged };
  });
}
