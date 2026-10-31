import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse, paramsToObject, PaginationSchema } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { projectInTenant } from "@/lib/projects/repository";
import { addTimeEntry, deleteTimeEntry, listTimeEntries } from "@/lib/production/repository";
import { TimeEntryCreateInputSchema } from "@/lib/production/production-input";
import { breakDownTime, minutesLabel } from "@/lib/production/time";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * /api/production/projects/[id]/time-entries — temps relevés GOUVERNÉS (feature 019, FR-002).
 *
 *  GET    → entrées du projet, bornées à un livrable si `?deliverableId=`          (scope `production:read`)
 *  POST   → enregistre une durée en **minutes entières**                            (scope `production:write`)
 *  DELETE → `?entryId=` : retire une erreur de saisie                               (scope `production:write`)
 *
 * UNE ENTRÉE DE TEMPS EST UNE ÉCRITURE, pas un champ : elle ne remplit aucune colonne « total ».
 * Le cumul se relit depuis les entrées (`sumProjectMinutes`), ce qui veut dire qu'une entrée
 * supprimée rend le total juste sans aucune écriture de correction.
 *
 * LE REFUS QUI COMPTE : rattacher une entrée à un livrable d'un AUTRE espace répond `404`, en
 * lecture applicative ET par le TRIO `(tenant_id, kernel_project_id, deliverable_id)` de la base
 * (US3.3). Une durée non entière répond `400` avant de toucher la base (FR-003).
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.productionRead);
    c.auth = auth;

    const { id: projectId } = await params;
    if (!UUID_RE.test(projectId)) throw KernelError.invalidInput("Identifiant d'espace invalide.");
    if (!(await projectInTenant(auth.tenant.id, projectId))) throw KernelError.notFound("Espace introuvable.");

    const query = paramsToObject(req.nextUrl.searchParams);
    const { limit } = mustParse(PaginationSchema, query);

    const filter: { deliverableId?: string } = {};
    if (query.deliverableId !== undefined) {
      if (!UUID_RE.test(query.deliverableId)) throw KernelError.invalidInput("Identifiant de livrable invalide.");
      filter.deliverableId = query.deliverableId;
    }

    const entries = await listTimeEntries(auth.tenant.id, projectId, limit, filter);
    // Le cumul affiché ici ne porte que sur les entrées SERVIES : `truncated` est dit, et le
    // total exact de l'espace se lit sur `…/summary` (FR-012). La somme passe par la MÊME
    // fonction pure que le dépôt et que l'écran — pas un `reduce` réécrit dans la route (FR-003).
    const shown = breakDownTime(entries);
    if (!shown.ok) throw KernelError.conflict(`Cumul de temps illisible : ${shown.reason}`);
    return {
      projectId,
      count: entries.length,
      limit,
      truncated: entries.length >= limit,
      shownMinutes: shown.breakdown.totalMinutes,
      shownMinutesLabel: minutesLabel(shown.breakdown.totalMinutes),
      entries,
    };
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.productionWrite);
    c.auth = auth;

    const { id: projectId } = await params;
    if (!UUID_RE.test(projectId)) throw KernelError.invalidInput("Identifiant d'espace invalide.");

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const input = mustParse(TimeEntryCreateInputSchema, body);

    const result = await addTimeEntry(auth.tenant.id, projectId, input, auth.principal.id);
    if (result.ok) return { entry: result.entry };
    if (result.reason === "not_found") throw KernelError.notFound("Espace ou livrable introuvable.");
    // Durée non entière : le contrat a déjà jugé la forme, et le dépôt juge la valeur qu'il va
    // écrire. Un `400` ici vaut mieux qu'un cumul qui ne se reconstitue pas à l'identique.
    throw KernelError.invalidInput(result.message);
  });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.productionWrite);
    c.auth = auth;

    const { id: projectId } = await params;
    if (!UUID_RE.test(projectId)) throw KernelError.invalidInput("Identifiant d'espace invalide.");

    const raw = req.nextUrl.searchParams.get("entryId");
    if (!raw) throw KernelError.invalidInput("Paramètre 'entryId' requis.");
    if (!UUID_RE.test(raw)) throw KernelError.invalidInput("Identifiant d'entrée de temps invalide.");

    if (!(await deleteTimeEntry(auth.tenant.id, projectId, raw))) throw KernelError.notFound("Entrée de temps introuvable.");
    return { deleted: raw };
  });
}
