import { NextRequest } from "next/server";
import { z } from "zod";

import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { clampRange } from "@/lib/briefing/dates";
import { generateBriefing, listBriefingHistory } from "@/lib/briefing/service";
import { isBriefingKind } from "@/lib/briefing/types";

export const dynamic = "force-dynamic";

/**
 * /api/voice/briefings — artefacts briefing/débriefing (specs/070).
 *
 *  GET  → historique borné `?from&to&kind` (≤62 j, ≤100 entrées),
 *         métadonnées triées `local_date DESC`. Scope `voice:read`.
 *  POST → génère un artefact `{kind, force?}`. `force` absent → trigger
 *         `auto` (dédup par contrainte SQL : un seul auto/jour/kind →
 *         409 avec `data.existing`). `force:true` → `manual`, nouvelle
 *         version. `routine` n'est JAMAIS accepté du client. Scope
 *         `voice:write` + garde d'origine.
 */

const GenerateBodySchema = z.object({
  kind: z.enum(["briefing", "debriefing"]),
  force: z.boolean().optional(),
}).strict();

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceRead);
    c.auth = auth;
    const id = { tenantId: auth.tenant.id, principalId: auth.principal.id };

    const sp = req.nextUrl.searchParams;
    const kindParam = sp.get("kind");
    const { from, to } = clampRange(sp.get("from") ?? undefined, sp.get("to") ?? undefined);
    const items = await listBriefingHistory(id, {
      from, to,
      kind: isBriefingKind(kindParam) ? kindParam : undefined,
    });
    return { briefings: items, from, to };
  });
}

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceWrite);
    c.auth = auth;
    const id = { tenantId: auth.tenant.id, principalId: auth.principal.id };

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const input = mustParse(GenerateBodySchema, body);

    const { record, existing } = await generateBriefing(id, input.kind, {
      trigger: input.force ? "manual" : "auto",
    });
    if (existing && !input.force) {
      throw KernelError.conflict("Briefing automatique déjà généré aujourd'hui.", { existing: record.id });
    }
    return { briefing: record };
  });
}
