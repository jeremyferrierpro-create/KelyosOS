import { NextRequest } from "next/server";
import { z } from "zod";

import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { rememberActionFact } from "@/lib/voice/memory-store";
import { briefSchema } from "@/lib/atelier/brief";
import { createProject, listProjects } from "@/lib/atelier/store";

export const dynamic = "force-dynamic";

/**
 * /api/atelier/projects — projets de l'Atelier (specs/069, contrat api.md).
 *
 *  GET  → liste les projets du (tenant, principal) appelant, avec compteurs
 *         réels (étapes done/total, docs, fichiers). Scope `atelier:read`.
 *  POST → crée un projet depuis { name, brief } : le brief est validé par
 *         `briefSchema` (bornes T007), le projet naît `stage='brief'` avec
 *         ses 6 étapes `pending`. Scope `atelier:write` + garde d'origine.
 *
 * Le tenant et le principal viennent de la SESSION, jamais du corps : un
 * `tenantId` envoyé par le client est ignoré faute d'être lu. L'absence ou
 * l'appartenance croisée répond 404, jamais 403.
 */

const CreateBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  brief: briefSchema,
  stack: z.string().trim().min(1).max(60).optional(),
});

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.atelierRead);
    c.auth = auth;

    const projects = await listProjects(auth.tenant.id, auth.principal.id);
    return { projects };
  });
}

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
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const input = mustParse(CreateBodySchema, body);

    const project = await createProject(auth.tenant.id, auth.principal.id, {
      name: input.name,
      brief: input.brief,
      stack: input.stack,
    });

    // Mémoire 068 : la création est un fait d'action (fire-and-forget interne).
    await rememberActionFact(
      auth.tenant.id,
      auth.principal.id,
      "atelier.project.create",
      `projet « ${project.name} » créé — brief validé, étape specify en attente`,
    );

    return { project };
  });
}
