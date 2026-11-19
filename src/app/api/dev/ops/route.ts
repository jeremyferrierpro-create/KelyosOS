import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { resolveRootForMission } from "@/lib/workspace/service";
import { opsStatus } from "@/lib/dev/workspace-tools";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/dev/ops?project=<id> — specs/062 T013 : diagnostic borné
 * (git + stats fichiers + compose + dispo docker). Lecture seule,
 * `project:read`.
 */
export async function GET(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.projectRead);
    c.auth = auth;
    const projectId = req.nextUrl.searchParams.get("project") ?? "";
    if (!UUID_RE.test(projectId)) throw KernelError.invalidInput("Paramètre 'project' (UUID) requis.");
    const r = await resolveRootForMission(auth.tenant.id, projectId);
    if (!r.ok) throw KernelError.invalidInput(`Racine projet : ${r.refusal}`);
    return { ops: await opsStatus(r.root), root: r.relative };
  });
}
