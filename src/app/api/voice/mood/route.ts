/**
 * GET /api/voice/mood — lit l'humeur vocale persistée du locataire courant.
 * `mission:read` requis : connaître l'état d'esprit de l'utilisateur est une
 * lecture, pas une écriture. Réponse : `{ mood, note, updatedAt }` ou
 * `{ mood: null }` quand rien n'est persisté — jamais d'humeur inventée.
 */
import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { readMood } from "@/lib/voice/mood";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionRead);
    c.auth = auth;
    const mood = await readMood(auth.tenant.id);
    return mood ?? { mood: null, note: "aucune humeur persistée", updatedAt: null };
  });
}
