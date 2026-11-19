import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
import { resolveRootForMission } from "@/lib/workspace/service";
import { dbSchema } from "@/lib/dev/workspace-tools";

export const dynamic = "force-dynamic";

/**
 * GET /api/dev/db/schema?project=<id> — specs/062 T008 : inventaire des
 * tables déclarées dans les .sql du workspace projet — LECTURE SEULE,
 * aucune connexion base, aucune exécution de DDL. `project:read` requis.
 */
export async function GET(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.projectRead);
    c.auth = auth;
    const projectId = req.nextUrl.searchParams.get("project") ?? "";
    if (!projectId || !UUID_RE.test(projectId)) throw KernelError.invalidInput("Paramètre 'project' (UUID) requis.");
    const r = await resolveRootForMission(auth.tenant.id, projectId || null);
    if (!r.ok) throw KernelError.invalidInput(`Racine projet : ${r.refusal}`);
    return { schema: dbSchema(r.root), root: r.relative };
  });
}
