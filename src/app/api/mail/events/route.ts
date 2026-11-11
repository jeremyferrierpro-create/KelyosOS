import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import {
  listCalendarEvents, getCalendarEvent, createCalendarEvent, patchCalendarEvent, deleteCalendarEvent, listCalendars, explainGmailError,
} from "@/lib/mail/gmail";
import { hasAgendaScope, grantedScopesOf } from "@/lib/mail/accounts";
import { readAccountSecret } from "@/lib/mail/repository-accounts";
import { withAccessToken } from "@/lib/mail/session-token";

/** Le scope agenda retenu : `calendar` (complet) s'il est accordé, sinon `calendar.events`. */
function agendaScopeOf(secret: { scopes?: readonly string[] | string | null }): string {
  const granted = new Set(grantedScopesOf(secret));
  if (granted.has("https://www.googleapis.com/auth/calendar")) return "https://www.googleapis.com/auth/calendar";
  return "https://www.googleapis.com/auth/calendar.events";
}

export const dynamic = "force-dynamic";

/**
 * POST /api/mail/events — CRUD agenda : { op: "create"|"update"|"delete"|"list", ... } (scope `mail:write`).
 * Création et suppression exigent une décision humaine à l'écran ; la voix prépare, jamais d'écriture seule.
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.mailWrite);
    c.auth = auth;

    const body = (await req.json().catch(() => { throw KernelError.invalidInput("Corps JSON invalide."); })) as Record<string, unknown>;
    const op = typeof body.op === "string" ? body.op : "";
    const accountId = typeof body.accountId === "string" ? body.accountId : undefined;
    if (!["get", "create", "update", "delete", "list"].includes(op)) throw KernelError.invalidInput("Opération agenda inconnue : get, create, update, delete, list.");
    const secret = await readAccountSecret({ tenantId: auth.tenant.id, accountId });
    // Refus AVANT réseau : un consentement partiel (agenda décoché) est dit, pas tenté.
    // `calendar` (complet) et `calendar.events` sont équivalents ici : l'un OU l'autre suffit.
    // NOTE : le grant réel peut contenir les scopes alors que la ligne en base ne les porte pas
    // (consentement élargi sans re-callback). Dans ce cas on ne bloque pas : on laisse Google
    // juger, et un 403 insufficient remonte `reauth_required` via withAccessToken.
    const scope = agendaScopeOf(secret);

    if (op === "get") {
      if (typeof body.eventId !== "string") throw KernelError.invalidInput("`eventId` requis pour relire l'événement.");
      const out = await withAccessToken(secret, { tenantId: auth.tenant.id, fetchImpl: fetch }, (token) =>
        getCalendarEvent(token, body.eventId as string, { fetchImpl: fetch }),
      );
      if (!out.ok) {
        if (out.code === "reauth_required") throw KernelError.unauthorized("Boîte à reconnecter : consentement Google expiré ou révoqué.");
        if (out.code === "not_found") throw KernelError.notFound("Événement introuvable : il a été supprimé ou déplacé.");
        throw KernelError.unavailable(explainGmailError(out.code, out.message, scope));
      }
      return { event: out.value };
    }

    if (op === "list") {
      const out = await withAccessToken(secret, { tenantId: auth.tenant.id, fetchImpl: fetch }, async (token) => {
        // Diagnostic d'abord : si la liste des calendriers échoue, le message dit POURQUOI (API désactivée, scope…).
        const cals = await listCalendars(token, { fetchImpl: fetch });
        if (!cals.ok) return cals;
        if (cals.value.length === 0) {
          return { ok: false, code: "upstream_error", status: null, message: "Aucun agenda trouvé sur ce compte Google : créez-en un dans Google Agenda, puis reconnectez." } as const;
        }
        return listCalendarEvents(token, { from: typeof body.from === "string" ? body.from : undefined, to: typeof body.to === "string" ? body.to : undefined, max: Number(body.max ?? "15") }, { fetchImpl: fetch });
      });
      if (!out.ok) {
        if (out.code === "reauth_required") throw KernelError.unauthorized("Boîte à reconnecter : consentement Google expiré ou révoqué. Ouvrez Réglages → Messagerie → Reconnecter.");
        // 403 agenda : scope manquant OU API Calendar non activée — le message porte la marche à suivre exacte.
        if (out.code === "forbidden") throw KernelError.invalidInput(explainGmailError(out.code, out.message, scope));
        // Le message porte DÉJÀ la cause (calendrier principal inaccessible) : pas de 404 générique.
        throw KernelError.unavailable(out.message);
      }
      return { events: out.value };
    }
    if (op === "create") {
      if (typeof body.title !== "string" || typeof body.start !== "string") throw KernelError.invalidInput("Titre et début requis pour créer l'événement.");
      if (!body.title.trim()) throw KernelError.invalidInput("Titre d'événement vide refusé.");
      const start = new Date(body.start);
      if (Number.isNaN(start.getTime())) throw KernelError.invalidInput("Date de début invalide : utilisez le sélecteur de date.");
      if (typeof body.end === "string" && body.end) {
        const end = new Date(body.end);
        if (Number.isNaN(end.getTime())) throw KernelError.invalidInput("Date de fin invalide.");
        if (end.getTime() < start.getTime()) throw KernelError.invalidInput("La fin précède le début : corrigez les dates.");
      }
      if (body.confirmed !== true) throw KernelError.invalidInput("Confirmez explicitement la création de l'événement.");
      const out = await withAccessToken(secret, { tenantId: auth.tenant.id, fetchImpl: fetch }, (token) =>
        createCalendarEvent(token, {
          title: body.title as string, start: body.start as string,
          end: typeof body.end === "string" && body.end ? body.end : null,
          location: typeof body.location === "string" ? body.location : undefined,
          description: typeof body.description === "string" ? body.description : undefined,
        }, { fetchImpl: fetch }),
      );
      if (!out.ok) {
        if (out.code === "reauth_required") throw KernelError.unauthorized("Boîte à reconnecter : consentement Google expiré ou révoqué.");
        if (out.code === "forbidden") throw KernelError.invalidInput(explainGmailError(out.code, out.message, scope));
        throw KernelError.unavailable(explainGmailError(out.code, out.message, scope));
      }
      return { event: out.value };
    }
    if (op === "update") {
      if (typeof body.eventId !== "string") throw KernelError.invalidInput("`eventId` requis.");
      if (body.confirmed !== true) throw KernelError.invalidInput("Confirmez explicitement la modification.");
      const before = await withAccessToken(secret, { tenantId: auth.tenant.id, fetchImpl: fetch }, (token) =>
        getCalendarEvent(token, body.eventId as string, { fetchImpl: fetch }),
      );
      if (!before.ok) {
        if (before.code === "reauth_required") throw KernelError.unauthorized("Boîte à reconnecter.");
        if (before.code === "not_found") throw KernelError.notFound("Événement introuvable : il a été supprimé ou déplacé. Rechargez l'agenda.");
        throw KernelError.unavailable(explainGmailError(before.code, before.message, scope));
      }
      const out = await withAccessToken(secret, { tenantId: auth.tenant.id, fetchImpl: fetch }, (token) =>
        patchCalendarEvent(token, body.eventId as string, {
          title: typeof body.title === "string" ? body.title : undefined,
          start: typeof body.start === "string" ? body.start : undefined,
          end: body.end === null ? null : typeof body.end === "string" && body.end ? body.end : undefined,
          location: typeof body.location === "string" ? body.location : undefined,
          description: typeof body.description === "string" ? body.description : undefined,
        }, { fetchImpl: fetch }),
      );
      if (!out.ok) {
        if (out.code === "reauth_required") throw KernelError.unauthorized("Boîte à reconnecter : consentement Google expiré ou révoqué.");
        if (out.code === "not_found") throw KernelError.notFound("Événement introuvable : il a été supprimé ou déplacé. Rechargez l'agenda.");
        if (out.code === "forbidden") throw KernelError.invalidInput(explainGmailError(out.code, out.message, scope));
        throw KernelError.unavailable(explainGmailError(out.code, out.message, scope));
      }
      return { event: out.value };
    }
    if (typeof body.eventId !== "string") throw KernelError.invalidInput("`eventId` requis.");
    if (body.confirmed !== true) throw KernelError.invalidInput("Confirmez explicitement la suppression.");
    const target = await withAccessToken(secret, { tenantId: auth.tenant.id, fetchImpl: fetch }, (token) =>
      getCalendarEvent(token, body.eventId as string, { fetchImpl: fetch }),
    );
    if (!target.ok) {
      if (target.code === "reauth_required") throw KernelError.unauthorized("Boîte à reconnecter.");
      if (target.code === "not_found") throw KernelError.notFound("Événement déjà supprimé : rechargez l'agenda.");
      throw KernelError.unavailable(explainGmailError(target.code, target.message, scope));
    }
    const out = await withAccessToken(secret, { tenantId: auth.tenant.id, fetchImpl: fetch }, (token) =>
      deleteCalendarEvent(token, body.eventId as string, { fetchImpl: fetch }),
    );
    if (!out.ok) {
      if (out.code === "reauth_required") throw KernelError.unauthorized("Boîte à reconnecter : consentement Google expiré ou révoqué.");
      if (out.code === "not_found") throw KernelError.notFound("Événement déjà supprimé : rechargez l'agenda.");
      if (out.code === "forbidden") throw KernelError.invalidInput(explainGmailError(out.code, out.message, scope));
      throw KernelError.unavailable(explainGmailError(out.code, out.message, scope));
    }
    return { deleted: body.eventId };
  });
}
