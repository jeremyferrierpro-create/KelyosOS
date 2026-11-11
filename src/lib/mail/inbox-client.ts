import { z } from "zod";
export const MessageSchema = z.object({
  id: z.string(), threadId: z.string(), from: z.string(), to: z.string(), subject: z.string(),
  snippet: z.string(), date: z.string().nullable(), unread: z.boolean(), labels: z.array(z.string()),
  body: z.string().optional(), html: z.string().nullable().optional(), rfcMessageId: z.string().nullable().optional(), references: z.string().nullable().optional(),
  attachments: z.array(z.object({ id: z.string(), filename: z.string(), mime: z.string(), size: z.number() })).optional(),
});
export type InboxMessage = z.infer<typeof MessageSchema>;
export const InboxSchema = z.object({ messages: z.array(MessageSchema), estimate: z.number(), account: z.string() });
export const LabelSchema = z.object({ id: z.string(), name: z.string(), type: z.string(), unread: z.number() });
export const CalendarEventSchema = z.object({ id: z.string(), title: z.string(), start: z.string().nullable(), end: z.string().nullable(), location: z.string(), link: z.string() });
export async function mailRequest(path: string, body?: unknown, signal?: AbortSignal): Promise<unknown> {
  const res = await fetch(`/api/mail/${path}`, {
    ...(body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    signal,
  });
  const json = await res.json();
  if (!res.ok || json.ok === false) throw new Error(json.error?.message ?? `Messagerie indisponible (${res.status}).`);
  return json.data ?? json;
}
