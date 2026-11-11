/** Phase 2 T010/T011 — premier outil CRM gouverné (051) : enveloppe de `createContact`. */

import { z } from "zod";
import { SCOPE } from "./types";
import type { ToolDefinition, ToolRunContext } from "./tools";
import { KernelError } from "./errors";
import { ContactCreateInputSchema } from "@/lib/crm/crm-input";
import { createContact } from "@/lib/crm/repository";

/** Clés serveur : injectées par `execution.ts`, refusées côté client. */
const ServerKeys = z.object({
  tenantId: z.string().min(1),
  createdBy: z.string().min(1),
});

export const CrmContactCreateInputSchema = ContactCreateInputSchema.extend({
  tenantId: z.string().min(1).optional(),
  createdBy: z.string().min(1).optional(),
}).strict().superRefine((val, ctx) => {
  if (val.tenantId !== undefined) {
    ctx.addIssue({ code: "custom", path: ["tenantId"], message: "Clé serveur : fournie par la session, jamais par le client." });
  }
  if (val.createdBy !== undefined) {
    ctx.addIssue({ code: "custom", path: ["createdBy"], message: "Clé serveur : fournie par la session, jamais par le client." });
  }
});
export type CrmContactCreateInput = z.infer<typeof CrmContactCreateInputSchema>;

function serverCtx(ctx: ToolRunContext): { tenantId: string; createdBy: string } {
  const raw = ctx as unknown as Record<string, unknown>;
  const tenantId = typeof raw.tenantId === "string" && raw.tenantId.length > 0 ? raw.tenantId : undefined;
  const createdBy = typeof raw.createdBy === "string" && raw.createdBy.length > 0 ? raw.createdBy : undefined;
  const parsed = ServerKeys.safeParse({ tenantId, createdBy });
  if (!parsed.success) throw KernelError.unauthorized("Contexte tenant requis pour CRM.");
  return parsed.data;
}

const crmContactCreate: ToolDefinition<CrmContactCreateInput> = {
  id: "crm.contact.create",
  description: "Crée un contact CRM dans le tenant de la session (enveloppe de la voie gouvernée existante). Écriture : approbation exigée.",
  inputSchema: CrmContactCreateInputSchema,
  permissions: [SCOPE.crmWrite],
  risk: "high",
  readOnly: false,
  real: true,
  async run(input, ctx) {
    const { tenantId, createdBy } = serverCtx(ctx);
    const contact = await createContact(tenantId, {
      name: input.name,
      company: input.company,
      email: input.email,
      phone: input.phone,
      status: input.status,
      notes: input.notes,
      projectId: input.projectId,
    }, createdBy);
    return { tool: "crm.contact.create", real: true, contact };
  },
};

export const CRM_TOOLS: ToolDefinition[] = [crmContactCreate];
