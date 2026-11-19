import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { searchSkills, skillsIndexStats, reindexSkills } from "@/lib/aidf/skills-index";

export const dynamic = "force-dynamic";

/**
 * /api/skills — index AIDF (specs/064 FR-008..011).
 *   GET  ?q=…        → recherche plein-texte, AVAILABLE uniquement — `runtime:read`
 *   GET  (sans q)    → stats d'audit — `runtime:read`
 *   POST             → reindex complet depuis .aidf/ + .qoder/skills — `tool:execute`
 */
export async function GET(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.runtimeRead);
    c.auth = auth;
    const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
    if (!q) return { stats: await skillsIndexStats() };
    const skills = await searchSkills(q);
    return { skills, count: skills.length };
  });
}

export async function POST(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.toolExecute);
    c.auth = auth;
    return { reindex: await reindexSkills() };
  });
}
