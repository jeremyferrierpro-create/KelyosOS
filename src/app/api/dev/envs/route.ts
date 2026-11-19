import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { resolveRootForMission } from "@/lib/workspace/service";
import { envsStatus, envsAction, type EnvsAction } from "@/lib/dev/workspace-tools";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS: EnvsAction[] = ["up", "down", "restart"];

async function projectRoot(projectId: string, tenantId: string) {
  if (!UUID_RE.test(projectId)) throw KernelError.invalidInput("Paramètre 'project' (UUID) requis.");
  const r = await resolveRootForMission(tenantId, projectId);
  if (!r.ok) throw KernelError.invalidInput(`Racine projet : ${r.refusal}`);
  return r;
}

/** GET — état environnements : docker dispo, fichiers compose, conteneurs kelyos (lecture seule). */
export async function GET(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.projectRead);
    c.auth = auth;
    const r = await projectRoot(req.nextUrl.searchParams.get("project") ?? "", auth.tenant.id);
    return { envs: await envsStatus(r.root), root: r.relative };
  });
}

/**
 * POST {action: up|down|restart} — cycle de vie docker-compose borné :
 * uniquement un compose présent dans le workspace, cwd=root, args fixes.
 * `os:execute` requis (effet de bord OS externe), origine vérifiée.
 */
export async function POST(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.osExecute);
    c.auth = auth;
    let body: unknown;
    try { body = await req.json(); } catch { throw KernelError.invalidInput("Corps JSON invalide."); }
    const b = body as { project?: string; action?: string };
    const action = b?.action;
    if (!action || !ACTIONS.includes(action as EnvsAction)) throw KernelError.invalidInput("action ∈ up|down|restart");
    // `project` peut venir du corps (appels machine) ou de la query (UI).
    const r = await projectRoot(b?.project ?? req.nextUrl.searchParams.get("project") ?? "", auth.tenant.id);
    const res = await envsAction(r.root, action as EnvsAction);
    if (!res.ok) throw KernelError.unprocessable(`docker compose ${action} : ${res.err ?? res.out}`);
    return { result: res };
  });
}
