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
 */
import { NextResponse } from "next/server";
import { SKILLS } from "@/lib/catalogue/skills";
import { toSkillView } from "@/lib/catalogueClient";

export const dynamic = "force-dynamic";

export async function GET() {
  const skills = SKILLS.map(toSkillView);
  return NextResponse.json({ skills, count: skills.length });
}
