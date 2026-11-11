import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { calendarEvents } from "@/lib/db/schema";
import { KernelError } from "@/lib/kernel/errors";
import { normalizeEventInput } from "./calendar-input";

export interface CalendarView {
  id: string; title: string; description: string | null;
  startAt: string; endAt: string | null; location: string | null;
  contactId: string | null; dealId: string | null; documentId: string | null;
  mailAccountId: string | null; googleEventId: string | null;
}

function toView(r: typeof calendarEvents.$inferSelect): CalendarView {
  return {
    id: r.id, title: r.title, description: r.description,
    startAt: r.startAt.toISOString(), endAt: r.endAt ? r.endAt.toISOString() : null, location: r.location,
    contactId: r.contactId, dealId: r.dealId, documentId: r.documentId,
    mailAccountId: r.mailAccountId, googleEventId: r.googleEventId,
  };
}

export async function listCalendar(tenantId: string, opts?: { from?: string; limit?: number }): Promise<CalendarView[]> {
  const from = opts?.from ? new Date(opts.from) : new Date();
  const limit = Math.min(Math.max(opts?.limit ?? 25, 1), 100);
  const rows = await getDb().select().from(calendarEvents)
    .where(and(eq(calendarEvents.tenantId, tenantId), gte(calendarEvents.startAt, from)))
    .orderBy(calendarEvents.startAt).limit(limit);
  return rows.map(toView);
}

export async function getCalendarEvent(tenantId: string, id: string): Promise<CalendarView | null> {
  const rows = await getDb().select().from(calendarEvents)
    .where(and(eq(calendarEvents.tenantId, tenantId), eq(calendarEvents.id, id))).limit(1);
  return rows[0] ? toView(rows[0]) : null;
}

export async function createCalendarEvent(tenantId: string, raw: unknown, createdBy: string | null): Promise<CalendarView> {
  const v = normalizeEventInput(raw);
  const [row] = await getDb().insert(calendarEvents).values({
    tenantId, title: v.title, description: v.description, startAt: v.startAt, endAt: v.endAt,
    location: v.location, contactId: v.contactId, dealId: v.dealId, documentId: v.documentId,
    mailAccountId: v.mailAccountId, createdBy,
  }).returning();
  if (!row) throw KernelError.unavailable("Création impossible.");
  return toView(row);
}

export async function updateCalendarEvent(tenantId: string, id: string, raw: unknown): Promise<CalendarView> {
  const v = normalizeEventInput(raw);
  const [row] = await getDb().update(calendarEvents).set({
    title: v.title, description: v.description, startAt: v.startAt, endAt: v.endAt,
    location: v.location, contactId: v.contactId, dealId: v.dealId, documentId: v.documentId,
    mailAccountId: v.mailAccountId, updatedAt: new Date(),
  }).where(and(eq(calendarEvents.tenantId, tenantId), eq(calendarEvents.id, id))).returning();
  if (!row) throw KernelError.notFound("Rendez-vous introuvable : il a été supprimé. Rechargez l'agenda.");
  return toView(row);
}

export async function deleteCalendarEvent(tenantId: string, id: string): Promise<void> {
  // Suppression réelle, pas de corbeille : confirmée à l'écran avant l'appel.
  const rows = await getDb().delete(calendarEvents)
    .where(and(eq(calendarEvents.tenantId, tenantId), eq(calendarEvents.id, id))).returning({ id: calendarEvents.id });
  if (rows.length === 0) throw KernelError.notFound("Rendez-vous déjà supprimé : rechargez l'agenda.");
}

export async function setGoogleMirror(tenantId: string, id: string, googleEventId: string | null): Promise<void> {
  await getDb().update(calendarEvents).set({ googleEventId, updatedAt: new Date() })
    .where(and(eq(calendarEvents.tenantId, tenantId), eq(calendarEvents.id, id)));
}
