#!/usr/bin/env node
// FOUNDATION-53 legacy-coupling guard (§15).
// Protects ONLY the skills actually activated for KelyOS vNext (this plugin's skills/).
// Fails closed (exit 1) if any bundled skill references legacy OS2 paths/registries
// or implies a deleted architecture / competing authority.
// Usage: node scripts/check-legacy-coupling.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const skillsDir = join(here, '..', 'skills');

// Tokens that mean a skill has leaked back into the legacy OS2 cockpit.
const LEGACY_PATTERNS = [
  /js\/30-engine/i,
  /TOOL_EXECUTORS/,
  /\bMODULES\b/,
  /SPEC_AUTOCODE/,
  /schema_v16/,
  /OS2\/OS2/,
  /server\.js/,
  /index\.html/,
];

let failures = 0;
let checked = 0;
for (const name of readdirSync(skillsDir)) {
  const dir = join(skillsDir, name);
  if (!statSync(dir).isDirectory()) continue;
  const file = join(dir, 'SKILL.md');
  try {
    const text = readFileSync(file, 'utf8');
    checked += 1;
    const hit = LEGACY_PATTERNS.find((re) => re.test(text));
    if (hit) {
      console.log(`LEGACY-COUPLED  ${name}  ~ ${hit}`);
      failures += 1;
    }
  } catch {
    console.log(`MISSING SKILL.md  ${name}`);
    failures += 1;
  }
}
console.log(`\nlegacy-guard: checked=${checked} failures=${failures}`);
if (failures > 0) {
  console.log('RESULT=BLOCKED (a candidate vNext skill references legacy OS2; isolate or adapt it)');
  process.exit(1);
}
console.log('RESULT=PASS (no legacy coupling in the vNext candidate skills bundled here)');
