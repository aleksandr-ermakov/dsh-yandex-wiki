/**
 * Manual live smoke test for page recovery: create a page, delete it, restore it
 * by its recovery token, check the content, then clean up. The second half does
 * the same for a parent page with a subpage deleted recursively.
 *
 * Writes only inside the personal section under unique slugs, and deletes every
 * test page at the end, including after a failure. The token is read from the
 * profile credential store and never printed.
 *
 * Run: node test/live-recover-smoke.mjs
 */

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { registerTools } from '../lib/tools.js';
import { WikiClient } from '../lib/wiki-client.js';

const home = process.env.DSH_HOME ?? join(homedir(), '.dsh');
const token = (/YANDEX_WIKI_TOKEN:\s*(\S+)/.exec(readFileSync(join(home, '.credentials.yaml'), 'utf8')) ?? [])[1];
if (typeof token !== 'string' || token.length < 20) {
  console.error('YANDEX_WIKI_TOKEN is not stored in the profile credential store');
  process.exit(1);
}

const orgId = process.env.WIKI_ORG_ID ?? '1114';
const api = new WikiClient({ token, orgId });
const me = await api.me();
const section = typeof me.home_cluster === 'string' && me.home_cluster.length > 0 ? me.home_cluster : `users/${me.username}`;

const tools = new Map();
const ctx = {
  tools: { register: (definition) => { tools.set(definition.name, definition); return () => {}; } },
  systemPrompt: { section: () => () => {} },
  skills: { register: () => () => {} },
  get: () => undefined,
};

registerTools(ctx, {
  settings: {
    tokenEnv: 'YANDEX_WIKI_TOKEN',
    baseUrl: 'https://api.wiki.yandex.net/v1',
    timeoutMs: 30_000,
    pageSize: 20,
    maxContentChars: 20_000,
    maxUploadBytes: 50 * 1024 * 1024,
    maxDownloadBytes: 50 * 1024 * 1024,
  },
  live: {
    orgId: () => orgId,
    clientId: () => '',
    articlePrompt: () => '',
    webUrl: () => 'https://wiki.yandex.ru',
    authorizeUrl: () => '',
  },
  resolveToken: async () => token,
  describeToken: async () => ({ reference: 'YANDEX_WIKI_TOKEN', configured: true, source: 'file' }),
  schemaState: { present: true },
});

const exec = () => ({ signal: new AbortController().signal });
const call = async (name, args) => {
  const tool = tools.get(name);
  if (tool === undefined) throw new Error(`tool ${name} is not registered`);
  return tool.execute(args, exec());
};

const stamp = Date.now();
const slug = `${section}/dsh-recover-smoke-${stamp}`;
const marker = `Метка восстановления ${stamp}`;
let pageId;
let parentId;

try {
  // --- one page: create, delete, recover, verify ---
  const created = await call('wiki_create_page', {
    slug,
    title: 'Проверка восстановления страницы',
    content: `# Проверка восстановления\n\n${marker}\n`,
  });
  pageId = created.id;
  console.log('1. created       :', pageId, created.slug ?? slug);

  const deleted = await call('wiki_delete_page', { pageId });
  console.log('2. deleted       :', deleted.text.split('\n')[0]);
  const recoveryToken = deleted.recoveryToken;
  if (typeof recoveryToken !== 'string') throw new Error('delete returned no recovery token');

  try {
    await call('wiki_get_page', { pageId });
    console.log('3. after delete  : STILL VISIBLE (unexpected)');
  } catch (error) {
    console.log('3. after delete  : page is gone —', /Code: ([A-Z_]+)/.exec(String(error))?.[1] ?? String(error).slice(0, 80));
  }

  const recovered = await call('wiki_recover_page', { recoveryToken });
  console.log('4. recovered     :', recovered.text.split('\n')[0], '| pages:', recovered.pagesCount);

  const reread = await call('wiki_get_page', { pageId });
  console.log('5. read back     :', reread.text.split('\n')[0], '| marker:', reread.text.includes(marker) ? 'present' : 'MISSING', '| content chars:', reread.text.includes('Content:') ? 'ok' : 'no content');

  const cleaned = await call('wiki_delete_page', { pageId });
  console.log('6. cleaned up    :', cleaned.text.split('\n')[0]);
  pageId = undefined;

  // --- parent with a subpage: delete recursively, recover both by one token ---
  const parentSlug = `${section}/dsh-recover-parent-${stamp}`;
  const childSlug = `${parentSlug}/child`;
  const parent = await call('wiki_create_page', { slug: parentSlug, title: 'Проверка восстановления раздела', content: '# Раздел\n' });
  parentId = parent.id;
  await call('wiki_create_page', { slug: childSlug, title: 'Подстраница', content: '# Подстраница\n' });
  console.log('7. created tree  :', parentId, parentSlug, '+ child');

  const deletedTree = await call('wiki_delete_page', { pageId: parentId, recursive: true });
  console.log('8. deleted tree  :', deletedTree.text.split('\n')[0]);
  const treeToken = deletedTree.recoveryToken;
  if (typeof treeToken !== 'string') throw new Error('recursive delete returned no recovery token');

  const recoveredTree = await call('wiki_recover_page', { recoveryToken: treeToken });
  console.log('9. restored tree :', recoveredTree.text.split('\n').slice(0, 2).join(' | '));

  const child = await call('wiki_get_page', { slug: childSlug });
  console.log('10. child back   :', child.text.split('\n')[0]);

  const cleanedTree = await call('wiki_delete_page', { pageId: parentId, recursive: true });
  console.log('11. cleaned tree :', cleanedTree.text.split('\n')[0]);
  parentId = undefined;
} catch (error) {
  console.error('live recover smoke failed:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  for (const [label, id] of [['page', pageId], ['tree', parentId]]) {
    if (id === undefined) continue;
    try {
      const removed = await call('wiki_delete_page', { pageId: id, recursive: true });
      console.log(`cleanup (${label}):`, removed.text.split('\n')[0]);
    } catch (error) {
      console.error(`cleanup failed: ${label} ${id} may still exist —`, error instanceof Error ? error.message : String(error));
    }
  }
}
