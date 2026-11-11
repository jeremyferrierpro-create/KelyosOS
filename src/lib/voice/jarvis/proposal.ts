/** Phase 2 — moteur pur Jarvis (051) : proposition d'action structurée. */

import { z } from "zod";
import { CONTACT_NAME_MAX, CONTACT_EMAIL_MAX, CONTACT_COMPANY_MAX, CONTACT_PHONE_MAX, CONTACT_NOTES_MAX } from "@/lib/crm/crm-input";

/** Outil livré à 051 : un seul membre, tout autre nom = refus `tool-unknown`. */
export const JARVIS_TOOL_IDS = ["crm.contact.create"] as const;
export type JarvisToolId = (typeof JARVIS_TOOL_IDS)[number];

const EmailField = z
  .string()
  .trim()
  .min(1, "L'e-mail du contact est requis.")
  .max(CONTACT_EMAIL_MAX, "Adresse e-mail trop longue.")
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Adresse e-mail invalide.");

/** Args partiels : la clarification complète, jamais le modèle qui devine. */
export const JarvisArgsSchema = z.object({
  name: z.string().trim().min(1, "Le nom du contact est requis.").max(CONTACT_NAME_MAX, "Nom trop long.").optional(),
  company: z.string().trim().max(CONTACT_COMPANY_MAX, "Société trop longue.").nullish(),
  email: EmailField.optional(),
  phone: z.string().trim().max(CONTACT_PHONE_MAX, "Téléphone trop long.").nullish(),
  projectId: z.string().uuid("ID d'espace invalide.").nullish(),
  notes: z.string().trim().max(CONTACT_NOTES_MAX, "Notes trop longues.").nullish(),
}).strict();
export type JarvisArgs = z.infer<typeof JarvisArgsSchema>;

export const PROPOSAL_STATES = ["incomplete", "awaiting_consent", "approved", "refused", "expired"] as const;
export type ProposalState = (typeof PROPOSAL_STATES)[number];

/** TTL aligné sur la garde #09 (15 min). */
export const PROPOSAL_TTL_MS = 15 * 60 * 1000;

export const ProposalSchema = z.object({
  tool: z.enum(JARVIS_TOOL_IDS),
  args: JarvisArgsSchema,
  state: z.enum(PROPOSAL_STATES),
  missingFields: z.array(z.string()),
  expiresAt: z.string(),
  idempotencyKey: z.string().min(1),
}).strict();
export type Proposal = z.infer<typeof ProposalSchema>;

/** Champs requis pour compléter (contrat `createContact` : name + email). */
const REQUIRED_FIELDS = ["name", "email"] as const;

/** Calcule les champs manquants depuis le contrat, jamais devinés. */
export function missingFieldsFor(args: JarvisArgs): string[] {
  const missing: string[] = [];
  if (!args.name?.trim()) missing.push("name");
  const email = args.email?.trim() ?? "";
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) missing.push("email");
  return missing;
}

void REQUIRED_FIELDS;

/** Construit une proposition : état dérivé, `expiresAt` borné, sans tenant. */
export function buildProposal(tool: string, args: JarvisArgs, now = Date.now()): Proposal {
  const parsed = z.enum(JARVIS_TOOL_IDS).safeParse(tool);
  if (!parsed.success) {
    throw new Error(`tool-unknown : outil « ${tool} » hors catalogue fermé.`);
  }
  const missing = missingFieldsFor(args);
  return {
    tool: parsed.data,
    args,
    state: missing.length === 0 ? "awaiting_consent" : "incomplete",
    missingFields: missing,
    expiresAt: new Date(now + PROPOSAL_TTL_MS).toISOString(),
    idempotencyKey: idempotencyKeyFor(parsed.data, args),
  };
}

/** Clé d'idempotence dérivée du contenu normalisé (patron `voiceIdempotencyKey`). */
export function idempotencyKeyFor(tool: JarvisToolId, args: JarvisArgs): string {
  const norm = JSON.stringify({
    tool,
    name: args.name?.trim().toLowerCase() ?? "",
    email: args.email?.trim().toLowerCase() ?? "",
    company: args.company?.trim().toLowerCase() ?? "",
    phone: args.phone?.trim() ?? "",
    projectId: args.projectId ?? "",
  });
  let hash = 0;
  for (let i = 0; i < norm.length; i++) {
    hash = (hash * 31 + norm.charCodeAt(i)) | 0;
  }
  return `jarvis-051-${Math.abs(hash).toString(16)}`;
}

/** Expirée → refus, jamais de relance auto (principe II). */
export function isExpired(proposal: Proposal, now = Date.now()): boolean {
  return new Date(proposal.expiresAt).getTime() <= now;
}
