/**
 * /api/voice/audit — journal des tours vocaux (spec 060, T024, FR-012).
 *
 * POST → session requise + `voice:write` (écriture dans le journal kernel).
 * Le corps est UN tour : `{kind, intent?, decision?, field?, excerpt?,
 * latencyMs?, sessionRef?, seq?}` — assaini par `turn-audit.ts` AVANT
 * toute écriture : kind sur liste fermée, excerpt borné à 160 car.,
 * latence ≥ 0 bornée. Tenant/principal viennent de la SESSION, jamais du
 * corps — un client ne peut pas écrire dans le journal d'un autre.
 *
 * Jamais persisté : audio (aucun champ ne l'accepte), secrets, chemins
 * internes, contenu intègre. `excerpt` est la transcription CLIPPÉE —
 * le besoin d'audit, rien de plus.
 *
 * Réponse : `{ ok, recorded }` — `recorded:false` = entrée invalide
 * refusée proprement (pas d'écriture approximative dans un audit).
 */
import { NextRequest, NextResponse } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { recordVoiceTurn } from "@/lib/voice/turn-store";
import type { VoiceTurnInput } from "@/lib/voice/turn-audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceWrite);
    c.auth = auth;

    const body = (await req.json().catch(() => null)) as VoiceTurnInput | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json({ ok: false, error: { message: "corps de tour invalide" } }, { status: 400 });
    }

    const recorded = await recordVoiceTurn(
      { tenantId: auth.tenant.id, principalId: auth.principal.id },
      body,
    );
    return NextResponse.json({ ok: true, recorded: recorded !== null });
  });
}
