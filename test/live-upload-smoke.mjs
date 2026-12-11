/**
 * Manual live smoke test for attachment upload: create a page, attach a local
 * file through the real tool surface, list the attachments, delete the page.
 *
 * Writes only inside the personal section, under a unique slug, and removes the
 * page (and its attachments) at the end, including after a failure. The token is
 * read from the profile credential store and never printed.
 *
 * Run: node test/live-upload-smoke.mjs
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { registerTools } from '../lib/tools.js';

const home = process.env.DSH_HOME ?? join(homedir(), '.dsh');
const token = (/YANDEX_WIKI_TOKEN:\s*(\S+)/.exec(readFileSync(join(home, '.credentials.yaml'), 'utf8')) ?? [])[1];
if (typeof token !== 'string' || token.length < 20) {
  console.error('YANDEX_WIKI_TOKEN is not stored in the profile credential store');
  process.exit(1);
}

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
  },
  live: {
    orgId: () => process.env.WIKI_ORG_ID ?? '1114',
    clientId: () => '',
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

const slug = `users/ai/dsh-upload-smoke-${Date.now()}`;
let pageId;

try {
  const created = await call('wiki_create_page', {
    slug,
    title: 'Проверка загрузки файлов',
    content: '# Проверка загрузки файлов\n\nК этой странице будет приложен файл.\n',
  });
  pageId = created.id;
  console.log('1. page     :', pageId, created.slug ?? slug);

  const dir = await mkdtemp(join(tmpdir(), 'wiki-live-upload-'));
  const localFile = join(dir, 'dsh-upload-smoke.md');
  const body = ['# Тестовый файл', '', `Загружен ${new Date().toISOString()} проверкой плагина.`, '', '- строка один', '- строка два', ''].join('\n');
  await writeFile(localFile, body, 'utf8');
  console.log('2. local    :', localFile, body.length, 'chars');

  const uploaded = await call('wiki_upload_attachment', { path: localFile, pageId, name: 'dsh-upload-smoke.md' });
  console.log('3. uploaded :', uploaded.name, '| id', uploaded.id ?? '—', '|', uploaded.size, '|', uploaded.mimetype ?? '—');
  console.log('   text     :', uploaded.text.split('\n')[0]);

  const listed = await call('wiki_list_attachments', { pageId });
  console.log('4. listed   :', listed.count, 'file(s)');
  for (const line of listed.text.split('\n').slice(1)) console.log('   ', line);

  const target = join(dir, 'downloaded.md');
  const downloaded = await call('wiki_download_attachment', { pageId, fileId: uploaded.id, path: target });
  const restored = await readFile(downloaded.path, 'utf8');
  console.log('5. download :', downloaded.bytes, 'bytes ->', downloaded.path);
  console.log('   roundtrip:', restored === body ? 'identical to the uploaded file' : 'DIFFERENT CONTENT');

  const removed = await call('wiki_delete_attachment', { pageId, fileId: uploaded.id });
  console.log('6. removed  :', removed.text);

  const after = await call('wiki_list_attachments', { pageId });
  console.log('7. after    :', after.count, 'file(s) left');

  await rm(dir, { recursive: true, force: true });
} catch (error) {
  console.error('live upload smoke failed:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  if (pageId !== undefined) {
    try {
      const removed = await call('wiki_delete_page', { pageId });
      console.log('5. cleaned  :', removed.text.split('\n')[0]);
    } catch (error) {
      console.error('cleanup failed: the page', slug, 'may still exist —', error instanceof Error ? error.message : String(error));
    }
  }
}
