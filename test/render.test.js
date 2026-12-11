import test from 'node:test';
import assert from 'node:assert/strict';

import {
  attachmentLine,
  breadcrumbText,
  commentAuthor,
  commentLines,
  contentWindow,
  descendantLine,
  formatDate,
  pageHeader,
  searchLines,
  snippet,
} from '../lib/render.js';

test('formatDate prints a local date or keeps the raw value', () => {
  assert.match(formatDate('2026-01-02T03:04:05Z'), /^2026-01-0[12] \d\d:\d\d$/);
  assert.equal(formatDate('not a date'), 'not a date');
  assert.equal(formatDate(undefined), '');
});

test('snippet collapses whitespace and clips', () => {
  assert.equal(snippet('a\n\n  b\tc'), 'a b c');
  assert.equal(snippet('abcdefghij', 5), 'abcde…');
  assert.equal(snippet(undefined), '');
});

test('contentWindow reports the next offset and the total', () => {
  const window = contentWindow('0123456789', 0, 4);
  assert.deepEqual(window, { text: '0123', total: 10, nextOffset: 4 });
  const tail = contentWindow('0123456789', 8, 4);
  assert.deepEqual(tail, { text: '89', total: 10 });
  assert.deepEqual(contentWindow(undefined, 0, 4), { text: '', total: 0 });
});

test('breadcrumbText joins titles', () => {
  assert.equal(breadcrumbText([{ title: 'A' }, { title: 'B' }, null]), 'A → B');
  assert.equal(breadcrumbText(undefined), '');
});

test('pageHeader carries the citation link, id, and flags', () => {
  const lines = pageHeader(
    {
      id: 42,
      slug: 'team/plan',
      title: 'План',
      page_type: 'wysiwyg',
      breadcrumbs: [{ title: 'Team' }, { title: 'План' }],
      attributes: { is_readonly: true, comments_count: 3, modified_at: '2026-01-02T10:00:00Z' },
      last_revision_id: 17,
    },
    { webUrl: 'https://wiki.yandex.ru' },
  );
  assert.ok(lines.includes('Page: План'));
  assert.ok(lines.includes('URL: https://wiki.yandex.ru/team/plan'));
  assert.ok(lines.includes('ID: 42'));
  assert.ok(lines.includes('Slug: team/plan'));
  assert.ok(lines.includes('Path: Team → План'));
  assert.ok(lines.includes('Read-only: yes'));
  assert.ok(lines.includes('Comments: 3'));
  assert.ok(lines.includes('Revision: 17'));
});

test('searchLines render a markdown link with metadata and an excerpt', () => {
  const lines = searchLines(
    { title: 'Регламент', slug: 'team/reg', type: 'page', modified_at: '2026-01-02T10:00:00Z', content: 'Текст регламента' },
    { webUrl: 'https://wiki.yandex.ru' },
  );
  assert.match(lines[0], /^- \[Регламент\]\(https:\/\/wiki\.yandex\.ru\/team\/reg\) — page, 2026-01-02 \d\d:\d\d, `team\/reg`$/);
  assert.equal(lines[1], '  Текст регламента');
});

test('descendantLine shows slug, type, and id', () => {
  assert.equal(
    descendantLine({ id: 3, slug: 'team/a', title: 'A', page_type: 'page' }, { webUrl: 'https://wiki.yandex.ru' }),
    '- [A](https://wiki.yandex.ru/team/a) — `team/a`, page, id 3',
  );
});

test('commentLines show the author, date, and reply relation', () => {
  const lines = commentLines({
    id: 9,
    parent_id: 5,
    created_at: '2026-01-02T10:00:00Z',
    author: { display_name: 'Иван Петров' },
    body: 'Первая строка\nвторая',
  });
  assert.match(lines[0], /^- Иван Петров, 2026-01-02 \d\d:\d\d, id 9 ↳ reply to 5$/);
  assert.deepEqual(lines.slice(1), ['  Первая строка', '  вторая']);
  assert.equal(commentAuthor({ user: { username: 'ivanov' } }), 'ivanov');
  assert.equal(commentAuthor({}), '');
});

test('attachmentLine expands a wiki-relative download path', () => {
  const line = attachmentLine(
    { id: 4, name: 'a.md', download_url: '/users/ai/page/.files/a.md' },
    { webUrl: 'https://wiki.yandex.ru' },
  );
  assert.match(line, /\[download\]\(https:\/\/wiki\.yandex\.ru\/users\/ai\/page\/\.files\/a\.md\)$/);
});

test('attachmentLine shows type, size, and a download link', () => {
  const line = attachmentLine({
    id: 4,
    name: 'схема.pdf',
    mimetype: 'application/pdf',
    size: '1.2',
    created_at: '2026-01-02T10:00:00Z',
    check_status: 'ready',
    download_url: 'https://api.wiki.yandex.net/v1/pages/7/attachments/4',
  });
  assert.match(line, /^- схема\.pdf \(application\/pdf, 1\.2 MiB, 2026-01-02 \d\d:\d\d, id 4\)/);
  assert.match(line, /\[download\]\(https:\/\/api\.wiki\.yandex\.net\/v1\/pages\/7\/attachments\/4\)$/);
});
