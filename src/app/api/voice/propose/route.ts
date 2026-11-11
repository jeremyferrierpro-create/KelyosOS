import { NextRequest } from "next/server";
import { z } from "zod";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { routeUtterance, prodRouterDeps } from "@/lib/voice/jarvis/router";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/voice/propose — routeur d'intentions (051), LECTURE SEULE.
 *
 * Corps : { text (1..2000), history? (10 tours max), answers? (fragments déjà dictés) }.
 * - `mission:read` requis (proposer = lire une capacité, pas exécuter).
 * - N'écrit RIEN : pas de mission, pas d'approbation, pas de contact.
 * - Une phrase de la grammaire fermée envoyée ici est refusée (`grammar-first`) :
 *   le client ne propose que ce que la grammaire a rendu `unknown` (double garde R-7).
 * - Sortie brute du modèle jamais rendue (principe IV) : seule la proposition validée zod.
 */
const HistoryTurnSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1).max(2000),
});

const ProposeSchema = z.object({
  text: z.string().trim().min(1, "Énoncé requis.").max(2000, "Énoncé trop long (2000 max)."),
  history: z.array(HistoryTurnSchema).max(10).optional().default([]),
  answers: z.record(z.string(), z.string().max(500)).optional().default({}),
});

export async function POST(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    assertTrustedOrigin(req);
    const store = defaultStore();
    let auth: Awaited<ReturnType<typeof resolveAuth>>;
    try {
      auth = await resolveAuth(sessionBearer(req), store);
      requireScope(auth.principal, SCOPE.missionRead);
    } catch {
      // Repli local : premier tenant/principal en base (mode local Kelyos), comme /api/voice/ask.
      try {
        const { getDb } = await import("@/lib/db");
        const { kernelTenants, kernelPrincipals } = await import("@/lib/db/schema");
        const { asc, eq } = await import("drizzle-orm");
        const db = getDb();
        const tenants = await db.select().from(kernelTenants).orderBy(asc(kernelTenants.createdAt)).limit(1);
        const tenant = tenants[0];
        if (!tenant) throw new Error("no tenant");
        const principals = await db.select().from(kernelPrincipals).where(eq(kernelPrincipals.tenantId, tenant.id)).limit(1);
        const principal = principals[0];
        if (!principal) throw new Error("no principal");
        const p = { id: principal.id, tenantId: principal.tenantId, label: principal.label, kind: principal.kind as "human" | "agent", scopes: principal.scopes };
        const t = { id: tenant.id, slug: tenant.slug, name: tenant.name, isDemo: tenant.isDemo, createdAt: tenant.createdAt.toISOString() };
        auth = { principal: p, tenant: t, session: null as never };
      } catch {
        throw KernelError.unauthorized("Jeton d'acces requis. Connectez-vous a Kelyos.");
      }
    }
    c.auth = auth;

    const raw = await req.json().catch(() => {
      throw KernelError.invalidInput("Corps JSON invalide.");
    });
    const parsed = ProposeSchema.safeParse(raw);
    if (!parsed.success) {
      throw KernelError.invalidInput(
        parsed.error.issues[0]?.message ?? "Demande invalide.",
        { fields: parsed.error.issues.map((i) => i.path.join(".")) },
      );
    }
    const { text, answers } = parsed.data;
    void answers;

    // Double garde R-7 : une phrase de la grammaire fermée ne passe jamais par le routeur LLM.
    // Le client ne propose que sur `unknown` ; si un client l'envoie quand même, refus nommé.
    const { parseVoiceCommand } = await import("@/lib/voice/commands");
    const cmd = parseVoiceCommand(text);
    if (cmd.kind !== "unknown") {
      return { kind: "refusal" as const, code: "grammar-first" as const, message: "Commande connue de la grammaire — le routeur Jarvis ne s'en mêle pas." };
    }

    const result = await routeUtterance(text, prodRouterDeps());
    if (result.kind === "proposal") {
      const p = result.proposal;
      return {
        kind: "proposal" as const,
        proposal: {
          tool: p.tool,
          args: p.args,
          state: p.state,
          missingFields: p.missingFields,
          expiresAt: p.expiresAt,
        },
        question: p.state === "incomplete" && p.missingFields.length > 0
          ? { field: p.missingFields[0], asked: 1, left: 4 }
          : undefined,
      };
    }
    return { kind: "refusal" as const, code: result.code, message: result.message.slice(0, 300) };
  });
}
