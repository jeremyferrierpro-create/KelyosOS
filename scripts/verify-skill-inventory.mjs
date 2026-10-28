/**
 * KELYOS — LOT 1 · Vérification que l'inventaire catalogue correspond au disque.
 *
 * Scanne récursivement .agent/skills/ et compare les IDs découverts avec le
 * registre statique src/lib/catalogue/skills.ts. Détecte les skills présents
 * sur disque mais absents du catalogue, et inversement.
 *
 * Ne JAMAIS exécuter les scripts trouvés dans les skills. Lecture seule.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SKILLS_DIR = path.join(ROOT, ".agent", "skills");

// Read the catalogue skills from the TypeScript source (extract IDs via regex)
const catalogueSource = fs.readFileSync(
  path.join(ROOT, "src", "lib", "catalogue", "skills.ts"),
  "utf-8",
);
const catalogueIds = [...catalogueSource.matchAll(/^\s+id:\s*"([^"]+)"/gm)].map((m) => m[1]);

// Scan filesystem
const diskIds = fs.readdirSync(SKILLS_DIR, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();

// LOT 21 — .qoder/skills est le miroir éditeur de .agent/skills : même contenu attendu.
const QODER_DIR = path.join(ROOT, ".qoder", "skills");
const qoderIds = fs.existsSync(QODER_DIR)
  ? fs.readdirSync(QODER_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
  : [];
const qoderDiff = [...qoderIds.filter((d) => !new Set(diskIds).has(d)),
                   ...diskIds.filter((d) => !new Set(qoderIds).has(d))];

// Verify each disk skill has a SKILL.md
const missingSkillMd = diskIds.filter(
  (id) => !fs.existsSync(path.join(SKILLS_DIR, id, "SKILL.md")),
);

// Cross-check
const inCatalogue = new Set(catalogueIds);
const onDisk = new Set(diskIds);
const notInCatalogue = diskIds.filter((d) => !inCatalogue.has(d));
const notOnDisk = catalogueIds.filter((c) => !onDisk.has(c));

// Report
const results = {
  scannedAt: new Date().toISOString(),
  skillsDir: SKILLS_DIR,
  diskCount: diskIds.length,
  catalogueCount: catalogueIds.length,
  qoderCount: qoderIds.length,
  qoderDiff,
  missingSkillMd,
  notInCatalogue,
  notOnDisk,
  match: notInCatalogue.length === 0 && notOnDisk.length === 0 && missingSkillMd.length === 0 && qoderDiff.length === 0,
};

console.log(JSON.stringify(results, null, 2));

if (!results.match) {
  console.error("❌ INCOHÉRENCE entre le disque (.agent + .qoder) et le catalogue.");
  process.exit(1);
} else {
  console.log("✅ Inventaire cohérent : catalogue = .agent/skills = .qoder/skills.");
}
