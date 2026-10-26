/**
 * KelyOS kernel — request contracts (Phase 1).
 *
 * Zod-based validation of inbound query/body input. Malformed input is rejected
 * with a fail-closed `invalid_input` (400) BEFORE any business logic runs, so the
 * engines never act on untrusted shapes.
 */
import { z } from "zod";
import { KernelError } from "./errors";

export const PaginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type Pagination = z.infer<typeof PaginationSchema>;

/** Body contract to create a governed mission (bounded, trims untrusted input). */
export const MissionCreateSchema = z.object({
  request: z.string().trim().min(1, "La demande est requise.").max(4000, "Demande trop longue."),
  idempotencyKey: z.string().trim().min(1).max(200).optional(),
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
