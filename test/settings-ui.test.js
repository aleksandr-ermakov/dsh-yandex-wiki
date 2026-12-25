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
  assert.match(CLIENT, /const PLUGIN_ID = 'dsh-yandex-wiki'/);
  assert.match(CLIENT, /slots\.inject\('settings\.section\.icon'/);
  assert.match(CLIENT, /name: 'settings\.section\.icon', id: PLUGIN_ID/);
  assert.match(CLIENT, /name: 'settings\.section',\s*\n\s*id: PLUGIN_ID/);
  assert.match(CLIENT, /const size = typeof props\?\.size === 'number'/);
  assert.match(CLIENT, /disposeIcon\(\)/);
});

test('the plugin identifier is the first line of a bounded page, in the secondary caption style', () => {
  // The identifier paragraph sits right after the injected stylesheet, before the intro.
  assert.match(
    CLIENT,
    /h\('style', null, STYLES\),\s*\n\s*(?:\/\/[^\n]*\n\s*)*h\('p', \{ className: 'dsh-wiki-plugin-id' \}, PLUGIN_ID\),\s*\n\s*h\('p', \{ className: 'dsh-wiki-muted' \}, t\('intro'\)\),/,
  );
  assert.match(CLIENT, /\.dsh-wiki-plugin-id \{[^}]*color: var\(--dsw-alias-label-secondary\)[^}]*font-size: 12px/);
  assert.match(CLIENT, /\.dsh-wiki-section\[data-stretched="true"\] \{ min-height: 100%; \}/);
  assert.match(
    CLIENT,
    /\.dsh-wiki-section\[data-stretched="true"\] \.dsh-wiki-plugin-id \{[^}]*order: 99;[^}]*margin-top: auto;[^}]*align-self: flex-end/,
  );
});

test('the identifier position follows the measured container: bottom right on a stretching page', () => {
  assert.match(CLIENT, /'data-stretched': stretched \? 'true' : 'false'/);
  assert.match(CLIENT, /'data-plugin-settings-root': PLUGIN_ID/);
  assert.match(CLIENT, /new ResizeObserver\(measure\)/);
  assert.match(CLIENT, /observer\.observe\(node\)/);
  assert.match(CLIENT, /window\.addEventListener\('resize', measure\)/);
  // The page area is the scrollable ancestor; a page-level area and a column that fills it mean
  // the page stretches to the window. A bounded Settings dialog column stays below both limits.
  assert.match(CLIENT, /getComputedStyle\(area\)/);
  assert.match(CLIENT, /style\.overflowY === 'auto' \|\| style\.overflowY === 'scroll'/);
  assert.match(CLIENT, /areaWidth >= viewportWidth \* 0\.7/);
  assert.match(CLIENT, /rect\.width >= areaWidth \* 0\.75/);
  assert.match(CLIENT, /observer\.disconnect\(\)/);
});

test('the icon data URL decodes to icon.svg byte for byte', () => {
  const match = /const SETTINGS_ICON = ("data:image\/svg\+xml,[^"]*");/.exec(CLIENT);
  assert.ok(match, 'SETTINGS_ICON literal is present');
  const url = JSON.parse(match[1]);
  const decoded = decodeURIComponent(url.slice('data:image/svg+xml,'.length));
  assert.equal(decoded, ICON, 'client.js icon drifted from icon.svg');
});
