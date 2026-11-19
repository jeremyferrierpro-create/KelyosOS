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
import { getDeliverStatus, proposeDeliverPush } from "@/lib/atelier/deliver";

export const dynamic = "force-dynamic";

/**
 * /api/atelier/projects/[id]/deliver — livraison Atelier (specs/069 T039).
 *
 *  GET  ?repo= → checklist mesurée + statut #09 de la mission du dépôt
 *       (scope atelier:read)
 *  POST {repo} → PROPOSITION #09 `atelier.deliver.push` : crée la mission
 *       idempotente + la demande `pending` (risk=high). JAMAIS d'exécution
 *       ici — l'effet externe passe par /deliver/apply après décision
 *       humaine (scope atelier:write + origine de confiance).
 */

const RepoSchema = z.object({
  repo: z
    .string()
    .trim()
    .min(1)
    .max(140)
    .regex(/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)?$/, "Dépôt attendu : nom ou owner/nom."),
});

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.atelierRead);
    c.auth = auth;

    const { id } = await params;
    const repo = req.nextUrl.searchParams.get("repo") ?? undefined;
    const status = await getDeliverStatus(auth, id, repo);
    return status;
  });
}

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
      throw KernelError.invalidInput("Corps JSON requis : { repo }.");
    }
    const input = mustParse(RepoSchema, body);

    // Le projet doit exister et appartenir au (tenant, principal) —
    // la mission #09 n'est créée que pour un livrable réel et visible.
    await getProjectRow(auth.tenant.id, auth.principal.id, id);
    const proposal = await proposeDeliverPush(auth, ctx.correlationId, id, input.repo);
    return { proposal, status: "pending_human_decision" };
  });
}
