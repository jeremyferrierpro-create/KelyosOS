/**
 * specs/083 T001-T003 — DevisQuote : la donnée financière STRUCTURÉE du
 * devis Atelier, extraite par LLM borné puis validée zod — jamais parsée
 * depuis la prose de `docs/devis.md` (FR-001).
 *
 * Module PUR : schémas, hash canonique, mapping vers le contrat ERP
 * `DocumentCreateInput`/`DocumentUpdateInput` (types importés — aucune
 * écriture, aucun import d'implémentation `src/lib/erp/*`).
 */
import { createHash } from "node:crypto";
import { z } from "zod";

import { CURRENCIES } from "@/lib/crm/crm-input";
import type { DocumentCreateInput, DocumentUpdateInput } from "@/lib/erp/erp-input";
import { MAX_QUANTITY_HUNDREDTHS, MAX_UNIT_PRICE_CENTS } from "@/lib/erp/money";

export const MAX_DEVIS_LINES = 50;
export const DEVIS_NOTES_MAX = 2000;

const QuoteLineSchema = z.object({
  description: z.string().trim().min(1).max(500),
  /** Quantité décimale (1,5 jour) — convertie en centièmes pour l'ERP. */
  quantity: z.number().positive("La quantité doit être strictement positive."),
  unitPriceCents: z
    .number()
    .int("Le prix unitaire doit être un entier de centimes.")
    .min(0)
    .max(MAX_UNIT_PRICE_CENTS),
  /** Taux de TVA en points de base — requis, jamais inventé (la route ERP le juge au pack légal). */
  taxBps: z.number().int().min(0).max(10_000),
}).superRefine((line, ctx) => {
  // Points de base : 1..100 ressemble à un pourcentage mal converti
  // (ex. 23 pour « 23 % » au lieu de 2300) — refus explicite pour que la
  // tentative suivante reçoive le message. 0 = exonéré reste valide.
  if (line.taxBps > 0 && line.taxBps <= 100) {
    ctx.addIssue({
      code: "custom",
      path: ["taxBps"],
      message: `taxBps=${line.taxBps} ressemble à un pourcentage ; attendu en points de base (ex. 2000 pour 20 %, 550 pour 5,5 %).`,
    });
  }
});

const QuoteClientSchema = z.preprocess(
  // Tolérance bornée : une chaîne = un nom de client, jamais un objet inventé.
  (v) => (typeof v === "string" && v.trim() ? { name: v.trim().slice(0, 200) } : v),
  z.object({
    name: z.string().trim().min(1).max(200),
    email: z.string().trim().email().max(200).optional(),
    phone: z.string().trim().max(40).optional(),
  }),
);

const QuoteAcompteSchema = z
  .object({
    percentBps: z.number().int().min(0).max(10_000).optional(),
    amountCents: z.number().int().min(0).optional(),
  })
  .refine((a) => a.percentBps !== undefined || a.amountCents !== undefined, {
    message: "Un acompte déclare un pourcentage ou un montant, pas rien.",
  });

export const DevisQuoteSchema = z.object({
  currency: z.enum(CURRENCIES).default("EUR"),
  /** null = le brief ne désigne aucun client — jamais deviné. */
  client: QuoteClientSchema.nullable().default(null),
  lines: z.array(QuoteLineSchema).min(1).max(MAX_DEVIS_LINES),
  paymentTermsDays: z.number().int().min(0).max(365).nullable().default(null),
  paymentTermsText: z.string().trim().max(500).nullable().default(null),
  acompte: QuoteAcompteSchema.nullable().default(null),
  conditions: z.preprocess(
    // Tolérance bornée : un tableau de chaînes = plusieurs conditions jointes.
    (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string").join(" ; ").slice(0, 1500) || null : v),
    z.string().trim().max(1500).nullable(),
  ).default(null),
});

export type DevisQuote = z.infer<typeof DevisQuoteSchema>;
export type DevisQuoteLine = z.infer<typeof QuoteLineSchema>;

/** Quantité décimale → centièmes ERP, entier borné. Refus net si non convertible. */
export function quantityToHundredths(quantity: number): number {
  const hundredths = Math.round(quantity * 100);
  if (!Number.isInteger(hundredths) || hundredths < 1 || hundredths > MAX_QUANTITY_HUNDREDTHS) {
    throw new RangeError(`Quantité hors bornes ERP : ${quantity}`);
  }
  return hundredths;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Empreinte canonique (clés triées récursivement) — base de l'idempotence projet↔document. */
export function quoteHash(quote: DevisQuote): string {
  return createHash("sha256").update(canonical(quote)).digest("hex");
}

function acompteNote(quote: DevisQuote): string | null {
  if (!quote.acompte) return null;
  if (quote.acompte.percentBps !== undefined) {
    return `Acompte : ${quote.acompte.percentBps / 100} % à la commande.`;
  }
  return `Acompte : ${(quote.acompte.amountCents ?? 0) / 100} ${quote.currency} à la commande.`;
}

function buildNotes(quote: DevisQuote, project: { name: string; slug: string }): string {
  const parts = [
    `Projet Atelier « ${project.name} » (${project.slug}).`,
    acompteNote(quote),
    quote.paymentTermsText ?? null,
    quote.conditions ?? null,
  ].filter((p): p is string => p !== null && p.trim().length > 0);
  return parts.join("\n").slice(0, DEVIS_NOTES_MAX);
}

/**
 * Mappe la quote vers le contrat ERP. `contactId` est OBLIGATOIRE et
 * fourni par l'appelant (résolution honnête — jamais généré ici).
 * Le projet est tracé par `references[{kind:"project"}]` (provenance FR-002).
 */
export function quoteToDocumentInput(
  quote: DevisQuote,
  contactId: string,
  project: { id: string; name: string; slug: string },
): DocumentCreateInput {
  return {
    kind: "quote",
    contactId,
    currency: quote.currency,
    paymentTermDays: quote.paymentTermsDays ?? undefined,
    notes: buildNotes(quote, project),
    references: [{ kind: "project", value: project.slug, uri: project.id }],
    lines: quote.lines.map((l) => ({
      description: l.description,
      quantityHundredths: quantityToHundredths(l.quantity),
      unitPriceCents: l.unitPriceCents,
      taxBps: l.taxBps,
    })),
  };
}

/** Variante PATCH : seuls les champs dérivés de la quote (lignes + notes). */
export function quoteToDocumentPatch(
  quote: DevisQuote,
  project: { name: string; slug: string },
): Pick<DocumentUpdateInput, "lines" | "notes" | "paymentTerms" | "paymentTermDays"> {
  return {
    lines: quote.lines.map((l) => ({
      description: l.description,
      quantityHundredths: quantityToHundredths(l.quantity),
      unitPriceCents: l.unitPriceCents,
      taxBps: l.taxBps,
    })),
    notes: buildNotes(quote, project),
    paymentTerms: quote.paymentTermsText ?? undefined,
    paymentTermDays: quote.paymentTermsDays ?? undefined,
  };
}
