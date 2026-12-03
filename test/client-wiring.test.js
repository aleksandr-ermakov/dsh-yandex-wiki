import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = readFileSync(join(ROOT, 'client.js'), 'utf8');

/**
 * The client half runs in the browser bundle, so its logic cannot be imported
 * here; these checks guard the wiring that a silent regression would break:
 * a namespace remote answers `{ok, value}` and reading past the envelope loses
 * every field, which makes saved values invisible in the settings page.
 */
test('every namespace remote call goes through the RemoteResult unwrapper', () => {
  assert.match(SOURCE, /unwrap\(await credentials\.describe\(\[REFERENCE\]\)\)/);
  assert.match(SOURCE, /unwrap\(await credentials\.set\(REFERENCE, tokenValue\)\)/);
  assert.match(SOURCE, /unwrap\(await credentials\.unset\(REFERENCE\)\)/);
  assert.match(SOURCE, /unwrap\(\s*await settings\.update\(/);
});

test('the settings form accepts every describe() payload shape', () => {
  assert.match(SOURCE, /const namespaceList = \(described\) =>/);
  assert.match(SOURCE, /const entryValue = \(entry\) =>/);
  assert.match(SOURCE, /namespaceList\(unwrap\(await settings\.describe\(\)\)\)/);
});

test('saved values are shown while the form is closed', () => {
  assert.match(SOURCE, /dsh-wiki-details/);
  assert.match(SOURCE, /storedClientId\.length > 0 \? storedClientId : '—'/);
  assert.match(SOURCE, /storedOrgId\.length > 0 \? storedOrgId : '—'/);
});

test('the page registers as a settings section', () => {
  assert.match(SOURCE, /name: 'settings\.section'/);
  assert.match(SOURCE, /id: 'dsh-plugin-yandex-wiki'/);
  assert.match(SOURCE, /ctx\.inject\(\['slots', 'locale', 'remote', 'remote\.credentials', 'remote\.settings'\]/);
});
