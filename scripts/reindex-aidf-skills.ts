import { config } from "dotenv";
config({ path: ".env.local" });
import { reindexSkills, skillsIndexStats, searchSkills } from "../src/lib/aidf/skills-index";

async function main() {
  const r = await reindexSkills();
  console.log("reindex:", JSON.stringify(r));
  console.log("stats:", JSON.stringify(await skillsIndexStats()));
  for (const q of ["backend", "sécurité", "test", "git"]) {
    const hits = await searchSkills(q, 3);
    console.log(`q="${q}" →`, hits.map((h) => h.id).join(", ") || "(rien)");
  }
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
