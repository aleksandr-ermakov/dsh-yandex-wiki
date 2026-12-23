import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { loadSkills, parseSkillDocument } from '../lib/skills.js';

test('frontmatter is parsed into metadata', () => {
  const document = parseSkillDocument('---\nname: demo\ndescription: "A demo skill"\nwhenToUse: sometimes\n---\n\nBody text\n');
  assert.equal(document.meta.name, 'demo');
  assert.equal(document.meta.description, 'A demo skill');
  assert.equal(document.meta.whenToUse, 'sometimes');
  assert.equal(document.body, 'Body text');
});

test('a document without frontmatter keeps its body', () => {
  const document = parseSkillDocument('Just text');
  assert.deepEqual(document.meta, {});
  assert.equal(document.body, 'Just text');
});

test('the shipped skills load with descriptions', () => {
  const skills = loadSkills();
  assert.equal(skills.length, 3);
  const names = skills.map((skill) => skill.name).sort();
  assert.deepEqual(names, ['yandex-wiki-connect', 'yandex-wiki-convert', 'yandex-wiki-pages']);
  for (const skill of skills) {
    assert.ok(skill.description.length > 20, `${skill.name} needs a description`);
    assert.ok(skill.content.length > 200, `${skill.name} needs instructions`);
    assert.equal(skill.resourceBase.kind, 'directory');
  }

  const convert = skills.find((skill) => skill.name === 'yandex-wiki-convert');
  assert.ok(
    existsSync(join(convert.resourceBase.path, 'scripts', 'convert-legacy-wiki.mjs')),
    'the conversion skill ships its script',
  );
  assert.match(convert.content, /wiki_move_page/);
  assert.match(convert.content, /wiki_recover_page/);
  assert.match(convert.content, /replacement-state\.json/);
  assert.match(convert.content, /## Undo/);
  assert.match(convert.content, /When page creation is forbidden in this location/);
  assert.match(convert.content, /personal space instead/);
  assert.match(convert.content, /Do not delete the original/);

  const pages = skills.find((skill) => skill.name === 'yandex-wiki-pages');
  assert.match(pages.content, /wiki_move_page/);
});
