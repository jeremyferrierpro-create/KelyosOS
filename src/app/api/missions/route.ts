import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { requireScope, resolveAuth } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse, PaginationSchema, paramsToObject } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { MissionCreateSchema } from "@/lib/validators";
import {
  createMission,
  listMissions,
  projectInTenant,
} from "@/lib/persistence/mission-repository";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * /api/missions — persistance des missions GOUVERNÉE (feature 015).
 *
 *  GET  → missions du TENANT de l'appelant, filtrables par espace (scope `mission:read`)
 *  POST → crée une mission dans ce tenant                      (scope `mission:write`)
 *
 * CE QUI A CHANGÉ, ET POURQUOI. Cette route écrivait dans `missions` sans session,
 * sans portée et sans propriétaire : toute mission insérée était visible de tous, et
 * n'importe quel visiteur pouvait en créer. Elle est désormais authentifiée par la
 * session (cookie HttpOnly), autorisée par portée, bornée au tenant de la session, et
 * protégée en écriture par la garde d'origine.
 *
 * Elle referme aussi une régression réelle introduite par la feature 014 : le
 * `projectId` reçu est un identifiant de `kernel_projects`, qui ne satisfaisait pas la
 * clé étrangère historique de `missions.project_id` (→ insertion refusée). Le lien de
 * workspace est maintenant écrit dans `kernel_project_id`, après vérification qu'il
 * appartient bien au tenant appelant ; la colonne legacy `project_id` reste gelée.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionRead);
    c.auth = auth;

    const { limit } = mustParse(PaginationSchema, paramsToObject(req.nextUrl.searchParams));
    const rawProject = req.nextUrl.searchParams.get("projectId");
    if (rawProject !== null && !UUID_RE.test(rawProject)) {
      throw KernelError.invalidInput("Identifiant d'espace invalide.");
    }

    // Pas de vérification d'appartenance en lecture : le filtre tenant est toujours
    // appliqué, donc un identifiant d'espace tiers rend simplement une liste vide.
    const rows = await listMissions(auth.tenant.id, limit, rawProject ?? undefined);
    return { count: rows.length, missions: rows };
  });
}

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionWrite);
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    // `mustParse` ne retient que les champs du contrat : un `tenantId` envoyé par le
    // client n'atteint jamais le dépôt, il n'existe pas dans le schéma.
    const input = mustParse(MissionCreateSchema, body);

    let kernelProjectId: string | null = null;
    if (input.projectId) {
      if (!(await projectInTenant(auth.tenant.id, input.projectId))) {
        throw KernelError.notFound("Espace introuvable.");
      }
      kernelProjectId = input.projectId;
    }

    const mission = await createMission(
      auth.tenant.id,
      {
        title: input.title,
        goal: input.goal,
        plan: input.plan,
        status: input.status,
        currentAgent: input.currentAgent,
      },
      kernelProjectId,
    );
    return { mission };
  });
}
