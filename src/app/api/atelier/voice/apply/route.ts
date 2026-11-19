import { NextRequest } from "next/server";
import { z } from "zod";

import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { getProjectRow } from "@/lib/atelier/store";
import { applyAtelierVoiceProposal } from "@/lib/atelier/voice";

export const dynamic = "force-dynamic";

/**
 * POST /api/atelier/voice/apply — exécute une intention vocale Atelier
 * `governed` APRÈS décision humaine #09 (specs/069 T046).
 *
 * Corps : `{ missionId, approvalId, intent, params }`. La garde
 * recalcule `argsHash(intent, params)` — le serveur re-valide les
 * params contre le catalogue — retrouve l'approbation `approved` PAR
 * EMPREINTE, vérifie l'appartenance mission/outil, la CONSOMME une
 * seule fois (CAS), puis exécute et écrit le fait mémoire
 * `source=action`. Origine de confiance + `atelier:write` exigés.
 */

const ApplySchema = z.object({
  missionId: z.string().uuid(),
  approvalId: z.string().uuid(),
  intent: z.string().min(1).max(60),
  params: z.record(z.string().max(60), z.string().max(200)).default({}),
});

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.atelierWrite);
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON requis.");
    }
    const input = mustParse(ApplySchema, body);
    // Visibilité du projet AVANT la garde d'approbation : un apply sur un
    // projet d'un autre tenant répond 404, jamais une erreur d'approbation
    // qui révélerait l'existence de la mission.
    const projectRef = typeof input.params?.project === "string" ? input.params.project : "";
    if (/^[0-9a-f-]{36}$/i.test(projectRef)) {
      await getProjectRow(auth.tenant.id, auth.principal.id, projectRef);
    }
    const result = await applyAtelierVoiceProposal(auth, input);
    return result;
  });
}
