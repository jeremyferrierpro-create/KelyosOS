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
import { applyDeliverPush } from "@/lib/atelier/deliver";

export const dynamic = "force-dynamic";

/**
 * POST /api/atelier/projects/[id]/deliver/apply — exécute le push GitHub
 * d'un livrable Atelier (specs/069 T039). Corps : `{ approvalId, repo }`.
 *
 * Gardes : origine de confiance + `atelier:write`. L'approbation est
 * re-trouvée PAR EMPREINTE (project+repo → argsHash) — le client ne
 * choisit pas l'empreinte — puis vérifiée par id, CONSOMMÉE une seule
 * fois (CAS `approved → executed`), et le push Git Data API s'exécute.
 * `delivered_at` n'est posé qu'après un push réussi. Refus nommé à
 * chaque étape : jamais d'exécution sans décision humaine #09.
 */

const ApplySchema = z.object({
  approvalId: z.string().uuid().optional(),
  repo: z
    .string()
    .trim()
    .min(1)
    .max(140)
    .regex(/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)?$/, "Dépôt attendu : nom ou owner/nom."),
});

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.atelierWrite);
    c.auth = auth;

    const { id } = await params;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON requis : { approvalId?, repo }.");
    }
    const input = mustParse(ApplySchema, body);

    await getProjectRow(auth.tenant.id, auth.principal.id, id);
    const result = await applyDeliverPush(auth, id, input.repo, input.approvalId);
    return { delivery: result };
  });
}
