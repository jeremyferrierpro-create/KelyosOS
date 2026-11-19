import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { MEMORY_CATEGORIES, rememberFact, listFacts, recallFacts, forgetFact } from "@/lib/voice/memory-store";
import { getMemoryStats } from "@/lib/voice/memory-stats";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * /api/voice/memory — coffre mémoire persistant (specs/064).
 *   GET    ?q=…           → liste (?q= → rappel par sous-chaîne) — `voice:read`
 *   POST   {fact,category,sensitive?,approvalId?} → mémorise — `voice:write`
 *   DELETE {id|match}     → oubli (révocation douce) — `voice:write`
 * Tenant + principal = session authentifiée, jamais le corps.
 */
export async function GET(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceRead);
    c.auth = auth;
    const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
    const facts = q
      ? await recallFacts(auth.tenant.id, auth.principal.id, q)
      : await listFacts(auth.tenant.id, auth.principal.id);
    // FR-007/FR-008 : chaque fait porte source/trust/createdAt ; les
    // compteurs persistés rendent l'extraction/consolidation mesurables.
    const stats = await getMemoryStats(auth.tenant.id, auth.principal.id);
    return { facts, count: facts.length, stats };
  });
}

export async function POST(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceWrite);
    c.auth = auth;
    let body: unknown;
    try { body = await req.json(); } catch { throw KernelError.invalidInput("Corps JSON invalide."); }
    const b = body as { fact?: unknown; category?: unknown; sensitive?: unknown; approvalId?: unknown; source?: unknown };
    const fact = typeof b?.fact === "string" ? b.fact.trim() : "";
    if (!fact || fact.length > 500) throw KernelError.invalidInput("fact requis (1–500 car.).");
    const category = typeof b?.category === "string" ? b.category : "fait";
    if (!MEMORY_CATEGORIES.includes(category as never)) {
      throw KernelError.invalidInput(`category ∈ ${MEMORY_CATEGORIES.join("|")}`);
    }
    // FR-001/FR-014 : provenance bornée — "observation" = fait proposé via #09.
    const MEMORY_SOURCES = ["voice", "texte", "outil", "observation"] as const;
    const source = typeof b?.source === "string" && (MEMORY_SOURCES as readonly string[]).includes(b.source)
      ? b.source : "voice";
    const sensitive = b?.sensitive === true;
    const approvalId = typeof b?.approvalId === "string" ? b.approvalId : "";
    // FR-006 : un fait sensible exige une approbation #09 — jamais d'écriture sinon.
    if (sensitive && !UUID_RE.test(approvalId)) {
      throw KernelError.unprocessable("Fait sensible : approbation #09 requise (approvalId).", { refusal: "sensitive_requires_approval" });
    }
    const r = await rememberFact(auth.tenant.id, auth.principal.id, {
      fact, category: category as never, sensitive, approvalId: approvalId || undefined, source,
    });
    return { fact: r.fact, deduplicated: r.deduplicated };
  });
}

export async function DELETE(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceWrite);
    c.auth = auth;
    let body: unknown;
    try { body = await req.json(); } catch { throw KernelError.invalidInput("Corps JSON invalide."); }
    const idOrMatch = typeof (body as { id?: unknown })?.id === "string" ? (body as { id: string }).id.trim() : "";
    if (!idOrMatch || idOrMatch.length > 500) throw KernelError.invalidInput("id ou extrait du fait requis.");
    const ok = await forgetFact(auth.tenant.id, auth.principal.id, idOrMatch);
    if (!ok) throw KernelError.notFound("Aucun fait correspondant dans le coffre.");
    return { forgotten: true };
  });
}
