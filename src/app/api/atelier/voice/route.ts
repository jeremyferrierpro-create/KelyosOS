import { NextRequest } from "next/server";
import { z } from "zod";

import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import {
  atelierList,
  atelierPdf,
  atelierStatus,
  isAtelierVoiceAction,
  ATELIER_VOICE_ACTIONS,
} from "@/lib/atelier/voice";

export const dynamic = "force-dynamic";

/**
 * POST /api/atelier/voice — lectures vocales `atelier.*` (specs/069 T044/T047).
 *
 * Corps : `{ intent, params }` où intent ∈ {atelier.status, atelier.list,
 * atelier.pdf} — les SEULES lectures du catalogue vocal Atelier. Les
 * intentions d'écriture sont refusées ici : elles passent par la
 * proposition #09 (`/api/voice/proposals`) puis `/api/atelier/voice/apply`.
 *
 * Réponse : `{ spoken }` — une phrase FAITE de mesures réelles (étape
 * courante, artefacts, blocages), jamais de statut inventé (FR-008).
 * Scope `atelier:read`.
 */

const ReadSchema = z.object({
  intent: z.string().max(60),
  params: z.record(z.string().max(60), z.string().max(200)).default({}),
});

const READS = new Set(
  Object.entries(ATELIER_VOICE_ACTIONS)
    .filter(([, a]) => a === "read")
    .map(([k]) => k),
);

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.atelierRead);
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON requis : { intent, params }.");
    }
    const input = mustParse(ReadSchema, body);
    if (!isAtelierVoiceAction(input.intent) || !READS.has(input.intent)) {
      throw KernelError.invalidInput(
        `Intention vocale Atelier non lisible : « ${input.intent.slice(0, 60)} » — lectures : ${[...READS].join(", ")}.`,
      );
    }

    const spoken =
      input.intent === "atelier.status"
        ? await atelierStatus(auth, input.params)
        : input.intent === "atelier.list"
          ? await atelierList(auth)
          : await atelierPdf(auth, input.params);
    return { spoken };
  });
}
