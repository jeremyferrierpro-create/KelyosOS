import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { KernelError } from "@/lib/kernel/errors";
import { resolveRootForMission } from "@/lib/workspace/service";
import { reportAidfGates } from "@/lib/aidf/gates";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/aidf/gates?project=<uuid> — specs/065 phase 3 (FR-010 / T203) :
 * verdict honnête des gates AIDF applicables à un workspace projet.
 *
 * `project:read` (résolution de la racine) + `aidf:read` (domaine harnais).
 * `aidf validate --kind exit` est RÉELLEMENT exécuté quand le workspace est
 * gouverné `.aidf/` ; sinon `not_applicable` — jamais de vert par défaut.
 * `deliverable=true` exige le gate AIDF passé ET zéro échec de sonde.
 */
export async function GET(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.projectRead);
    requireScope(auth.principal, SCOPE.aidfRead);
    c.auth = auth;

    const projectId = req.nextUrl.searchParams.get("project") ?? "";
    if (!UUID_RE.test(projectId)) throw KernelError.invalidInput("Paramètre 'project' (UUID) requis.");
    const r = await resolveRootForMission(auth.tenant.id, projectId);
    if (!r.ok) throw KernelError.invalidInput(`Racine projet : ${r.refusal}`);

    const report = await reportAidfGates(r.root);
    return { gates: report };
  });
}
