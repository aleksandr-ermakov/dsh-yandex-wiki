import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOST = readFileSync(join(ROOT, 'index.js'), 'utf8');
const CLIENT = readFileSync(join(ROOT, 'client.js'), 'utf8');
const TOOLS = readFileSync(join(ROOT, 'lib', 'tools.js'), 'utf8');

test('the article prompt is a volatile config field read on demand', () => {
  assert.match(HOST, /articlePrompt: z\s*\n?\s*\.string\(\)\s*\n?\s*\.default\(''\)/);
  assert.match(HOST, /\.volatile\(\),/);
  assert.match(HOST, /articlePrompt: \(\) => liveText\('articlePrompt'\)/);
});

test('the always-present guidance points to the tool without carrying the prompt', () => {
  const guidance = /const GUIDANCE =([\s\S]*?);\n\n\/\*\*/.exec(HOST)?.[1] ?? '';
  assert.match(guidance, /wiki_article_guidelines/);
  assert.equal(guidance.includes('articlePrompt'), false, 'the prompt text itself must not sit in the system prompt');
});

test('the tool reads the prompt only when called and tolerates an empty one', () => {
  assert.match(TOOLS, /name: 'wiki_article_guidelines'/);
  assert.match(TOOLS, /const prompt = live\.articlePrompt\(\)\.trim\(\)/);
  assert.match(TOOLS, /configured: false/);
  assert.match(TOOLS, /configured: true/);
});

test('the settings page edits the prompt through settings.update', () => {
  assert.match(CLIENT, /articleHeading:/);
  assert.match(CLIENT, /const saveArticlePrompt = async \(\) =>/);
  assert.match(CLIENT, /\{ articlePrompt: value \}/);
  assert.match(CLIENT, /dsh-wiki-textarea/);
});
