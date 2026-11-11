import { z } from "zod";
import { KernelError } from "./errors";
import { SCOPE } from "./types";
import type { ToolDefinition, ToolRunContext } from "./tools";
import { readAccountSecret } from "@/lib/mail/repository-accounts";
import { withAccessToken } from "@/lib/mail/session-token";
import {
  listMessages, getMessage, modifyLabels, deleteMessage, listLabels, listCalendarEvents, getCalendarEvent, createCalendarEvent, patchCalendarEvent, deleteCalendarEvent, listCalendars,
  type GmailOutcome,
} from "@/lib/mail/gmail";

/** Outils Mail gouvernés : lecture et tri explicites. Aucun envoi ici : l'envoi reste reply + revue. */

const BaseInput = z.object({
  accountId: z.string().min(1).max(100).optional(),
  messageId: z.string().min(1).max(256).optional(),
}).strict();

const ToolCtxInput = z.object({ tenantId: z.string().min(1).optional() }).passthrough();
void ToolCtxInput;

function authOf(ctx: ToolRunContext): string {
  const raw = (ctx as unknown as Record<string, unknown>);
  const tenantId = typeof raw.tenantId === "string" && raw.tenantId.length > 0 ? raw.tenantId : undefined;
  if (!tenantId) throw KernelError.unauthorized("Contexte tenant requis pour Mail.");
  return tenantId;
}

async function secretFor(tenantId: string, accountId?: string) {
  return readAccountSecret({ tenantId, accountId });
}

function failOf<T>(r: Extract<GmailOutcome<T>, { ok: false }>): never {
  if (r.code === "reauth_required") throw KernelError.unauthorized("Boîte à reconnecter : consentement Gmail expiré.");
  if (r.code === "not_found") throw KernelError.notFound("Message introuvable.");
  throw KernelError.unavailable(`Gmail indisponible (${r.code}) : ${r.message}`);
}

const mailList: ToolDefinition<z.infer<typeof BaseInput> & { q?: string; max?: number }> = {
  id: "mail.list",
  description: "Liste les messages Gmail d'une boîte (résumés, sans corps). Lecture seule.",
  inputSchema: BaseInput.extend({ q: z.string().max(300).default(""), max: z.coerce.number().int().min(1).max(25).default(10), tenantId: z.string().min(1) }),
  permissions: [SCOPE.mailRead],
  risk: "low",
  readOnly: true,
  real: true,
  async run(input, ctx) {
    const tenantId = authOf(ctx);
    const secret = await secretFor(tenantId, input.accountId);
    const out = await withAccessToken(secret, { tenantId, fetchImpl: fetch }, async (token) => {
      const ids = await listMessages(token, input.q ?? "", input.max ?? 10, { fetchImpl: fetch });
      if (!ids.ok) return ids;
      const items: unknown[] = [];
      for (const mid of ids.value.ids) {
        const m = await getMessage(token, mid, { fetchImpl: fetch });
        if (!m.ok) return m;
        const next = m.value as unknown as Record<string, unknown>;
        delete next.body;
        delete next.html;
        items.push(next);
      }
      const labels = await listLabels(token, { fetchImpl: fetch });
      return { ok: true, value: { messages: items, estimate: ids.value.estimate, labels: labels.ok ? labels.value : [] } } as const;
    });
    if (!out.ok) failOf(out);
    return { tool: "mail.list", real: true, ...((out as unknown as { value: Record<string, unknown> }).value) };
  },
};

const mailRead: ToolDefinition<z.infer<typeof BaseInput>> = {
  id: "mail.read",
  description: "Lit un message Gmail complet (corps + HTML nettoyé + pièces jointes décrites). Lecture seule.",
  inputSchema: BaseInput.extend({ messageId: z.string().min(1).max(256), tenantId: z.string().min(1) }),
  permissions: [SCOPE.mailRead],
  risk: "low",
  readOnly: true,
  real: true,
  async run(input, ctx) {
    const tenantId = authOf(ctx);
    const secret = await secretFor(tenantId, input.accountId);
    const out = await withAccessToken(secret, { tenantId, fetchImpl: fetch }, (token) => getMessage(token, input.messageId!, { fetchImpl: fetch }));
    if (!out.ok) failOf(out);
    return { tool: "mail.read", real: true, message: (out as unknown as { value: unknown }).value };
  },
};

const LABEL_OPS: Record<string, { add?: string[]; remove?: string[] }> = {
  archive: { remove: ["INBOX"] },
  spam: { add: ["SPAM"], remove: ["INBOX"] },
  trash: { add: ["TRASH"], remove: ["INBOX", "SPAM"] },
  star: { add: ["STARRED"] },
  unstar: { remove: ["STARRED"] },
  read: { remove: ["UNREAD"] },
  unread: { add: ["UNREAD"] },
};

function mailOp(id: string, op: keyof typeof LABEL_OPS, description: string): ToolDefinition<z.infer<typeof BaseInput>> {
  return {
    id,
    description,
    inputSchema: BaseInput.extend({ messageId: z.string().min(1).max(256), tenantId: z.string().min(1) }),
    permissions: [SCOPE.mailWrite],
    risk: "medium",
    readOnly: false,
    real: true,
    async run(input, ctx) {
      const tenantId = authOf(ctx);
      const secret = await secretFor(tenantId, input.accountId);
      const out = await withAccessToken(secret, { tenantId, fetchImpl: fetch }, (token) =>
        modifyLabels(token, input.messageId!, LABEL_OPS[op], { fetchImpl: fetch }),
      );
      if (!out.ok) failOf(out);
      return { tool: id, real: true, id: input.messageId, op };
    },
  };
}

const mailDelete: ToolDefinition<z.infer<typeof BaseInput>> = {
  id: "mail.delete",
  description: "Suppression définitive d'un message Gmail. Destructeur : approbation exigée.",
  inputSchema: BaseInput.extend({ messageId: z.string().min(1).max(256), tenantId: z.string().min(1) }),
  permissions: [SCOPE.mailWrite],
  risk: "high",
  readOnly: false,
  real: true,
  async run(input, ctx) {
    const tenantId = authOf(ctx);
    const secret = await secretFor(tenantId, input.accountId);
    const out = await withAccessToken(secret, { tenantId, fetchImpl: fetch }, (token) =>
      deleteMessage(token, input.messageId!, { fetchImpl: fetch }),
    );
    if (!out.ok) failOf(out);
    return { tool: "mail.delete", real: true, id: input.messageId };
  },
};

const mailAgenda: ToolDefinition<{ accountId?: string; from?: string; to?: string; max?: number }> = {
  id: "mail.agenda",
  description: "Agenda Google : liste les CALENDRIERS puis les événements à venir (diagnostic si aucun). Lecture seule.",
  inputSchema: BaseInput.extend({ from: z.string().max(64).optional(), to: z.string().max(64).optional(), max: z.coerce.number().int().min(1).max(50).default(10), tenantId: z.string().min(1) }),
  permissions: [SCOPE.mailRead],
  risk: "low",
  readOnly: true,
  real: true,
  async run(input, ctx) {
    const tenantId = authOf(ctx);
    const secret = await secretFor(tenantId, input.accountId);
    const out = await withAccessToken(secret, { tenantId, fetchImpl: fetch }, async (token) => {
      const cals = await listCalendars(token, { fetchImpl: fetch });
      if (!cals.ok) return cals;
      const evts = await listCalendarEvents(token, { from: input.from, to: input.to, max: input.max ?? 10 }, { fetchImpl: fetch });
      if (!evts.ok) return evts;
      return { ok: true, value: { calendars: cals.value, events: evts.value } } as const;
    });
    if (!out.ok) failOf(out);
    return { tool: "mail.agenda", real: true, ...(out as unknown as { value: Record<string, unknown> }).value };
  },
};

const EventInput = BaseInput.extend({
  tenantId: z.string().min(1),
  eventId: z.string().min(1).max(256).optional(),
  title: z.string().min(1).max(200).optional(),
  start: z.string().min(1).max(64).optional(),
  end: z.string().max(64).nullable().optional(),
  location: z.string().max(200).optional(),
  description: z.string().max(2000).optional(),
});

const mailEventCreate: ToolDefinition<z.infer<typeof EventInput>> = {
  id: "mail.event-create",
  description: "Crée un événement d'agenda Google (titre + début requis). Écriture : approbation exigée.",
  inputSchema: EventInput.extend({ title: z.string().min(1).max(200), start: z.string().min(1).max(64), tenantId: z.string().min(1) }),
  permissions: [SCOPE.mailWrite],
  risk: "high",
  readOnly: false,
  real: true,
  async run(input, ctx) {
    const tenantId = authOf(ctx);
    const secret = await secretFor(tenantId, input.accountId);
    const out = await withAccessToken(secret, { tenantId, fetchImpl: fetch }, (token) =>
      createCalendarEvent(token, { title: input.title!, start: input.start!, end: input.end ?? null, location: input.location, description: input.description }, { fetchImpl: fetch }),
    );
    if (!out.ok) failOf(out);
    return { tool: "mail.event-create", real: true, event: (out as unknown as { value: unknown }).value };
  },
};

const mailEventUpdate: ToolDefinition<z.infer<typeof EventInput>> = {
  id: "mail.event-update",
  description: "Modifie un événement d'agenda Google (relit avant d'écrire, champs partiels). Écriture : approbation exigée.",
  inputSchema: EventInput.extend({ eventId: z.string().min(1).max(256), tenantId: z.string().min(1) }),
  permissions: [SCOPE.mailWrite],
  risk: "high",
  readOnly: false,
  real: true,
  async run(input, ctx) {
    const tenantId = authOf(ctx);
    const secret = await secretFor(tenantId, input.accountId);
    const before = await withAccessToken(secret, { tenantId, fetchImpl: fetch }, (token) =>
      getCalendarEvent(token, input.eventId!, { fetchImpl: fetch }),
    );
    if (!before.ok) failOf(before);
    const out = await withAccessToken(secret, { tenantId, fetchImpl: fetch }, (token) =>
      patchCalendarEvent(token, input.eventId!, { title: input.title, start: input.start, end: input.end, location: input.location, description: input.description }, { fetchImpl: fetch }),
    );
    if (!out.ok) failOf(out);
    return { tool: "mail.event-update", real: true, event: (out as unknown as { value: unknown }).value };
  },
};

const mailEventGet: ToolDefinition<z.infer<typeof EventInput>> = {
  id: "mail.event-get",
  description: "Relit un événement d'agenda Google avant modification ou suppression. Lecture seule.",
  inputSchema: EventInput.extend({ eventId: z.string().min(1).max(256), tenantId: z.string().min(1) }),
  permissions: [SCOPE.mailRead],
  risk: "low",
  readOnly: true,
  real: true,
  async run(input, ctx) {
    const tenantId = authOf(ctx);
    const secret = await secretFor(tenantId, input.accountId);
    const out = await withAccessToken(secret, { tenantId, fetchImpl: fetch }, (token) =>
      getCalendarEvent(token, input.eventId!, { fetchImpl: fetch }),
    );
    if (!out.ok) failOf(out);
    return { tool: "mail.event-get", real: true, event: (out as unknown as { value: unknown }).value };
  },
};

const mailEventDelete: ToolDefinition<z.infer<typeof EventInput>> = {
  id: "mail.event-delete",
  description: "Supprime un événement d'agenda Google. Destructeur : approbation exigée.",
  inputSchema: EventInput.extend({ eventId: z.string().min(1).max(256), tenantId: z.string().min(1) }),
  permissions: [SCOPE.mailWrite],
  risk: "high",
  readOnly: false,
  real: true,
  async run(input, ctx) {
    const tenantId = authOf(ctx);
    const secret = await secretFor(tenantId, input.accountId);
    const out = await withAccessToken(secret, { tenantId, fetchImpl: fetch }, (token) =>
      deleteCalendarEvent(token, input.eventId!, { fetchImpl: fetch }),
    );
    if (!out.ok) failOf(out);
    return { tool: "mail.event-delete", real: true, id: input.eventId };
  },
};

export const MAIL_TOOLS: ToolDefinition[] = [
  mailList, mailRead,
  mailOp("mail.archive", "archive", "Archive un message Gmail (retire INBOX)."),
  mailOp("mail.spam", "spam", "Signale un spam Gmail (SPAM, retire INBOX)."),
  mailOp("mail.trash", "trash", "Met un message Gmail à la corbeille."),
  mailOp("mail.star", "star", "Ajoute une étoile à un message Gmail."),
  mailOp("mail.unstar", "unstar", "Retire l'étoile d'un message Gmail."),
  mailOp("mail.read-state", "read", "Marque un message Gmail comme lu."),
  mailOp("mail.unread-state", "unread", "Marque un message Gmail comme non lu."),
  mailDelete, mailAgenda, mailEventGet, mailEventCreate, mailEventUpdate, mailEventDelete,
];
