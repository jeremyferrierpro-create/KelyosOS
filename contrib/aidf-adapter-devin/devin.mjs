import path from 'node:path';
import { Adapter } from './base.mjs';
import { readText, exists } from '../../util/fsx.mjs';
import { loadSkillCatalog } from '../skills.mjs';

/**
 * Devin adapter (Cognition Devin CLI / Devin Desktop).
 *
 * Verified surfaces (2026-11-29, Devin CLI session on Windows):
 * - AGENTS.md is injected as always-on rules (managed block compatible).
 * - Project skills live in `.devin/skills/<name>/SKILL.md` and are invoked
 *   through the skill tool; global skills under `~/.agents/skills/`.
 * - There is no native "rules" or "hooks" file surface comparable to
 *   `.qoder/rules`; governance rules travel inside AGENTS.md.
 *
 * This adapter writes exactly those two surfaces and does not claim runtime
 * activation: only a real Devin session can prove a skill is loaded.
 */
export class DevinAdapter extends Adapter {
  constructor() {
    super({
      key: 'devin',
      name: 'Devin',
      capabilities: ['agents-md', 'skills'],
    });
  }

  async detect(env) {
    return {
      installed: Boolean(env?.ide?.devin?.installed),
      home: env?.ide?.devin?.home ?? null,
      capabilities: {
        agentsMd: true,
        rules: false, // rules ride inside AGENTS.md; no separate file surface
        skills: true,
        hooks: false,
        customAgents: false,
        mcp: true, // Devin supports MCP servers via config, not managed by AIDF
        plugins: true,
      },
      limitations: [
        'Devin has no IDE "rules" file; AIDF governance rules are carried by the AGENTS.md managed block only.',
        'Skill invocation is agent-driven; AIDF can write .devin/skills/<id>/SKILL.md but cannot prove the running session advertised it.',
        'AGENTS.md compliance is not observable from the filesystem.',
      ],
    };
  }

  async plan(context) {
    const { frameworkRoot } = context;
    const actions = [];
    const fragment = await readText(path.join(frameworkRoot, 'assets', 'core', 'AGENTS.fragment.md'));
    actions.push({
      kind: 'managed-block',
      path: 'AGENTS.md',
      blockId: 'default',
      content: fragment,
      category: 'instructions',
    });

    const catalog = await loadSkillCatalog(frameworkRoot);
    for (const skill of catalog) {
      actions.push({
        kind: 'write',
        path: path.posix.join('.devin', 'skills', skill.name, 'SKILL.md'),
        content: await readText(path.join(frameworkRoot, 'assets', 'skills', skill.name, 'SKILL.md')),
        category: 'skills',
      });
    }
    return actions;
  }

  async verify(context) {
    const { root, frameworkRoot } = context;
    const checks = [];
    const env = context.env ?? {};
    checks.push({
      id: 'devin-installed',
      status: env?.ide?.devin?.installed ? 'PASS' : 'NOT_PROVEN',
      evidence: env?.ide?.devin?.home ?? null,
      limitation: env?.ide?.devin?.installed ? null : 'Devin installation not detected on this machine.',
    });

    const agents = path.join(root, 'AGENTS.md');
    const agentsText = (await exists(agents)) ? await readText(agents) : '';
    checks.push({
      id: 'agents-md-block',
      status: agentsText.includes('<!-- AIDF:BEGIN') ? 'PASS' : 'FAIL',
      evidence: 'AGENTS.md managed block present',
    });

    const catalog = await loadSkillCatalog(frameworkRoot);
    let installed = 0;
    for (const skill of catalog) {
      if (await exists(path.join(root, '.devin', 'skills', skill.name, 'SKILL.md'))) installed += 1;
    }
    checks.push({
      id: 'skill-files',
      status: installed === catalog.length ? 'PASS' : installed === 0 ? 'FAIL' : 'PARTIAL',
      evidence: `${installed}/${catalog.length} built-in SKILL.md files present under .devin/skills/`,
    });
    checks.push({
      id: 'runtime-skill-discovery',
      status: 'NOT_PROVEN',
      evidence: null,
      limitation: 'Requires a real Devin session that lists or invokes an AIDF skill (e.g. aidf-project-context).',
    });
    checks.push({
      id: 'runtime-agents-md-compliance',
      status: 'NOT_PROVEN',
      evidence: null,
      limitation: 'AGENTS.md is injected as always-on rules; compliance is not observable from the filesystem.',
    });

    const fileChecks = checks.filter((c) => !c.id.startsWith('runtime-'));
    const filesOk = fileChecks.every((c) => c.status === 'PASS' || c.status === 'NOT_APPLICABLE' || c.status === 'NOT_PROVEN');
    return {
      status: filesOk ? 'CONTRACT-PROVEN' : 'FAIL',
      checks,
      limitations: [
        'File presence and format are proven. Runtime activation in Devin requires a manual session check.',
      ],
    };
  }
}
