/**
 * KelyOS — API route: skill inventory for the cockpit Catalogue view.
 *
 * LOT 23 correction (E2E-found defect): the frontend Skills view calls
 * `/api/runtime/catalogue/skills`, but that sub-path was only documented in
 * `catalogue/route.ts` as a `switch` case — Next.js App Router does NOT route a
 * nested path through a single `route.ts`, so the endpoint returned 404 on the
 * real server (unit tests mocked `fetch` and never caught it). This handler makes
 * the documented contract actually live.
 *
 * SECURITY: the payload is projected through the SAME `toSkillView` sanitizer the
 * browser uses, so internal `path`, `scripts` and `provenance` never cross the
 * network boundary (defense in depth — the whitelist is enforced at the API edge,
 * not only in the DOM). Skills remain strictly informative development resources:
 * no execution, no rights, ADR-0003 D-CAT-2.
 *
 * Feature 046 (D-FK-02) : la voie exige désormais une **session** et la portée
 * `runtime:read`, **déjà déclarée** (arbitrage G6). Le payload de succès est inchangé —
 * `catalogueClient.fetchSkills` le lit en top-level et l'assainissement `toSkillView`
 * reste la seule projection autorisée ; seuls les **refus** (401/403) prennent
 * l'enveloppe gouvernée et la trace `[governance]`.
 */
import { NextRequest, NextResponse } from "next/server";
import { SKILLS } from "@/lib/catalogue/skills";
import { toSkillView } from "@/lib/catalogueClient";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.runtimeRead);
    c.auth = auth;

    const skills = SKILLS.map(toSkillView);
    return NextResponse.json({ skills, count: skills.length });
  });
}
