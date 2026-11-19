/**
 * KelyOS — index des skills AIDF (specs/064 FR-007..011).
 *
 * Sources : `.aidf/registry/skills.yaml` (registre canonique) +
 * `.qoder/skills/<nom>/SKILL.md` + `.aidf/framework/assets/skills/`.
 * L'index est RECONSTRUIT à la demande (jamais synchronisé en continu).
 * FR-010 : seuls les skills AVAILABLE sont servis — BLOCKED, OUTDATED,
 * INCOMPATIBLE restent en base pour audit mais jamais retournés.
 */
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { aidfSkillsIndex } from "@/lib/db/schema";

const ROOT = process.cwd();
const MAX_CONTENT = 12_000;

interface SkillEntry {
  id: string; name: string; description: string;
  status: string; source: string; sourcePath: string;
  content: string; phases: string[];
}

/** Parse minimaliste du registre YAML (format régulier, pas de lib yaml). */
function parseRegistry(text: string): SkillEntry[] {
  const out: SkillEntry[] = [];
  const blocks = text.split(/\n  - id: /).slice(1);
  for (const b of blocks) {
    const id = b.match(/^[a-z0-9-]+/)?.[0];
    if (!id) continue;
    const name = b.match(/\n    name: (.+)/)?.[1]?.trim() ?? id;
    const description = b.match(/\n    description: (.+)/)?.[1]?.trim() ?? "";
    const status = b.match(/\n    status: ([A-Z_]+)/)?.[1] ?? "AVAILABLE";
    const phases = [...b.matchAll(/\n\s+- ([a-z-]+)/g)].map((m) => m[1]).slice(0, 10);
    out.push({ id: "aidf-" + id, name, description, status, source: "registry", sourcePath: ".aidf/registry/skills.yaml", content: description, phases });
  }
  return out;
}

function scanSkillDir(dir: string, source: string): SkillEntry[] {
  if (!existsSync(dir)) return [];
  const out: SkillEntry[] = [];
  for (const name of readdirSync(dir)) {
    const skillMd = join(dir, name, "SKILL.md");
    if (!existsSync(skillMd)) continue;
    try {
      const raw = readFileSync(skillMd, "utf8").slice(0, MAX_CONTENT);
      const title = raw.match(/^#\s+(.+)/m)?.[1]?.trim() ?? name;
      const desc = raw.match(/description:\s*(.+)/i)?.[1]?.trim()
        ?? raw.split("\n").find((l) => l.trim() && !l.startsWith("#") && !l.startsWith("---"))?.trim()
        ?? "";
      out.push({
        id: name, name: title, description: desc.slice(0, 500), status: "AVAILABLE",
        source, sourcePath: skillMd.replace(/\\/g, "/"), content: raw, phases: [],
      });
    } catch { /* illisible → ignoré */ }
  }
  return out;
}

/** Reconstruit l'index complet — retourne le nombre de skills indexés. */
export async function reindexSkills(): Promise<{ indexed: number; bySource: Record<string, number> }> {
  const entries: SkillEntry[] = [];
  const regPath = join(ROOT, ".aidf/registry/skills.yaml");
  if (existsSync(regPath)) entries.push(...parseRegistry(readFileSync(regPath, "utf8")));
  entries.push(...scanSkillDir(join(ROOT, ".qoder/skills"), "qoder"));
  entries.push(...scanSkillDir(join(ROOT, ".aidf/framework/assets/skills"), "framework"));

  const db = getDb();
  let indexed = 0;
  const bySource: Record<string, number> = {};
  for (const e of entries) {
    await db.insert(aidfSkillsIndex).values({
      id: e.id, name: e.name, description: e.description, status: e.status,
      source: e.source, sourcePath: e.sourcePath, content: e.content, phases: e.phases,
    }).onConflictDoUpdate({
      target: aidfSkillsIndex.id,
      set: { name: e.name, description: e.description, status: e.status, source: e.source, sourcePath: e.sourcePath, content: e.content, phases: e.phases, indexedAt: new Date() },
    });
    indexed++; bySource[e.source] = (bySource[e.source] ?? 0) + 1;
  }
  return { indexed, bySource };
}

export interface SkillHit { id: string; name: string; description: string; status: string; source: string }

/** Normalisation pour le matching (accents/casse/espaces). */
const normTxt = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();

/** FR-008/010 : recherche — AVAILABLE uniquement, score par termes couverts. */
export async function searchSkills(query: string, limit = 8): Promise<SkillHit[]> {
  const terms = normTxt(query).split(" ").filter((w) => w.length > 2);
  if (!terms.length) return [];
  const rows = await getDb()
    .select({ id: aidfSkillsIndex.id, name: aidfSkillsIndex.name, description: aidfSkillsIndex.description, status: aidfSkillsIndex.status, source: aidfSkillsIndex.source, content: aidfSkillsIndex.content })
    .from(aidfSkillsIndex)
    .where(eq(aidfSkillsIndex.status, "AVAILABLE"))
    .limit(500);
  return rows
    .map((r) => {
      const hay = normTxt(r.name + " " + r.description + " " + r.content.slice(0, 3000));
      const score = terms.reduce((s, w) => s + (hay.includes(w) ? 1 : 0), 0);
      return { hit: { id: r.id, name: r.name, description: r.description, status: r.status, source: r.source }, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.min(limit, 20))
    .map((x) => x.hit);
}

/** Compte d'audit (statuts inclus — pour la route de status). */
export async function skillsIndexStats(): Promise<{ total: number; available: number; blocked: number; lastIndexed: string | null }> {
  const rows = await getDb().select({ status: aidfSkillsIndex.status, indexedAt: aidfSkillsIndex.indexedAt }).from(aidfSkillsIndex);
  const available = rows.filter((r) => r.status === "AVAILABLE").length;
  const last = rows.reduce<string | null>((m, r) => (r.indexedAt && (!m || r.indexedAt > new Date(m)) ? r.indexedAt.toISOString() : m), null);
  return { total: rows.length, available, blocked: rows.length - available, lastIndexed: last };
}
