/**
 * KelyOS kernel — request contracts (Phase 1).
 *
 * Zod-based validation of inbound query/body input. Malformed input is rejected
 * with a fail-closed `invalid_input` (400) BEFORE any business logic runs, so the
 * engines never act on untrusted shapes.
 */
import { z } from "zod";
import { KernelError } from "./errors";

/**
 * Borne UNIQUE de la pagination (défaut CRM mesuré feature 018) : un client qui
 * demanderait plus que cette valeur recevrait un `400` — et l'écran ne chargerait
 * plus. Elle n'existe qu'ici ; `crmClient` et `erpClient` exposent leur propre
 * constante et un test compare les deux (`src/lib/crmClient.pagination.test.ts`).
 */
export const PAGINATION_MAX_LIMIT = 100;

export const PaginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(PAGINATION_MAX_LIMIT).default(50),
});
export type Pagination = z.infer<typeof PaginationSchema>;

/** Body contract to create a governed mission (bounded, trims untrusted input). */
export const MissionCreateSchema = z.object({
  request: z.string().trim().min(1, "La demande est requise.").max(4000, "Demande trop longue."),
  idempotencyKey: z.string().trim().min(1).max(200).optional(),
  // Feature 039 (C-118, D-FK-12) — ancre mission → projet. Optionnelle (rétro-compat : les
  // appels existants passent sans). Validée UUID : un id mal formé est refusé AU SEUIL, jamais
  // transmis au dépôt. L'appartenance tenant est gardée fail-closed à la route (`projectInTenant`).
  projectId: z.string().uuid("Identifiant d'espace invalide.").optional(),
});
export type MissionCreate = z.infer<typeof MissionCreateSchema>;

/**
 * Body contract to execute a mission with a real tool. `args` are intentionally loose
 * here (passthrough) and validated per-tool by the tool's own schema in the execution
 * loop, so this route contract never rejects a tool-specific shape it doesn't own.
 */
export const MissionExecuteSchema = z.object({
  tool: z.string().trim().min(1, "Outil requis.").max(80, "Identifiant d'outil trop long."),
  args: z.unknown().optional(),
});
export type MissionExecute = z.infer<typeof MissionExecuteSchema>;

/**
 * Feature 008 (#09) — body contract d'une décision humaine sur une demande
 * d'approbation. Strictement `approve`/`deny` ; toute autre valeur est un
 * `invalid_input` fail-closed (la décision n'est jamais devinée).
 */
export const ApprovalDecisionSchema = z.object({
  decision: z.enum(["approve", "deny"]),
});
export type ApprovalDecisionBody = z.infer<typeof ApprovalDecisionSchema>;

/**
 * Feature 010 (#02) — body contract d'EXPLICATION d'une décision d'admission.
 * Borné et STRICTEMENT en lecture : `tool` requis (≤80), `missionId?` (≤64, servant
 * UNIQUEMENT à borner la lecture tenant-isolée des approbations), `args` loose
 * (jamais rendu/loggé — utilisé uniquement pour reproduire l'empreinte #09). Aucun champ
 * d'élargissement de scope n'existe : la demande n'approuve et n'exécute rien.
 */
export const DecisionExplainSchema = z.object({
  tool: z.string().trim().min(1, "Outil requis.").max(80, "Identifiant d'outil trop long."),
  missionId: z.string().trim().max(64).optional(),
  args: z.unknown().optional(),
});
export type DecisionExplainBody = z.infer<typeof DecisionExplainSchema>;

/** Parses `data` with a schema or throws a fail-closed invalid_input. */
export function mustParse<S extends z.ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    const flat: Record<string, unknown> = {};
    for (const issue of parsed.error.issues) {
      flat[issue.path.join(".") || "_"] = issue.message;
    }
    throw KernelError.invalidInput("Paramètres invalides.", flat);
  }
  return parsed.data;
}

/** Builds a plain object from URL search params for schema validation. */
export function paramsToObject(sp: URLSearchParams): Record<string, string> {
  const o: Record<string, string> = {};
  sp.forEach((v, k) => {
    o[k] = v;
  });
  return o;
}
