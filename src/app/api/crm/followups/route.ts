import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse, paramsToObject, PaginationSchema } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { FollowupError } from "@/lib/crm/followups";
import { closeFollowup, deleteFollowup, listFollowups, scheduleFollowup } from "@/lib/crm/followups-store";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * /api/crm/followups — les relances GOUVERNÉES (feature 044, FR-004, SC-004).
 *
 *  GET    → file du tenant, bornée à une affaire si `?dealId=`, ouvertes seules si `?openOnly=true` (`crm:read`)
 *  POST   → programme une relance sur une affaire DU MÊME tenant                     (`crm:write`)
 *  PATCH  → `?id=` : clôt par un résultat humain — **un seul geste fait foi**         (`crm:write`)
 *  DELETE → `?id=` : retire une relance jamais clôturée                               (`crm:write`)
 *
 * Ce que la route **ne fait pas**, et ne fera pas :
 *  - elle **ne met rien en file d'envoi**. Une relance de canal `mail` reste une ligne
 *    `crm_followups` ; la voie gouvernée `kernel_mail_outbox` (features 021/022) décide d'un envoi,
 *    et « décider n'envoie rien » (invariant 4). `mail_outbox_id` n'est écrit par **aucun** verbe ;
 *  - elle **ne choisit pas le jour du jour**. Aucun paramètre `asOf`, `today` ou équivalent : le
 *    jour d'ancrage est celui du serveur (`todayIsoUtc()`, lu **à la bordure** et jamais dans le
 *    module pur). Un client qui enverrait « aujourd'hui » déciderait de ce qui est « en retard » ;
 *  - elle **n'invente aucun auteur**. `decided_by` vient du principal authentifié, `created_by`
 *  aussi ; un `decidedBy` passé dans le corps est ignoré, pas refusé bruyamment — le dépôt n'écrit
 *    pas la colonne, c'est la garde structurelle (T026), pas une convention de doc.
 *
 * Le refus sémantique (canal, modèle, résultat hors liste fermée, date illisible) porte le **code**
 * du module pur — `FOLLOWUP_CHANNEL_UNKNOWN`, `FOLLOWUP_RESULT_UNKNOWN`, … — dans l'enveloppe, en
 * `422` : la requête est bien formée, c'est sa **valeur** qui n'existe pas. Le refus d'**état**
 * (relance déjà close, clôture antérieure au jour attendu, relance close qu'on veut effacer) est
 * `409` et rend les faits **réellement lus** en base, pas ceux que le client envoyait.
 */
function sousEnveloppe(err: unknown): KernelError {
  if (err instanceof FollowupError) {
    return KernelError.unprocessable(err.message, { module: "crm/followups", code: err.code, ...err.details });
  }
  if (err instanceof KernelError) return err;
  throw err;
}

function idParam(req: NextRequest, champ: string): string {
  const raw = req.nextUrl.searchParams.get("id");
  if (!raw) throw KernelError.invalidInput("Paramètre 'id' requis.");
  if (!UUID_RE.test(raw)) throw KernelError.invalidInput(`Identifiant de ${champ} invalide.`);
  return raw;
}

function corps(req: NextRequest): Promise<Record<string, unknown>> {
  return req
    .json()
    .then((b) => (b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : undefined))
    .catch(() => undefined)
    .then((b) => {
      if (!b) throw KernelError.invalidInput("Corps JSON invalide.");
      return b;
    });
}

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.crmRead);
    c.auth = auth;

    const query = paramsToObject(req.nextUrl.searchParams);
    const { limit } = mustParse(PaginationSchema, query);

    const dealId = query.dealId;
    if (dealId !== undefined && !UUID_RE.test(dealId)) {
      throw KernelError.invalidInput("Identifiant d'affaire invalide.");
    }

    // `openOnly` est dit, pas deviné : l'absence de paramètre rend TOUT (historique inclus),
    // `?openOnly=false` le dit explicitement, toute autre valeur est une faute de frappe.
    const openRaw = query.openOnly;
    if (openRaw !== undefined && openRaw !== "true" && openRaw !== "false") {
      throw KernelError.invalidInput("Le paramètre 'openOnly' vaut vrai ou faux.");
    }

    const followups = await listFollowups(auth.tenant.id, {
      limit,
      ...(dealId !== undefined ? { dealId } : {}),
      openOnly: openRaw === "true",
    });
    return {
      count: followups.length,
      limit,
      truncated: followups.length >= limit,
      openOnly: openRaw === "true",
      followups,
    };
  });
}

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.crmWrite);
    c.auth = auth;

    const body = await corps(req);
    try {
      const result = await scheduleFollowup(auth.tenant.id, body, auth.principal.id);
      if (result.ok) return { followup: result.followup };
      // Affaire absente **ou** voisine : la FK composite `(tenant_id, deal_id)` a refusé en base,
      // les deux se rendent identiques — un tenant ne sonde pas l'existence d'un voisin.
      throw KernelError.notFound("Affaire introuvable pour cette relance.");
    } catch (err) {
      throw sousEnveloppe(err);
    }
  });
}

export async function PATCH(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.crmWrite);
    c.auth = auth;

    const id = idParam(req, "relance");
    const body = await corps(req);
    try {
      const result = await closeFollowup(auth.tenant.id, id, body, auth.principal.id);
      if (result.ok) return { followup: result.followup };
      if (result.reason === "not_found") throw KernelError.notFound("Relance introuvable.");
      if (result.reason === "already_closed") {
        // Le CAS n'a rien écrit : ce sont les faits de la base qui sont rendus, pas ceux du client.
        throw KernelError.conflict("Cette relance est déjà close : un résultat est posé, il ne se remplace pas.", {
          reason: "already_closed",
          result: result.result,
          completedOn: result.completedOn,
          decidedBy: result.decidedBy,
        });
      }
      throw KernelError.conflict("Une relance ne se clôture pas avant son jour attendu.", {
        reason: "closed_before_due",
        dueOn: result.dueOn,
        completedOn: result.completedOn,
        joursAvant: result.joursAvant,
      });
    } catch (err) {
      throw sousEnveloppe(err);
    }
  });
}

export async function DELETE(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.crmWrite);
    c.auth = auth;

    const id = idParam(req, "relance");
    const result = await deleteFollowup(auth.tenant.id, id);
    if (result.deleted) return { deleted: id };
    if (result.reason === "closed_protected") {
      throw KernelError.conflict("Une relance close garde son résultat : elle ne s'efface pas.", {
        reason: "closed_protected",
        result: result.result,
      });
    }
    throw KernelError.notFound("Relance introuvable.");
  });
}
