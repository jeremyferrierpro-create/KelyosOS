import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
import { resolveRootForMission } from "@/lib/workspace/service";
import { gitStatus } from "@/lib/dev/workspace-tools";

export const dynamic = "force-dynamic";

/**
 * GET /api/dev/git/status?project=<id> — specs/062 T007 : statut git
 * LECTURE SEULE du workspace projet (specs/039 : racine résolue et
 * confinée, jamais process.cwd()). `project:read` requis.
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
    return { git: await gitStatus(r.root), root: r.relative };
  });
}
