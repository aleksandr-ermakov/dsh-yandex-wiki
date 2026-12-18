import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLIENT = readFileSync(join(ROOT, 'client.js'), 'utf8');
const ICON = readFileSync(join(ROOT, 'icon.svg'), 'utf8');

test('the settings page is split into connection and article-prompt tabs', () => {
  assert.match(CLIENT, /const TABS = \[/);
  assert.match(CLIENT, /id: 'connection', label: 'tabConnection'/);
  assert.match(CLIENT, /id: 'article', label: 'tabArticle'/);
  assert.match(CLIENT, /activeTab === 'connection' \? connectionPanel : articlePanel/);
  assert.match(CLIENT, /const \[activeTab, setActiveTab\] = useState\('connection'\)/);
});

test('tabs follow the dsh-ears markup: roles, aria wiring, and arrow-key navigation', () => {
  assert.match(CLIENT, /role: 'tablist'/);
  assert.match(CLIENT, /role: 'tab'/);
  assert.match(CLIENT, /'aria-selected': selected/);
  assert.match(CLIENT, /'aria-controls': `dsh-wiki-panel-\$\{tab\.id\}`/);
  assert.match(CLIENT, /role: 'tabpanel'/);
  assert.match(CLIENT, /'aria-labelledby': 'dsh-wiki-tab-connection'/);
  assert.match(CLIENT, /'aria-labelledby': 'dsh-wiki-tab-article'/);
  assert.match(CLIENT, /tabIndex: selected \? 0 : -1/);
  for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) assert.ok(CLIENT.includes(`case '${key}'`), key);
  assert.match(CLIENT, /tabRefs\.current\[nextIndex\]\?\.focus\(\)/);
});

test('the navigation icon registers under the same id as the settings section', () => {
  assert.match(CLIENT, /const PLUGIN_ID = 'dsh-plugin-yandex-wiki'/);
  assert.match(CLIENT, /slots\.inject\('settings\.section\.icon'/);
  assert.match(CLIENT, /name: 'settings\.section\.icon', id: PLUGIN_ID/);
  assert.match(CLIENT, /name: 'settings\.section',\s*\n\s*id: PLUGIN_ID/);
  assert.match(CLIENT, /const size = typeof props\?\.size === 'number'/);
  assert.match(CLIENT, /disposeIcon\(\)/);
});

test('the plugin identifier is the first line of the settings page, in the secondary style', () => {
  // The identifier paragraph sits right after the injected stylesheet, before the intro.
  assert.match(
    CLIENT,
    /h\('style', null, STYLES\),\s*\n\s*\/\/[^\n]*\n\s*h\('p', \{ className: 'dsh-wiki-muted' \}, PLUGIN_ID\),\s*\n\s*h\('p', \{ className: 'dsh-wiki-muted' \}, t\('intro'\)\),/,
  );
});

test('the icon data URL decodes to icon.svg byte for byte', () => {
  const match = /const SETTINGS_ICON = ("data:image\/svg\+xml,[^"]*");/.exec(CLIENT);
  assert.ok(match, 'SETTINGS_ICON literal is present');
  const url = JSON.parse(match[1]);
  const decoded = decodeURIComponent(url.slice('data:image/svg+xml,'.length));
  assert.equal(decoded, ICON, 'client.js icon drifted from icon.svg');
});
