import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse, paramsToObject, PaginationSchema } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { projectInTenant } from "@/lib/projects/repository";
import {
  createDeliverable,
  deleteDeliverable,
  deriveDeliverableState,
  getDeliverable,
  listDeliverableEvents,
  listDeliverables,
  updateDeliverable,
} from "@/lib/production/repository";
import { DeliverableCreateInputSchema, DeliverableUpdateInputSchema, draftFromCreate } from "@/lib/production/production-input";
import { isDeliverableState } from "@/lib/production/states";
import { todayIsoUtc } from "@/lib/erp/schedule";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * /api/production/projects/[id]/deliverables — livrables GOUVERNÉS d'un espace (feature 019).
 *
 *  GET    → liste du projet, ou détail d'un livrable si `?deliverableId=` (avec son historique
 *           d'états horodaté)                                                       (scope `production:read`)
 *  POST   → crée un livrable **`à faire`**, rattaché au projet du segment d'URL      (scope `production:write`)
 *  PATCH  → `?deliverableId=` : modifie, et c'est LA seule voie du changement d'état (scope `production:write`)
 *  DELETE → `?deliverableId=` : supprime un livrable **sans temps relevé**           (scope `production:write`)
 *
 * TROIS CHOSES QU'UNE ROUTE DE PRODUCTION NE DOIT PAS FAIRE, et qu'elle ne fait pas :
 *   - lire un avancement venu du client : le contrat d'entrée ne contient **ni** `tenantId`,
 *     **ni** `projectId` (le segment d'URL fait autorité), **ni** `progress`/`percent` — FR-004 ;
 *   - décider d'une transition : le dépôt la juge sur l'état **réellement en base** et rend son
 *     refus (409) sans le reformuler ;
 *   - inventer un retard : `overdue` et le libellé d'état sont DÉRIVÉS à la lecture par
 *     `deriveDeliverableState`, datés du jour jugé (`asOf`), et jamais lus d'une colonne.
 *
 * LE PROJET EST VÉRIFIÉ AVANT TOUTE LECTURE : un espace d'un autre tenant (ou inexistant)
 * répond `404` — mot pour mot le même refus, pour que l'existence d'un espace voisin ne se
 * laisse pas sonder (FR-010, US5.2).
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
    const today = todayIsoUtc();

    const deliverableId = query.deliverableId;
    if (deliverableId !== undefined) {
      if (!UUID_RE.test(deliverableId)) throw KernelError.invalidInput("Identifiant de livrable invalide.");
      const deliverable = await getDeliverable(auth.tenant.id, deliverableId);
      // Absent, d'un autre tenant, ou d'un autre espace : même réponse. Le chemin cible CE projet.
      if (!deliverable || deliverable.projectId !== projectId) throw KernelError.notFound("Livrable introuvable.");
      const events = await listDeliverableEvents(auth.tenant.id, deliverableId, limit);
      return { deliverable, state: deriveDeliverableState(deliverable, today), events, limit, asOf: today };
    }

    const filter: { state?: string } = {};
    if (query.state !== undefined) {
      if (!isDeliverableState(query.state)) {
        throw KernelError.invalidInput(`État de livrable inconnu : « ${query.state} ».`);
      }
      filter.state = query.state;
    }

    const deliverables = await listDeliverables(auth.tenant.id, projectId, limit, filter);
    // FR-012 : une liste tronquée est DITE. L'avancement affiché à partir de cette liste ne
    // couvrirait que la portion servie — c'est pourquoi `summary` rend de son côté des comptes
    // pris sur la population entière.
    return {
      projectId,
      count: deliverables.length,
      limit,
      truncated: deliverables.length >= limit,
      asOf: today,
      deliverables: deliverables.map((d) => ({ ...d, derived: deriveDeliverableState(d, today) })),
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
    const input = mustParse(DeliverableCreateInputSchema, body);

    // Le tenant et l'auteur viennent de la session, le projet du segment d'URL, l'état du dépôt.
    // Il ne reste dans l'écriture que ce qu'un client a le droit de proposer (FR-001).
    const result = await createDeliverable(auth.tenant.id, projectId, draftFromCreate(input), auth.principal.id);
    if (!result.ok) throw result.error;
    return { deliverable: result.deliverable };
  });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.productionWrite);
    c.auth = auth;

    const { id: projectId } = await params;
    if (!UUID_RE.test(projectId)) throw KernelError.invalidInput("Identifiant d'espace invalide.");

    const raw = req.nextUrl.searchParams.get("deliverableId");
    if (!raw) throw KernelError.invalidInput("Paramètre 'deliverableId' requis.");
    if (!UUID_RE.test(raw)) throw KernelError.invalidInput("Identifiant de livrable invalide.");

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const patch = mustParse(DeliverableUpdateInputSchema, body);

    const result = await updateDeliverable(auth.tenant.id, projectId, raw, patch);
    if (result.ok) return { deliverable: result.deliverable };
    if (result.reason === "not_found") throw KernelError.notFound("Livrable introuvable.");
    // Transition interdite, ou garde d'état qui n'a rien écrit : deux façons de ne pas modifier,
    // toutes un CONFLIT d'état (409) — et le motif du dépôt est rendu TEL QUEL, parce qu'il
    // nomme l'état réel du livrable (US6.2).
    throw KernelError.conflict(result.message, { reason: result.reason });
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

    const raw = req.nextUrl.searchParams.get("deliverableId");
    if (!raw) throw KernelError.invalidInput("Paramètre 'deliverableId' requis.");
    if (!UUID_RE.test(raw)) throw KernelError.invalidInput("Identifiant de livrable invalide.");

    const result = await deleteDeliverable(auth.tenant.id, projectId, raw);
    if (result.deleted) return { deleted: raw };
    if (result.reason === "has_time") {
      // La base emporterait les entrées de temps en `CASCADE` : le dépôt refuse, et le refus se
      // motive par des CHIFFRES — une durée relevée est une donnée d'entrée d'honoraires.
      throw KernelError.conflict(
        `Ce livrable porte ${result.minutes} minutes relevées sur ${result.entryCount} entrée${result.entryCount > 1 ? "s" : ""} : son temps passerait avec lui. Supprimez d'abord ses entrées de temps.`,
        { reason: "has_time", minutes: result.minutes, entryCount: result.entryCount },
      );
    }
    throw KernelError.notFound("Livrable introuvable.");
  });
}
