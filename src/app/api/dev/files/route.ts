import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { resolveRootForMission } from "@/lib/workspace/service";
import { listDir, readTextFile } from "@/lib/dev/workspace-tools";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/dev/files?project=<id>&path=<sub>&mode=list|read
 * specs/062 T011 : exploration bornée du workspace projet — lecture
 * seule, chemins confinés, node_modules/.git exclus. `project:read`.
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
    const sub = req.nextUrl.searchParams.get("path") ?? "";
    const mode = req.nextUrl.searchParams.get("mode") ?? "list";
    if (mode === "read") {
      const f = readTextFile(r.root, sub);
      if (!f.ok) throw KernelError.invalidInput(f.error ?? "lecture impossible");
      return { file: f };
    }
    const d = listDir(r.root, sub);
    if (!d.ok) throw KernelError.invalidInput(d.error ?? "liste impossible");
    return { dir: d, root: r.relative };
  });
}
