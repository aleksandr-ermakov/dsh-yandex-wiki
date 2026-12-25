import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * A tiny React stand-in: enough to call a component function directly and walk
 * the element tree it returns, without a browser or a real renderer.
 */
const React = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat() }),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
  useRef: (initial) => ({ current: initial }),
};

/**
 * Depth-first search of the element tree.
 * @param {any} node root element
 * @param {(node: any) => boolean} match predicate
 * @returns {any} first match
 */
function find(node, match) {
  if (node === null || typeof node !== 'object') return undefined;
  if (match(node)) return node;
  for (const child of node.children ?? []) {
    const hit = find(child, match);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

test('the client module registers the settings section and its icon id, then renders tabs', async () => {
  const previousWindow = globalThis.window;
  let definition;
  globalThis.window = { __ModuleLoader__: { load: (value) => { definition = value; } } };
  await import(`${pathToFileURL(join(ROOT, 'client.js')).href}?render-check=${Date.now()}`);
  const exported = definition.factory((name) => (name === 'react' ? React : undefined));

  const registered = [];
  const injected = [];
  const slots = {
    inject: (name, callback) => {
      injected.push(name);
      return callback();
    },
    register: (options, component) => {
      registered.push({ options, component });
      return () => {};
    },
  };
  const locale = { register: () => () => {}, bind: () => (key) => key, getSnapshot: () => ({ active: 'ru' }) };
  const scoped = { slots, locale, remote: { credentials: {}, settings: {} }, effect: (callback) => callback() };
  exported.apply({ inject: (_names, callback) => callback(scoped), slots, locale });

  const section = registered.find((entry) => entry.options.name === 'settings.section');
  const icon = registered.find((entry) => entry.options.name === 'settings.section.icon');
  assert.ok(section, 'settings.section is registered');
  assert.ok(icon, 'settings.section.icon is registered');
  assert.equal(section.options.id, 'dsh-yandex-wiki');
  assert.equal(icon.options.id, section.options.id, 'the icon id must match the section id');
  assert.deepEqual(injected, ['settings.section', 'settings.section.icon']);

  // Render the settings page: it starts on the Connection tab.
  const tree = section.component({ t: (key) => key, credentials: undefined, settings: undefined });

  // The identifier opens a bounded page, before the intro; it is the secondary caption.
  const visible = tree.children.filter((node) => node.type !== 'style');
  assert.equal(visible[0].children.join(''), 'dsh-yandex-wiki', 'the plugin id is the first line');
  assert.match(visible[0].props.className, /dsh-wiki-plugin-id/);
  assert.equal(visible[1].children.join(''), 'intro');
  assert.equal(tree.props['data-stretched'], 'false', 'a bounded page starts with the identifier on top');
  assert.equal(tree.props['data-plugin-settings-root'], 'dsh-yandex-wiki');
  assert.ok(tree.props.ref && typeof tree.props.ref === 'object', 'the root carries a ref for measurement');

  const tablist = find(tree, (node) => node.props?.role === 'tablist');
  assert.ok(tablist, 'tablist is rendered');
  assert.equal(tablist.props['aria-label'], 'tabsLabel');
  const tabs = tablist.children.filter((node) => node.props?.role === 'tab');
  assert.deepEqual(tabs.map((tab) => tab.children.join('')), ['tabConnection', 'tabArticle']);
  assert.equal(tabs[0].props['aria-selected'], true);
  assert.equal(tabs[1].props['aria-selected'], false);
  assert.equal(tabs[0].props['aria-controls'], 'dsh-wiki-panel-connection');
  assert.equal(tabs[1].props['aria-controls'], 'dsh-wiki-panel-article');

  const panels = [];
  const collectPanel = (node) => {
    if (node === null || typeof node !== 'object') return;
    if (node.props?.role === 'tabpanel') panels.push(node.props.id);
    for (const child of node.children ?? []) collectPanel(child);
  };
  collectPanel(tree);
  assert.deepEqual(panels, ['dsh-wiki-panel-connection'], 'only the active connection panel is rendered');

  // The icon component renders the embedded logo at the size the shell passes.
  const iconTree = icon.component({ size: 22, active: true });
  assert.equal(iconTree.type, 'img');
  assert.equal(iconTree.props.width, 22);
  assert.equal(iconTree.props.height, 22);
  assert.match(iconTree.props.src, /^data:image\/svg\+xml,/);
  assert.equal(iconTree.props.alt, '');

  globalThis.window = previousWindow;
});
