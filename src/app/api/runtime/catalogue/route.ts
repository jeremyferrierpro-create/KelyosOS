/**
 * KelyOS — API route: runtime catalogue (LOT 1).
 *
 * Serves the typed engine/skill registry to the runtime. This makes the catalogue
 * a genuine runtime-consumable source of truth (acceptance criterion §9.9).
 *
 * GET /api/runtime/catalogue         → full coverage report + validation issues
 * GET /api/runtime/catalogue/engines → engine list
 * GET /api/runtime/catalogue/crossref → engine⇄skill cross-reference
 * GET /api/runtime/catalogue/validate → catalogue validation issues
 *
 * NOTE (LOT 24) : l'App Router Next.js ne route PAS un sous-chemin via ce seul
 * `route.ts` — il ne répond que pour `/api/runtime/catalogue` exact (branch
 * `default`, rapport de couverture). L'inventaire des skills est servi par la
 * route DÉDIÉE `catalogue/skills/route.ts` (seule source de vérité, payload
 * assaini via `toSkillView`) ; la branche `skills` morte et non assainie qui
 * traînait ici a été supprimée pour lever l'ambiguïté de routage (LOT 24).
 */
import { NextRequest, NextResponse } from "next/server";
import { ENGINES } from "@/lib/catalogue/engines";
import { ENGINE_TO_SKILLS, SKILL_TO_ENGINES } from "@/lib/catalogue/crossref";
import { validateCatalogue } from "@/lib/catalogue/validate";
import { generateCoverageReport } from "@/lib/catalogue/coverage";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";

export const dynamic = "force-dynamic";

/**
 * Feature 046 (D-FK-02) : session + portée `runtime:read` (déjà déclarée, arbitrage G6).
 * Le payload de succès reste top-level (rapport de couverture, vue non impactée) ; les
 * refus passent par l'enveloppe gouvernée et la trace `[governance]` de `runGuarded`.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.runtimeRead);
    c.auth = auth;

    const segment = req.nextUrl.pathname.split("/").pop();

    switch (segment) {
      case "engines":
        return NextResponse.json({ engines: ENGINES, count: ENGINES.length });
      case "crossref":
        return NextResponse.json({ engineToSkills: ENGINE_TO_SKILLS, skillToEngines: SKILL_TO_ENGINES });
      case "validate":
        return NextResponse.json({ issues: validateCatalogue() });
      default:
        return NextResponse.json(generateCoverageReport());
    }
  });
}
