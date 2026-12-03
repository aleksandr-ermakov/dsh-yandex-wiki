/**
 * Skill loading and registration.
 *
 * Skills ship as Markdown files under `skills/<name>/SKILL.md` with a small
 * frontmatter block. The plugin registers them into the running skill catalog,
 * so a fresh session can use them without copying files by hand.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Package root, resolved from this module's location. */
export const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Directory holding the skill sources. */
export const SKILLS_DIR = join(PACKAGE_ROOT, 'skills');

/**
 * Parse one `SKILL.md` document with a `---` frontmatter block.
 * @param {string} text file contents
 * @returns {{meta: Record<string, string>, body: string}} frontmatter and body
 */
export function parseSkillDocument(text) {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) return { meta: {}, body: normalized.trim() };
  const end = normalized.indexOf('\n---', 4);
  if (end < 0) return { meta: {}, body: normalized.trim() };
  const head = normalized.slice(4, end);
  const body = normalized.slice(normalized.indexOf('\n', end + 1) + 1);
  const meta = {};
  for (const line of head.split('\n')) {
    const match = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/.exec(line.trim());
    if (match === null) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    meta[match[1]] = value;
  }
  return { meta, body: body.trim() };
}

/**
 * Read every skill directory.
 * @param {string} [directory] skills root
 * @returns {{name: string, description: string, whenToUse?: string, content: string, resourceBase: {kind: 'directory', path: string}}[]} skills
 */
export function loadSkills(directory = SKILLS_DIR) {
  const skills = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = join(directory, entry.name, 'SKILL.md');
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const { meta, body } = parseSkillDocument(text);
    const name = meta.name ?? entry.name;
    const description = meta.description ?? '';
    if (description.length === 0) continue;
    skills.push({
      name,
      description,
      ...(meta.whenToUse === undefined || meta.whenToUse.length === 0 ? {} : { whenToUse: meta.whenToUse }),
      content: body,
      resourceBase: { kind: 'directory', path: join(directory, entry.name) },
    });
  }
  return skills;
}

/**
 * Register the shipped skills into the running catalog.
 * @param {{skills?: {register: (skill: Record<string, unknown>) => () => void}}} ctx plugin context
 * @returns {number} number of registered skills
 */
export function registerSkills(ctx) {
  const registry = ctx.skills;
  if (registry === undefined) return 0;
  let registered = 0;
  for (const skill of loadSkills()) {
    registry.register({ ...skill, source: 'custom' });
    registered += 1;
  }
  return registered;
}
