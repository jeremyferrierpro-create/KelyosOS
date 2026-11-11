import { z } from "zod";
import { KernelError } from "@/lib/kernel/errors";

export const CalendarEventInput = z.object({
  title: z.string().trim().min(1, "Titre requis.").max(200),
  description: z.string().max(2000).nullable().optional(),
  startAt: z.string().min(1, "Début requis."),
  endAt: z.string().nullable().optional(),
  location: z.string().max(200).nullable().optional(),
}).passthrough();
export type CalendarEventInput = z.infer<typeof CalendarEventInput>;

/** Champs qui transitent dans l'API mais ne sont PAS validés par le schéma (contexte, jamais persisté tel quel). */
const META_KEYS = new Set(["op", "confirmed", "id", "accountId"]);

function asUuidOrNull(raw: unknown, champ: string): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) {
    throw KernelError.invalidInput(`${champ} invalide.`);
  }
  return raw;
}

function stripMeta(raw: unknown): Record<string, unknown> {
  const src = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) if (!META_KEYS.has(k)) out[k] = v;
  return out;
}

function toDate(raw: unknown, champ: string): Date | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const d = new Date(String(raw));
  if (Number.isNaN(d.getTime())) throw KernelError.invalidInput(`Date invalide : ${champ}. Utilisez le sélecteur de date.`);
  return d;
}

export function normalizeEventInput(raw: unknown): {
  title: string; description: string | null; startAt: Date; endAt: Date | null;
  location: string | null; contactId: string | null; dealId: string | null; documentId: string | null; mailAccountId: string | null;
} {
  const parsed = CalendarEventInput.safeParse(stripMeta(raw));
  if (!parsed.success) {
    throw KernelError.invalidInput(parsed.error.issues[0]?.message ?? "Événement invalide.");
  }
  const v = parsed.data;
  const startAt = toDate(v.startAt, "début");
  if (!startAt) throw KernelError.invalidInput("Début requis.");
  const endAt = toDate(v.endAt ?? null, "fin");
  if (endAt && endAt.getTime() < startAt.getTime()) throw KernelError.invalidInput("La fin précède le début : corrigez les dates.");
  const src = stripMeta(raw);
  return {
    title: v.title.trim(), description: v.description?.trim() ? v.description.trim() : null,
    startAt, endAt, location: v.location?.trim() ? v.location!.trim() : null,
    contactId: asUuidOrNull(src.contactId ?? null, "Contact"),
    dealId: asUuidOrNull(src.dealId ?? null, "Affaire"),
    documentId: asUuidOrNull(src.documentId ?? null, "Document"),
    mailAccountId: asUuidOrNull(src.mailAccountId ?? null, "Boîte"),
  };
}
