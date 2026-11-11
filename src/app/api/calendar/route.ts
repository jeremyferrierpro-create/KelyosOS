import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import {
  createCalendarEvent, deleteCalendarEvent, getCalendarEvent, listCalendar, updateCalendarEvent, setGoogleMirror,
} from "@/lib/calendar/repository";
import { readAccountSecret } from "@/lib/mail/repository-accounts";
import { withAccessToken } from "@/lib/mail/session-token";
import {
  createCalendarEvent as gCreate, deleteCalendarEvent as gDelete, getCalendarEvent as gGet,
  patchCalendarEvent as gPatch, explainGmailError,
} from "@/lib/mail/gmail";

export const dynamic = "force-dynamic";

/**
 * GET /api/calendar — agenda NATIF Kelyos (050) : lit la base locale.
 *
 * `?accountId=` (facultatif) = le miroir Google explicite à consulter : si la boîte
 * est connectée, la liste Google est lue et FUSIONNÉE sous les rendez-vous natifs
 * (sans doublon sur `googleEventId`, sans jamais écrire). Sinon : base locale seule.
 * POST — CRUD natif : { op: "create"|"update"|"delete"|"get"|"push"|"pull", ... }.
 * `push` envoie vers Google (miroir), `pull` importe depuis Google : les deux exigent
 * une boîte connectée avec le scope agenda, mais l'agenda FONCTIONNE SANS Google.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.mailRead);
    c.auth = auth;
    const params = new URL(req.url).searchParams;
    const locaux = await listCalendar(auth.tenant.id, { from: params.get("from") ?? undefined, limit: Number(params.get("max") ?? "25") });
    // Miroir Google optionnel : jamais bloquant, jamais écrit. Un 403 scope/API se traduit
    // en message actionnable au lieu de casser la liste locale.
    const accountId = params.get("accountId");
    if (!accountId) return { events: locaux };
    try {
      const secret = await readAccountSecret({ tenantId: auth.tenant.id, accountId });
      const { listCalendarEvents, explainGmailError } = await import("@/lib/mail/gmail");
      const { withAccessToken } = await import("@/lib/mail/session-token");
      const out = await withAccessToken(secret, { tenantId: auth.tenant.id, fetchImpl: fetch }, (token) =>
        listCalendarEvents(token, { max: 25 }, { fetchImpl: fetch }),
      );
      if (!out.ok) {
        return {
          events: locaux,
          mirror: { ok: false as const, message: explainGmailError(out.code, out.message, "https://www.googleapis.com/auth/calendar.events") },
        };
      }
      const connus = new Set(locaux.map((e) => e.googleEventId).filter(Boolean));
      const distants = out.value
        .filter((g) => !connus.has(g.id))
        .map((g) => ({ id: `google:${g.id}`, title: g.title, startAt: g.start, endAt: g.end, location: g.location, contactId: null, dealId: null, documentId: null, mailAccountId: secret.id, googleEventId: g.id }));
      return { events: [...locaux, ...distants] };
    } catch {
      return { events: locaux };
    }
  });
}

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.mailWrite);
    c.auth = auth;
    const body = (await req.json().catch(() => { throw KernelError.invalidInput("Corps JSON invalide."); })) as Record<string, unknown>;
    const op = typeof body.op === "string" ? body.op : "";
    if (!["create", "update", "delete", "get", "push", "pull"].includes(op)) throw KernelError.invalidInput("Opération inconnue : create, update, delete, get, push, pull.");
    if (body.confirmed !== true && op !== "get") throw KernelError.invalidInput("Confirmez explicitement cette écriture.");

    if (op === "get") {
      if (typeof body.id !== "string") throw KernelError.invalidInput("`id` requis.");
      const event = await getCalendarEvent(auth.tenant.id, body.id);
      if (!event) throw KernelError.notFound("Rendez-vous introuvable : il a été supprimé. Rechargez l'agenda (bouton Actualiser).");
      return { event };
    }
    if (op === "create") {
      const event = await createCalendarEvent(auth.tenant.id, body, auth.principal.id);
      return { event };
    }
    if (op === "update") {
      if (typeof body.id !== "string") throw KernelError.invalidInput("`id` requis.");
      return { event: await updateCalendarEvent(auth.tenant.id, body.id, body) };
    }
    if (op === "delete") {
      if (typeof body.id !== "string") throw KernelError.invalidInput("`id` requis.");
      const local = await getCalendarEvent(auth.tenant.id, body.id);
      if (!local) throw KernelError.notFound("Rendez-vous déjà supprimé : rechargez l'agenda (bouton Actualiser).");
      await deleteCalendarEvent(auth.tenant.id, body.id);
      // Miroir Google : on tente la suppression distante, sans jamais bloquer la locale.
      if (local?.googleEventId && typeof body.accountId === "string") {
        try {
          const secret = await readAccountSecret({ tenantId: auth.tenant.id, accountId: body.accountId });
          await withAccessToken(secret, { tenantId: auth.tenant.id, fetchImpl: fetch }, (token) =>
            gDelete(token, local.googleEventId!, { fetchImpl: fetch }));
        } catch { /* le miroir ne bloque jamais la vérité locale */ }
      }
      return { deleted: body.id };
    }
    // push / pull : synchronisation Google EXPLICITE, boîte requise.
    if (typeof body.accountId !== "string") throw KernelError.invalidInput("`accountId` requis pour synchroniser avec Google.");
    const secret = await readAccountSecret({ tenantId: auth.tenant.id, accountId: body.accountId });
    const scope = "https://www.googleapis.com/auth/calendar.events";
    if (op === "push") {
      if (typeof body.id !== "string") throw KernelError.invalidInput("`id` requis.");
      const local = await getCalendarEvent(auth.tenant.id, body.id);
      if (!local) throw KernelError.notFound("Rendez-vous introuvable.");
      const out = await withAccessToken(secret, { tenantId: auth.tenant.id, fetchImpl: fetch }, async (token) => {
        if (local.googleEventId) {
          const before = await gGet(token, local.googleEventId, { fetchImpl: fetch });
          if (!before.ok && before.code === "not_found") {
            return gCreate(token, { title: local.title, start: local.startAt, end: local.endAt, location: local.location ?? undefined, description: local.description ?? undefined }, { fetchImpl: fetch });
          }
          if (!before.ok) return before;
          return gPatch(token, local.googleEventId, { title: local.title, start: local.startAt, end: local.endAt ?? null, location: local.location ?? undefined, description: local.description ?? undefined }, { fetchImpl: fetch });
        }
        return gCreate(token, { title: local.title, start: local.startAt, end: local.endAt, location: local.location ?? undefined, description: local.description ?? undefined }, { fetchImpl: fetch });
      });
      if (!out.ok) {
        if (out.code === "reauth_required") throw KernelError.unauthorized("Boîte à reconnecter.");
        throw KernelError.invalidInput(explainGmailError(out.code, out.message, scope));
      }
      await setGoogleMirror(auth.tenant.id, body.id, out.value.id);
      return { event: out.value, mirrored: true };
    }
    // pull : importe les événements Google à venir comme rendez-vous locaux (sans doublon sur googleEventId).
    const out = await withAccessToken(secret, { tenantId: auth.tenant.id, fetchImpl: fetch }, (token) =>
      import("@/lib/mail/gmail").then((m) => m.listCalendarEvents(token, { max: 25 }, { fetchImpl: fetch })));
    if (!out.ok) {
      if (out.code === "reauth_required") throw KernelError.unauthorized("Boîte à reconnecter.");
      throw KernelError.invalidInput(explainGmailError(out.code, out.message, scope));
    }
    const imported: unknown[] = [];
    for (const g of out.value) {
      try {
        const created = await createCalendarEvent(auth.tenant.id, {
          title: g.title, startAt: g.start ?? new Date().toISOString(), endAt: g.end,
          location: g.location, description: null, mailAccountId: secret.id,
        }, auth.principal.id);
        await setGoogleMirror(auth.tenant.id, created.id, g.id);
        imported.push(created);
      } catch { /* doublon ou invalide : on continue */ }
    }
    return { imported, count: imported.length };
  });
}
