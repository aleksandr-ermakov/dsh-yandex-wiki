import test from 'node:test';
import assert from 'node:assert/strict';

import { convertLegacyWiki } from '../skills/yandex-wiki-convert/scripts/convert-legacy-wiki.mjs';

const SOURCE = [
  '#|',
  '||**Правило**|**Значение**||  ',
  '||**!!(red)Важно!!**|Текст **//курсив//**||',
  '||Почта|((user@example.test user@example.test))||',
  '|#   ',
  '{{toc}}',
  '===Первый раздел===',
  '',
  'Текст **!!(red)фрагмент!!** и **//выделение//**.',
  '',
  'file:picture1.png',
  '====Подраздел====',
  '',
  'Ещё текст.',
  'file:diagram.jpg',
].join('\r\n');

test('converts legacy markup to new-editor YFM and reports counters', () => {
  const result = convertLegacyWiki(SOURCE, 'team/project/page');
  const expected = [
    '#|',
    '||**Правило**|**Значение**||',
    '||**{red}(Важно)**|Текст **_курсив_**||',
    '||Почта|[user@example.test](mailto:user@example.test)||',
    '|#',
    '',
    '{% toc page="/team/project/page" from="h1" to="h6" %}',
    '',
    '## Первый раздел',
    '',
    'Текст **{red}(фрагмент)** и **_выделение_**.',
    '',
    '![](/team/project/page/.files/picture1.png)',
    '',
    '### Подраздел',
    '',
    'Ещё текст.',
    '',
    '![](/team/project/page/.files/diagram.jpg)',
    '',
  ].join('\n');

  assert.equal(result.content, expected);
  assert.equal(result.targetSlug, 'team/project/page');
  assert.deepEqual(result.counters, {
    headingsH1: 0,
    headingsH2: 1,
    headingsH3: 1,
    headingsH4: 0,
    headingsH5: 0,
    headingsH6: 0,
    toc: 1,
    images: 2,
    red: 2,
    boldItalic: 2,
    emailLinks: 1,
  });
});

test('maps every legacy heading level and accepts a multi-word email label', () => {
  const source = [
    '==Уровень один==',
    '=====Уровень четыре=====',
    '======Уровень пять======',
    '=======Уровень шесть=======',
    '((help@example.test Служба поддержки))',
  ].join('\n');
  const result = convertLegacyWiki(source, 'team/page');
  assert.equal(
    result.content,
    [
      '# Уровень один',
      '',
      '#### Уровень четыре',
      '',
      '##### Уровень пять',
      '',
      '###### Уровень шесть',
      '',
      '[Служба поддержки](mailto:help@example.test)',
      '',
    ].join('\n'),
  );
  assert.equal(result.counters.headingsH1, 1);
  assert.equal(result.counters.headingsH4, 1);
  assert.equal(result.counters.headingsH5, 1);
  assert.equal(result.counters.headingsH6, 1);
  assert.equal(result.counters.emailLinks, 1);
});

test('normalizes outer slashes in the target slug and rejects unsafe slugs', () => {
  const result = convertLegacyWiki('{{toc}}', '/team/project/page/');
  assert.equal(result.targetSlug, 'team/project/page');
  assert.equal(result.content, '{% toc page="/team/project/page" from="h1" to="h6" %}\n');

  assert.throws(() => convertLegacyWiki('text', '   '), /target slug must not be empty/);
  assert.throws(() => convertLegacyWiki('text', 'team/page with spaces'), /Unexpected target slug/);
  assert.throws(() => convertLegacyWiki('text', 'team/page?query'), /Unexpected target slug/);
});

test('fails loudly on legacy constructs it does not convert', () => {
  assert.throws(
    () => convertLegacyWiki('{{note}}\n', 'team/page'),
    /Legacy markup remains after conversion:[\s\S]*line 1: legacy template/,
  );
  assert.throws(() => convertLegacyWiki('!!(blue)Текст!!', 'team/page'), /legacy color markup/);
  assert.throws(() => convertLegacyWiki('((team/page label))', 'team/page'), /unconverted wiki link/);
  assert.throws(
    () => convertLegacyWiki('file:document.pdf', 'team/page'),
    /only image file: references are converted/,
  );
  assert.throws(
    () => convertLegacyWiki('========Слишком глубоко========', 'team/page'),
    /Unsupported legacy heading at line 1/,
  );
  assert.throws(() => convertLegacyWiki('====', 'team/page'), /legacy heading/);
});

test('a second pass over converted markup is a no-op', () => {
  const first = convertLegacyWiki(SOURCE, 'team/project/page');
  const second = convertLegacyWiki(first.content, 'team/project/page');
  assert.equal(second.content, first.content);
  assert.ok(Object.values(second.counters).every((count) => count === 0));
});
