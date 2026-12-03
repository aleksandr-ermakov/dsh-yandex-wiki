/**
 * Manual live write smoke test: create a page, fill it, verify it, delete it.
 *
 * Writes only inside the personal section, under a unique slug, and deletes the
 * page at the end — including after a failure. The token is read from the
 * profile credential store and never printed.
 *
 * Run: node test/live-write-smoke.mjs
 */

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { WikiClient, WikiApiError } from '../lib/wiki-client.js';

const home = process.env.DSH_HOME ?? join(homedir(), '.dsh');
const raw = readFileSync(join(home, '.credentials.yaml'), 'utf8');
const token = (/YANDEX_WIKI_TOKEN:\s*(\S+)/.exec(raw) ?? [])[1];
if (typeof token !== 'string' || token.length < 20) {
  console.error('YANDEX_WIKI_TOKEN is not stored in the profile credential store');
  process.exit(1);
}

const api = new WikiClient({ token, orgId: process.env.WIKI_ORG_ID ?? '1114' });
const marker = `Отметка проверки ${new Date().toISOString()}`;
const slug = `users/ai/dsh-plugin-smoke-${Date.now()}`;
let created;
let pageId;

/**
 * Build the initial page body in YFM.
 * @returns {string} page content
 */
function initialContent() {
  return [
    '# Проверка плагина Яндекс Вики',
    '',
    'Страница создана автотестом плагина `dsh-plugin-yandex-wiki` и будет удалена в конце прогона.',
    '',
    '## Что проверяем',
    '',
    '- создание страницы;',
    '- добавление фрагмента в конец;',
    '- обновление заголовка;',
    '- чтение контента;',
    '- удаление с токеном восстановления.',
    '',
    '{% note info %}',
    `Метка: ${marker}`,
    '{% endnote %}',
    '',
    '```js',
    "console.log('yandex wiki plugin smoke');",
    '```',
    '',
  ].join('\n');
}

try {
  created = await api.createPage({ slug, title: 'Проверка плагина Яндекс Вики', content: initialContent() }, {});
  pageId = created.id;
  console.log('1. created  :', pageId, created.slug ?? slug);

  // A write immediately after creation can answer 403 while Wiki applies the
  // inherited access policy; one short retry makes the cycle deterministic.
  try {
    await api.appendContent(pageId, { content: `\n## Дописано\n\nФрагмент добавлен через append-content, ${marker}.\n`, location: 'bottom' });
  } catch (error) {
    if (!(error instanceof WikiApiError) || error.status !== 403) throw error;
    console.log('2. appended : 403 right after create, retrying in 500 ms');
    await new Promise((resolve) => setTimeout(resolve, 500));
    await api.appendContent(pageId, { content: `\n## Дописано\n\nФрагмент добавлен через append-content, ${marker}.\n`, location: 'bottom' });
  }
  console.log('2. appended : fragment at the bottom');

  const updated = await api.updatePage(pageId, { title: 'Проверка плагина Яндекс Вики (обновлён)' });
  console.log('3. updated  : title =', updated.title ?? '—', '| revision', updated.last_revision_id ?? '—');

  const page = await api.pageById(pageId, ['content', 'attributes', 'last_revision_id']);
  const content = typeof page.content === 'string' ? page.content : '';
  console.log('4. read     :', page.title, '| content', content.length, 'chars | revision', page.last_revision_id);
  console.log('   marker   :', content.includes(marker) ? 'present' : 'MISSING');
  console.log('   appended :', content.includes('Дописано') ? 'present' : 'MISSING');
  console.log('   head     :', content.split('\n').filter((line) => line.trim().length > 0).slice(0, 3).join(' / '));

  const deletion = await api.deletePage(pageId, {});
  console.log('5. deleted  :', pageId, '| recovery token', deletion.recoveryToken ?? '—');
  created = undefined;

  try {
    await api.pageById(pageId, []);
    console.log('6. verify   : STILL VISIBLE (unexpected)');
  } catch (error) {
    console.log('6. verify   : page is gone —', error instanceof WikiApiError ? error.code : String(error));
  }
} catch (error) {
  console.error('live write smoke failed:', error instanceof WikiApiError ? `${error.code}: ${error.message}` : error);
  process.exitCode = 1;
} finally {
  if (created !== undefined) {
    try {
      const cleanup = await api.deletePage(created.id, {});
      console.log('cleanup    : deleted', created.id, '| recovery token', cleanup.recoveryToken ?? '—');
    } catch (error) {
      console.error('cleanup failed: the page', slug, 'may still exist —', error instanceof Error ? error.message : String(error));
    }
  }
}
