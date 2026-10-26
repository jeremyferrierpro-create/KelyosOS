/**
 * KelyOS — API route: runtime catalogue (LOT 1).
 *
 * Serves the typed engine/skill registry to the runtime. This makes the catalogue
 * a genuine runtime-consumable source of truth (acceptance criterion §9.9).
 *
 * GET /api/runtime/catalogue         → full coverage report + validation issues
 * GET /api/runtime/catalogue/engines → engine list
 * GET /api/runtime/catalogue/skills  → skill inventory
 */
import { NextResponse } from "next/server";
import { ENGINES } from "@/lib/catalogue/engines";
import { SKILLS } from "@/lib/catalogue/skills";
import { ENGINE_TO_SKILLS, SKILL_TO_ENGINES } from "@/lib/catalogue/crossref";
import { validateCatalogue } from "@/lib/catalogue/validate";
import { generateCoverageReport } from "@/lib/catalogue/coverage";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const segment = url.pathname.split("/").pop();

  switch (segment) {
    case "engines":
      return NextResponse.json({ engines: ENGINES, count: ENGINES.length });
    case "skills":
      return NextResponse.json({ skills: SKILLS, count: SKILLS.length });
    case "crossref":
      return NextResponse.json({ engineToSkills: ENGINE_TO_SKILLS, skillToEngines: SKILL_TO_ENGINES });
    case "validate":
      return NextResponse.json({ issues: validateCatalogue() });
    default:
      return NextResponse.json(generateCoverageReport());
  }
}
