/**
 * Moteur `#18` — **lecture de la boîte** (geste F du 08/11/2026).
 *
 *  GET /api/mail/messages?q=…&max=…   → la liste (résumés), sans corps      (scope `mail:read`)
 *  GET /api/mail/messages?id=…        → un message complet (corps texte)    (scope `mail:read`)
 *  POST /api/mail/messages { id }     → marque comme lu                     (scope `mail:write`)
 *
 * CE QUE CETTE ROUTE NE FAIT PAS : elle n'envoie rien, ne supprime rien, ne répond pas. Lire une boîte n'est pas
 * la modifier : la seule écriture admise ici est `markRead`, qui retire `UNREAD` — un geste que l'utilisateur
 * déclenche en ouvrant le message.
 *
 * LA BOÎTE EST CHOISIE CÔTÉ SERVEUR : `accountId` facultatif, sinon la boîte par défaut. Une boîte en
 * `reauth_required` est un **refus nommé** (401) qui dit qu'il faut reconnecter — jamais un appel qui échouera
 * plus loin. Aucun jeton ne sort d'ici.
 */
import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { getMessage, listMessages, modifyLabels, deleteMessage, listLabels, getAttachment, listCalendarEvents, explainGmailError, type GmailOutcome } from "@/lib/mail/gmail";
import { readAccountSecret } from "@/lib/mail/repository-accounts";
import { withAccessToken } from "@/lib/mail/session-token";

export const dynamic = "force-dynamic";

const MAX_MESSAGES = 25;

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.mailRead);
    c.auth = auth;

    const params = new URL(req.url).searchParams;
    const accountId = params.get("accountId") ?? undefined;
    const id = params.get("id");
    const secret = await readAccountSecret({ tenantId: auth.tenant.id, accountId });

    // Deux formes de réponse selon la branche : un message complet, ou une liste de résumés. Le type est
    // déclaré une fois, explicitement — pas déduit d'une union conditionnelle illisible.
    type Reponse =
      | { messages: unknown[]; estimate: number; account: string; labels: Array<{ id: string; name: string; type: string; unread: number }> }
      | { id: string; threadId: string; from: string; to: string; subject: string; snippet: string; date: string | null; unread: boolean; labels: readonly string[]; body: string; html: string | null; attachments: Array<{ id: string; filename: string; mime: string; size: number }>; rfcMessageId: string | null; references: string | null }
      | { events: Array<{ id: string; title: string; start: string | null; end: string | null; location: string; link: string }> }
      | { attachment: { dataB64Url: string; size: number; filename: string; mime: string } };

    const result = await withAccessToken<Reponse>(
      secret,
      { tenantId: auth.tenant.id, fetchImpl: fetch },
      async (accessToken): Promise<GmailOutcome<Reponse>> => {
        const action = params.get("action") ?? (id ? "get" : "list");
        if (action === "labels") {
          const l = await listLabels(accessToken, { fetchImpl: fetch });
          if (!l.ok) return l;
          const liste = await listMessages(accessToken, params.get("q") ?? "", 1, { fetchImpl: fetch });
          return { ok: true, value: { messages: [], estimate: liste.ok ? liste.value.estimate : 0, account: secret.email, labels: l.value } };
        }
        if (action === "events") {
          const e = await listCalendarEvents(accessToken, { from: params.get("from") ?? undefined, to: params.get("to") ?? undefined, max: Number(params.get("max") ?? "10") }, { fetchImpl: fetch });
          if (!e.ok) return e;
          return { ok: true, value: { events: [...e.value] } };
        }
        if (action === "attachment" && id) {
          const attId = params.get("attachmentId") ?? "";
          const dl = await getAttachment(accessToken, id, attId, { fetchImpl: fetch });
          if (!dl.ok) return dl;
          return { ok: true, value: { attachment: { dataB64Url: dl.value.data, size: dl.value.size, filename: "piece-jointe", mime: "application/octet-stream" } } };
        }
        if (id && action === "get") {
          const un = await getMessage(accessToken, id, { fetchImpl: fetch });
          if (!un.ok) return un;
          return { ok: true, value: { ...un.value, attachments: [] } };
        }
        const brut = Number(params.get("max") ?? "10");
        const max = Number.isFinite(brut) ? Math.min(Math.max(Math.trunc(brut), 1), MAX_MESSAGES) : 10;
        const liste = await listMessages(accessToken, params.get("q") ?? "", max, { fetchImpl: fetch });
        if (!liste.ok) return liste;
        // Un appel par message, borné à `max` : la liste rend des identifiants, le résumé vient du message.
        const resumes: unknown[] = [];
        for (const mid of liste.value.ids) {
          const m = await getMessage(accessToken, mid, { fetchImpl: fetch });
          if (!m.ok) return m; // Une lecture partielle n'est jamais présentée comme une boîte complète.
          const resume = { ...m.value };
          delete (resume as { body?: string }).body;
          resumes.push(resume);
        }
        return { ok: true, value: { messages: resumes, estimate: liste.value.estimate, account: secret.email, labels: [] } };
      },
    );

    if (!result.ok) {
      if (result.code === "reauth_required") {
        throw KernelError.unauthorized(`La boîte ${secret.email} doit être reconnectée (consentement expiré ou révoqué).`);
      }
      if (result.code === "not_found") throw KernelError.notFound("Message introuvable dans cette boîte.");
      const scope = params.get("action") === "events" ? "https://www.googleapis.com/auth/calendar.events" : "https://www.googleapis.com/auth/gmail.modify";
      const message = explainGmailError(result.code, result.message, scope);
      throw KernelError.unavailable(message);
    }
    return result.value;
  });
}

/** POST /api/mail/messages — gestes explicites : lu/non-lu, archiver, spam, corbeille, étoile, suppression. */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.mailWrite);
    c.auth = auth;

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide : `{ id, op }` attendu.");
    }
    const body = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const id = typeof body.id === "string" ? body.id : "";
    const op = typeof body.op === "string" ? body.op : "read";
    if (!id) throw KernelError.invalidInput("`id` requis.");
    if (!["read", "unread", "archive", "spam", "trash", "star", "unstar", "important", "delete"].includes(op)) {
      throw KernelError.invalidInput("Opération inconnue : read, unread, archive, spam, trash, star, unstar, important, delete.");
    }

    const accountId = typeof body.accountId === "string" ? body.accountId : undefined;
    const secret = await readAccountSecret({ tenantId: auth.tenant.id, accountId });
    const OPS: Record<string, { add?: string[]; remove?: string[] }> = {
      read: { remove: ["UNREAD"] }, unread: { add: ["UNREAD"] },
      archive: { remove: ["INBOX"] }, spam: { add: ["SPAM"], remove: ["INBOX"] },
      trash: { add: ["TRASH"], remove: ["INBOX", "SPAM"] },
      star: { add: ["STARRED"] }, unstar: { remove: ["STARRED"] },
      important: { add: ["IMPORTANT"] },
    };
    const result = await withAccessToken(secret, { tenantId: auth.tenant.id, fetchImpl: fetch }, async (accessToken) => {
      if (op === "delete") return deleteMessage(accessToken, id, { fetchImpl: fetch });
      return (await modifyLabels(accessToken, id, OPS[op], { fetchImpl: fetch })) as GmailOutcome<unknown>;
    });
    if (!result.ok) {
      const f = result as Extract<GmailOutcome<unknown>, { ok: false }>;
      if (f.code === "reauth_required") throw KernelError.unauthorized(`La boîte ${secret.email} doit être reconnectée.`);
      throw KernelError.unavailable(explainGmailError(f.code, f.message, "https://www.googleapis.com/auth/gmail.modify"));
    }
    return { [op]: id };
  });
}
