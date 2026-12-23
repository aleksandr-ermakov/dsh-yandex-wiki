import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { registerTools } from '../lib/tools.js';

const ORIGINAL_FETCH = globalThis.fetch;

/**
 * Build a tool harness with a fake fetch and a fake plugin context.
 * @param {{
 *   token?: string | undefined,
 *   responses?: Record<string, unknown | ((request: {url: string, body: any}) => unknown)>,
 *   orgId?: string,
 *   clientId?: string,
 * }} [options] harness options
 * @returns {{tools: Map<string, any>, calls: any[], deps: any, restore: () => void}} harness
 */
function harness(options = {}) {
  const token = 'token' in options ? options.token : 'y0_test_token';
  const responses = options.responses ?? {};
  const calls = [];
  const tools = new Map();

  globalThis.fetch = async (url, init) => {
    const parsed = new URL(String(url));
    const isJson = typeof init.body === 'string';
    const body = isJson ? JSON.parse(init.body) : undefined;
    calls.push({
      url: String(url),
      path: parsed.pathname,
      method: init.method,
      headers: init.headers,
      body,
      rawBody: isJson ? undefined : init.body,
      contentType: init.headers['content-type'],
    });
    const key = `${init.method} ${parsed.pathname}`;
    let answer = responses[key];
    if (typeof answer === 'function') answer = answer({ url: String(url), body });
    const status = answer === undefined ? 200 : (answer.__status ?? 200);
    const payload = answer === undefined ? {} : (answer.__status || answer.__raw !== undefined ? answer.body : answer);
    const raw = answer !== undefined && typeof answer.__raw === 'string' ? answer.__raw : JSON.stringify(payload ?? {});
    return {
      ok: status < 400,
      status,
      statusText: 'test',
      headers: new Headers(),
      text: async () => raw,
      arrayBuffer: async () => new TextEncoder().encode(raw).buffer,
    };
  };

  const deps = {
    settings: {
      tokenEnv: 'YANDEX_WIKI_TOKEN',
      baseUrl: 'https://api.wiki.yandex.net/v1',
      timeoutMs: 30_000,
      pageSize: 20,
      maxContentChars: 10_000,
      maxUploadBytes: 1_048_576,
      maxDownloadBytes: 1_048_576,
    },
    live: {
      orgId: () => options.orgId ?? '1234567890',
      clientId: () => options.clientId ?? 'abcdef0123456789',
      articlePrompt: () => options.articlePrompt ?? '',
      webUrl: () => 'https://wiki.yandex.ru',
      authorizeUrl: () => 'https://oauth.yandex.ru/authorize?response_type=token&client_id=abcdef0123456789',
    },
    resolveToken: async () => token,
    describeToken: async () => ({
      reference: 'YANDEX_WIKI_TOKEN',
      configured: token !== undefined,
      ...(token === undefined ? {} : { source: 'profile' }),
    }),
    schemaState: { present: true },
  };

  registerTools({ tools: { register: (definition) => { tools.set(definition.name, definition); return () => {}; } } }, deps);

  return { tools, calls, deps, restore: () => { globalThis.fetch = ORIGINAL_FETCH; } };
}

/**
 * Execute one tool with a fresh abort signal.
 * @param {Map<string, any>} tools tool registry
 * @param {string} name tool name
 * @param {Record<string, unknown>} [args] arguments
 * @returns {Promise<any>} tool value
 */
function run(tools, name, args = {}) {
  const tool = tools.get(name);
  assert.ok(tool, `tool ${name} is registered`);
  return tool.execute(args, { signal: new AbortController().signal });
}

test('every documented tool is registered', () => {
  const { tools, restore } = harness();
  try {
    assert.deepEqual([...tools.keys()].sort(), [
      'wiki_add_comment',
      'wiki_append_content',
      'wiki_article_guidelines',
      'wiki_create_page',
      'wiki_delete_attachment',
      'wiki_delete_page',
      'wiki_download_attachment',
      'wiki_get_page',
      'wiki_list_attachments',
      'wiki_list_comments',
      'wiki_list_descendants',
      'wiki_move_page',
      'wiki_recover_page',
      'wiki_search',
      'wiki_status',
      'wiki_update_page',
      'wiki_upload_attachment',
    ]);
    for (const tool of tools.values()) {
      assert.equal(tool.parameters.type, 'object');
      assert.equal(typeof tool.execute, 'function');
      assert.equal(typeof tool.output.render, 'function');
    }
  } finally {
    restore();
  }
});

test('wiki_article_guidelines returns the configured prompt verbatim', async () => {
  const { tools, calls, restore } = harness({ articlePrompt: '  Пиши коротко.\nБез воды.  ' });
  try {
    const value = await run(tools, 'wiki_article_guidelines');
    assert.equal(value.configured, true);
    assert.match(value.text, /Follow these user instructions when writing or substantially editing Yandex Wiki articles:\n\nПиши коротко\.\nБез воды\.$/);
    assert.equal(calls.length, 0);
  } finally {
    restore();
  }
});

test('wiki_article_guidelines says when no prompt is configured', async () => {
  const { tools, restore } = harness();
  try {
    const value = await run(tools, 'wiki_article_guidelines');
    assert.equal(value.configured, false);
    assert.match(value.text, /No custom article prompt is configured/);
    assert.match(value.text, /Промпт для статей/);
  } finally {
    restore();
  }
});

test('wiki_status explains the setup when no token is configured', async () => {
  const { tools, calls, restore } = harness({ token: undefined });
  try {
    const value = await run(tools, 'wiki_status');
    assert.equal(value.ok, false);
    assert.match(value.text, /not connected/);
    assert.match(value.text, /oauth\.yandex\.ru\/authorize\?response_type=token/);
    assert.equal(calls.length, 0);
  } finally {
    restore();
  }
});

test('wiki_status verifies the token against /users/me', async () => {
  const { tools, calls, restore } = harness({
    responses: {
      'GET /v1/users/me': {
        username: 'ivanov',
        home_cluster: 'users/ivanov',
        identity: { uid: '12345' },
        org: { dir_id: '1234567890', collab_id: 'c-1' },
      },
    },
  });
  try {
    const value = await run(tools, 'wiki_status');
    assert.equal(value.ok, true);
    assert.match(value.text, /Signed in as: ivanov/);
    assert.match(value.text, /Organization dir_id: 1234567890/);
    assert.match(value.text, /The token works/);
    assert.equal(calls[0].headers.authorization, 'OAuth y0_test_token');
    assert.equal(calls[0].headers['x-org-id'], '1234567890');
  } finally {
    restore();
  }
});

test('wiki_status reports a rejected token without throwing', async () => {
  const { tools, restore } = harness({
    responses: { 'GET /v1/users/me': { __status: 401, body: { error_code: 'UNAUTHORIZED', debug_message: 'Invalid token' } } },
  });
  try {
    const value = await run(tools, 'wiki_status');
    assert.equal(value.ok, false);
    assert.match(value.text, /Verification failed: Invalid token/);
    assert.match(value.text, /WIKI_UNAUTHORIZED/);
  } finally {
    restore();
  }
});

test('wiki_search posts the query and renders hits', async () => {
  const { tools, calls, restore } = harness({
    responses: {
      'POST /v1/search': {
        results: [{ title: 'Регламент', slug: 'team/reg', type: 'page', modified_at: '2026-01-02T10:00:00Z', content: 'Текст' }],
        next_cursor: 'page-2',
      },
    },
  });
  try {
    const value = await run(tools, 'wiki_search', { query: 'регламент' });
    assert.equal(value.count, 1);
    assert.equal(value.nextCursor, 'page-2');
    assert.match(value.text, /\[Регламент\]\(https:\/\/wiki\.yandex\.ru\/team\/reg\)/);
    assert.match(value.text, /Next page cursor: page-2/);
    assert.deepEqual(calls[0].body, { query: 'регламент', limit: 20, cursor: 1 });
  } finally {
    restore();
  }
});

test('wiki_get_page reads a page and reports the next content offset', async () => {
  const content = 'a'.repeat(50);
  const { tools, calls, restore } = harness({
    responses: {
      'GET /v1/pages': { id: 42, slug: 'team/plan', title: 'План', page_type: 'wysiwyg', content, last_revision_id: 17 },
    },
  });
  try {
    const value = await run(tools, 'wiki_get_page', { slug: 'team/plan', maxContentChars: 1000 });
    assert.equal(value.id, 42);
    assert.match(value.text, /Page: План/);
    assert.match(value.text, /Content:/);
    assert.match(calls[0].url, /fields=content%2Cattributes%2Cbreadcrumbs%2Clast_revision_id/);
    assert.equal(value.nextOffset, undefined);
  } finally {
    restore();
  }
});

test('wiki_get_page truncates long content and names the next offset', async () => {
  const content = 'x'.repeat(5000);
  const { tools, restore } = harness({
    responses: { 'GET /v1/pages/42': { id: 42, slug: 'team/plan', title: 'План', content } },
  });
  try {
    const value = await run(tools, 'wiki_get_page', { pageId: 42, maxContentChars: 1000 });
    assert.equal(value.nextOffset, 1000);
    assert.match(value.text, /content truncated at character 1000 of 5000/);
    assert.match(value.text, /contentOffset=1000/);
  } finally {
    restore();
  }
});

test('wiki_get_page can skip the body', async () => {
  const { tools, calls, restore } = harness({
    responses: { 'GET /v1/pages/42': { id: 42, slug: 'team/plan', title: 'План' } },
  });
  try {
    const value = await run(tools, 'wiki_get_page', { pageId: 42, includeContent: false });
    assert.doesNotMatch(value.text, /Content:/);
    assert.doesNotMatch(calls[0].url, /content/);
  } finally {
    restore();
  }
});

test('wiki_get_page reports a missing page as not found', async () => {
  const { tools, restore } = harness({ responses: { 'GET /v1/pages': {} } });
  try {
    await assert.rejects(run(tools, 'wiki_get_page', { slug: 'team/none' }), /No page at team\/none/);
  } finally {
    restore();
  }
});

test('wiki_get_page accepts a negative service page id', async () => {
  const { tools, calls, restore } = harness({
    responses: { 'GET /v1/pages/-102': { id: -102, slug: 'users/ai', title: 'Личный раздел', content: 'x' } },
  });
  try {
    const value = await run(tools, 'wiki_get_page', { pageId: -102 });
    assert.equal(value.id, -102);
    assert.match(calls[0].path, /-102$/);
  } finally {
    restore();
  }
});

test('wiki_list_descendants lists subpages', async () => {
  const { tools, calls, restore } = harness({
    responses: {
      'GET /v1/pages': { id: 42, slug: 'team', title: 'Team' },
      'GET /v1/pages/42/descendants': { results: [{ id: 1, slug: 'team/a', title: 'A', page_type: 'page' }] },
    },
  });
  try {
    const value = await run(tools, 'wiki_list_descendants', { slug: 'team' });
    assert.equal(value.count, 1);
    assert.match(value.text, /1 subpage\(s\) under team/);
    assert.match(calls[0].url, /slug=team/);
    assert.match(calls[1].path, /\/pages\/42\/descendants$/);
  } finally {
    restore();
  }
});

test('wiki_list_descendants requires a target', async () => {
  const { tools, calls, restore } = harness();
  try {
    await assert.rejects(run(tools, 'wiki_list_descendants', {}), /pass slug or pageId/);
    assert.equal(calls.length, 0);
  } finally {
    restore();
  }
});

test('wiki_list_descendants reads a personal section root by id', async () => {
  const { tools, calls, restore } = harness({
    responses: {
      'GET /v1/pages': { id: -102, slug: 'users/ai', title: 'Личный раздел' },
      'GET /v1/pages/-102/descendants': { results: [] },
    },
  });
  try {
    const value = await run(tools, 'wiki_list_descendants', { slug: 'users/ai' });
    assert.equal(value.count, 0);
    assert.match(value.text, /No subpages under users\/ai/);
    assert.match(calls[1].path, /\/pages\/-102\/descendants$/);
  } finally {
    restore();
  }
});

test('wiki_create_page sends the documented body', async () => {
  const { tools, calls, restore } = harness({
    responses: { 'POST /v1/pages': { id: 7, slug: 'team/new', title: 'Новая', last_revision_id: 1 } },
  });
  try {
    const value = await run(tools, 'wiki_create_page', { slug: 'team/new', title: 'Новая', content: '# Текст' });
    assert.equal(value.id, 7);
    assert.match(value.text, /Created page/);
    assert.deepEqual(calls[0].body, { slug: 'team/new', title: 'Новая', content: '# Текст' });
    assert.match(calls[0].url, /fields=last_revision_id/);
  } finally {
    restore();
  }
});

test('wiki_update_page resolves a slug before writing', async () => {
  const { tools, calls, restore } = harness({
    responses: {
      'GET /v1/pages': { id: 42, slug: 'team/plan', title: 'План' },
      'POST /v1/pages/42': { id: 42, slug: 'team/plan', title: 'План 2', last_revision_id: 18 },
    },
  });
  try {
    const value = await run(tools, 'wiki_update_page', { slug: 'team/plan', title: 'План 2' });
    assert.equal(value.id, 42);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].body, { title: 'План 2' });
  } finally {
    restore();
  }
});

test('wiki_update_page refuses an empty update', async () => {
  const { tools, restore } = harness();
  try {
    await assert.rejects(run(tools, 'wiki_update_page', { pageId: 1 }), /nothing to update/);
  } finally {
    restore();
  }
});

test('wiki_append_content defaults to the bottom of the page', async () => {
  const { tools, calls, restore } = harness({
    responses: { 'POST /v1/pages/42/append-content': { id: 42, slug: 'team/plan', title: 'План' } },
  });
  try {
    const value = await run(tools, 'wiki_append_content', { pageId: 42, content: '{% note %}Текст{% endnote %}' });
    assert.equal(value.id, 42);
    assert.deepEqual(calls[0].body, { content: '{% note %}Текст{% endnote %}', body: { location: 'bottom' } });
  } finally {
    restore();
  }
});

test('wiki_delete_page reports the recovery token', async () => {
  const { tools, calls, restore } = harness({
    responses: {
      'GET /v1/pages/42': { id: 42, slug: 'team/old', title: 'Старая страница' },
      'DELETE /v1/pages/42': { recovery_token: '11111111-2222-3333-4444-555555555555' },
    },
  });
  try {
    const value = await run(tools, 'wiki_delete_page', { pageId: 42 });
    assert.equal(value.id, 42);
    assert.equal(value.title, 'Старая страница');
    assert.equal(value.recoveryToken, '11111111-2222-3333-4444-555555555555');
    assert.match(value.text, /Deleted page «Старая страница» \(id 42\)/);
    assert.match(value.text, /Subpages were kept/);
    assert.match(value.text, /Recovery token: 11111111-2222-3333-4444-555555555555 — restore it with wiki_recover_page/);
    assert.equal(calls[1].method, 'DELETE');
    assert.doesNotMatch(calls[1].url, /recursive/);
  } finally {
    restore();
  }
});

test('wiki_delete_page can delete subpages and resolves a slug', async () => {
  const { tools, calls, restore } = harness({
    responses: {
      'GET /v1/pages': { id: -102, slug: 'users/ai', title: 'Личный раздел' },
      'GET /v1/pages/-102': { id: -102, slug: 'users/ai', title: 'Личный раздел' },
      'DELETE /v1/pages/-102': { recovery_token: 'r-2' },
    },
  });
  try {
    const value = await run(tools, 'wiki_delete_page', { slug: 'users/ai', recursive: true });
    assert.equal(value.recoveryToken, 'r-2');
    assert.match(value.text, /Subpages were deleted too/);
    assert.equal(calls[2].method, 'DELETE');
    assert.match(calls[2].url, /recursive=true/);
  } finally {
    restore();
  }
});

test('wiki_recover_page restores a page by token and reports it', async () => {
  const token = '11111111-2222-3333-4444-555555555555';
  const { tools, calls, restore } = harness({
    responses: {
      [`POST /v1/recovery_tokens/${token}/recover`]: { id: 42, slug: 'team/old', pages_count: 1 },
      'GET /v1/pages/42': { id: 42, slug: 'team/old', title: 'Старая страница' },
    },
  });
  try {
    const value = await run(tools, 'wiki_recover_page', { recoveryToken: token });
    assert.equal(value.id, 42);
    assert.equal(value.title, 'Старая страница');
    assert.equal(value.slug, 'team/old');
    assert.equal(value.pagesCount, 1);
    assert.match(value.text, /Restored page «Старая страница» \(id 42\)/);
    assert.match(value.text, /Only this page was restored/);
    assert.equal(calls[0].method, 'POST');
    assert.match(calls[0].path, /\/recovery_tokens\/11111111-2222-3333-4444-555555555555\/recover$/);
  } finally {
    restore();
  }
});

test('wiki_recover_page mentions the subpages a token brought back', async () => {
  const token = '22222222-3333-4444-5555-666666666666';
  const { tools, restore } = harness({
    responses: {
      [`POST /v1/recovery_tokens/${token}/recover`]: { id: 43, slug: 'team/root', pages_count: 4 },
      'GET /v1/pages/43': { id: 43, slug: 'team/root', title: 'Раздел' },
    },
  });
  try {
    const value = await run(tools, 'wiki_recover_page', { recoveryToken: token });
    assert.equal(value.pagesCount, 4);
    assert.match(value.text, /restored 4 pages \(the page and its subpages\)/);
  } finally {
    restore();
  }
});

test('wiki_recover_page still reports a restored page when the title read fails', async () => {
  const token = '33333333-4444-5555-6666-777777777777';
  const { tools, restore } = harness({
    responses: {
      [`POST /v1/recovery_tokens/${token}/recover`]: { id: 44, slug: 'team/old', pages_count: null },
      'GET /v1/pages/44': { __status: 500, body: { error_code: 'INTERNAL', debug_message: 'boom' } },
    },
  });
  try {
    const value = await run(tools, 'wiki_recover_page', { recoveryToken: token });
    assert.equal(value.id, 44);
    assert.equal(value.title, undefined);
    assert.match(value.text, /Restored page \(id 44\)/);
  } finally {
    restore();
  }
});

test('wiki_recover_page requires a recovery token', async () => {
  const { tools, restore } = harness();
  try {
    await assert.rejects(run(tools, 'wiki_recover_page', {}), /recoveryToken is required/);
    await assert.rejects(run(tools, 'wiki_recover_page', { recoveryToken: 'not-a-token' }), /recoveryToken must be the UUID/);
  } finally {
    restore();
  }
});

test('wiki_move_page starts a move and waits for success', async () => {
  const { tools, calls, restore } = harness({
    responses: {
      'POST /v1/pages/move': { operation: { type: 'move', id: 'move-1' }, dry_run: false },
      'GET /v1/operations/move/move-1': { status: 'success', result: { page_count: 2 } },
    },
  });
  try {
    const value = await run(tools, 'wiki_move_page', { source: 'team/draft-new', target: 'team/original' });
    assert.equal(value.status, 'success');
    assert.equal(value.operationId, 'move-1');
    assert.equal(value.pageCount, 2);
    assert.equal(value.url, 'https://wiki.yandex.ru/team/original');
    assert.match(value.text, /Moved page team\/draft-new → team\/original/);
    assert.match(value.text, /Pages moved \(including subpages\): 2/);
    assert.deepEqual(calls[0].body, { operations: [{ source: 'team/draft-new', target: 'team/original' }] });
    assert.equal(calls[1].method, 'GET');
    assert.equal(calls[1].path, '/v1/operations/move/move-1');
  } finally {
    restore();
  }
});

test('wiki_move_page dry run reports feasibility without waiting', async () => {
  const { tools, calls, restore } = harness({
    responses: { 'POST /v1/pages/move': { operation: { type: 'move', id: 'move-2' }, dry_run: true } },
  });
  try {
    const value = await run(tools, 'wiki_move_page', {
      source: 'team/draft-new',
      target: 'team/original',
      dryRun: true,
      copyInheritedAccess: true,
    });
    assert.equal(value.status, 'dry_run_ok');
    assert.equal(value.dryRun, true);
    assert.match(value.text, /Dry run passed: move team\/draft-new → team\/original is possible; nothing was moved/);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\/v1\/pages\/move\?dry_run=true$/);
    assert.equal(calls[0].body.copy_inherited_access, true);
  } finally {
    restore();
  }
});

test('wiki_move_page reports a failed operation clearly', async () => {
  const { tools, restore } = harness({
    responses: {
      'POST /v1/pages/move': { operation: { type: 'move', id: 'move-3' }, dry_run: false },
      'GET /v1/operations/move/move-3': { status: 'failed', result: { page_count: 0 } },
    },
  });
  try {
    await assert.rejects(
      run(tools, 'wiki_move_page', { source: 'team/draft-new', target: 'team/original' }),
      /Move operation move-3 failed[\s\S]*Code: WIKI_MOVE_FAILED[\s\S]*"page_count":0/,
    );
  } finally {
    restore();
  }
});

test('wiki_move_page can resume waiting by operation id and validates arguments', async () => {
  const { tools, calls, restore } = harness({
    responses: { 'GET /v1/operations/move/move-4': { status: 'success', result: { page_count: 1 } } },
  });
  try {
    const value = await run(tools, 'wiki_move_page', { operationId: 'move-4' });
    assert.equal(value.status, 'success');
    assert.equal(value.pageCount, 1);
    assert.equal(value.text, 'Move operation move-4 completed: status success.\nPages moved (including subpages): 1.');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'GET');
    await assert.rejects(run(tools, 'wiki_move_page', {}), /pass source and target, or an operationId/);
    await assert.rejects(run(tools, 'wiki_move_page', { source: 'team/only-source' }), /pass source and target, or an operationId/);
  } finally {
    restore();
  }
});

test('wiki_add_comment replies in a thread', async () => {
  const { tools, calls, restore } = harness({
    responses: { 'POST /v1/pages/42/comments': { id: 99 } },
  });
  try {
    const value = await run(tools, 'wiki_add_comment', { pageId: 42, body: 'Ответ', parentId: 5, threadId: 5 });
    assert.equal(value.id, 99);
    assert.deepEqual(calls[0].body, { body: 'Ответ', parent_id: 5, thread_id: 5 });
  } finally {
    restore();
  }
});

test('wiki_list_attachments renders files with download links', async () => {
  const { tools, restore } = harness({
    responses: {
      'GET /v1/pages/42/attachments': {
        results: [{ id: 4, name: 'схема.pdf', mimetype: 'application/pdf', size: '1.2', download_url: 'https://api/x' }],
      },
    },
  });
  try {
    const value = await run(tools, 'wiki_list_attachments', { pageId: 42 });
    assert.equal(value.count, 1);
    assert.match(value.text, /схема\.pdf/);
    assert.match(value.text, /\[download\]\(https:\/\/api\/x\)/);
  } finally {
    restore();
  }
});

test('wiki_status reports a missing credential service explicitly', async () => {
  const { tools, deps, restore } = harness({ token: undefined });
  try {
    deps.describeToken = async () => ({ reference: 'YANDEX_WIKI_TOKEN', configured: false, service: false });
    registerTools(
      { tools: { register: (definition) => { tools.set(definition.name, definition); return () => {}; } } },
      deps,
    );
    const value = await run(tools, 'wiki_status');
    assert.match(value.text, /Credential service: unavailable/);
  } finally {
    restore();
  }
});

test('wiki_upload_attachment uploads a local file and attaches it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wiki-upload-'));
  const file = join(dir, 'note.txt');
  await writeFile(file, 'hello wiki', 'utf8');
  const { tools, calls, restore } = harness({
    responses: {
      'POST /v1/upload_sessions': { session_id: 's-1', status: 'not_started' },
      'PUT /v1/upload_sessions/s-1/upload_part': { session_id: 's-1', status: 'in_progress' },
      'POST /v1/upload_sessions/s-1/finish': { session_id: 's-1', status: 'finished' },
      'POST /v1/pages/7/attachments': {
        results: [{ id: 3, name: 'note.txt', size: '0.01', mimetype: 'text/plain', download_url: 'https://api/x/3' }],
      },
    },
  });
  try {
    const value = await run(tools, 'wiki_upload_attachment', { path: file, pageId: 7 });
    assert.equal(value.id, 3);
    assert.equal(value.name, 'note.txt');
    assert.match(value.text, /Uploaded «note\.txt»/);
    assert.match(value.text, /Download: https:\/\/api\/x\/3/);
    assert.match(value.text, /Source: .*note\.txt$/);
    assert.deepEqual(calls[0].body, { file_name: 'note.txt', file_size: 10 });
    assert.equal(calls[1].method, 'PUT');
    assert.match(calls[1].url, /\/upload_sessions\/s-1\/upload_part\?part_number=1$/);
    assert.equal(calls[1].contentType, 'application/octet-stream');
    assert.equal(Buffer.from(calls[1].rawBody).toString('utf8'), 'hello wiki');
    assert.equal(calls[1].headers.authorization, 'OAuth y0_test_token');
    assert.equal(calls[2].method, 'POST');
    assert.match(calls[2].path, /\/finish$/);
    assert.deepEqual(calls[3].body, { upload_sessions: ['s-1'] });
  } finally {
    restore();
    await rm(dir, { recursive: true, force: true });
  }
});

test('wiki_upload_attachment takes an attachment name override', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wiki-upload-'));
  const file = join(dir, 'draft.md');
  await writeFile(file, '# draft', 'utf8');
  const { tools, calls, restore } = harness({
    responses: {
      'POST /v1/upload_sessions': { session_id: 's-2' },
      'PUT /v1/upload_sessions/s-2/upload_part': {},
      'POST /v1/upload_sessions/s-2/finish': {},
      'POST /v1/pages/7/attachments': { results: [{ id: 4, name: 'Итоговый документ.md' }] },
    },
  });
  try {
    const value = await run(tools, 'wiki_upload_attachment', { path: file, pageId: 7, name: 'Итоговый документ.md' });
    assert.equal(value.name, 'Итоговый документ.md');
    assert.deepEqual(calls[0].body, { file_name: 'Итоговый документ.md', file_size: 7 });
  } finally {
    restore();
    await rm(dir, { recursive: true, force: true });
  }
});

test('wiki_upload_attachment refuses a file above maxUploadBytes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wiki-upload-'));
  const file = join(dir, 'big.bin');
  await writeFile(file, Buffer.alloc(64));
  const { tools, deps, restore } = harness();
  deps.settings.maxUploadBytes = 32;
  try {
    await assert.rejects(run(tools, 'wiki_upload_attachment', { path: file, pageId: 7 }), /maxUploadBytes limit of 32 bytes/);
  } finally {
    restore();
    await rm(dir, { recursive: true, force: true });
  }
});

test('wiki_upload_attachment needs a path and rejects a missing file', async () => {
  const { tools, restore } = harness();
  try {
    await assert.rejects(run(tools, 'wiki_upload_attachment', { pageId: 7 }), /path is required/);
    await assert.rejects(run(tools, 'wiki_upload_attachment', { path: join(tmpdir(), 'no-such-file-42.bin'), pageId: 7 }), /ENOENT|no such file/i);
  } finally {
    restore();
  }
});

test('wiki_download_attachment writes the bytes to a local file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wiki-download-'));
  const target = join(dir, 'note.txt');
  const { tools, calls, restore } = harness({
    responses: {
      'GET /v1/pages/7/attachments': { results: [{ id: 3, name: 'note.txt', mimetype: 'text/plain' }] },
      'GET /v1/pages/7/attachments/3/download': { __raw: 'hello wiki' },
    },
  });
  try {
    const value = await run(tools, 'wiki_download_attachment', { fileId: 3, pageId: 7, path: target });
    assert.equal(value.bytes, 10);
    assert.equal(value.path, target);
    assert.equal(await readFile(target, 'utf8'), 'hello wiki');
    assert.match(value.text, /Downloaded «note\.txt» \(10 bytes\).*note\.txt/);
    assert.equal(calls[1].method, 'GET');
    assert.match(calls[1].path, /\/attachments\/3\/download$/);
    assert.equal(calls[1].headers.authorization, 'OAuth y0_test_token');
  } finally {
    restore();
    await rm(dir, { recursive: true, force: true });
  }
});

test('wiki_download_attachment writes into an existing directory', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wiki-download-'));
  const { tools, restore } = harness({
    responses: {
      'GET /v1/pages/7/attachments': { results: [{ id: 3, name: 'note.txt' }] },
      'GET /v1/pages/7/attachments/3/download': { __raw: 'body' },
    },
  });
  try {
    const value = await run(tools, 'wiki_download_attachment', { fileId: 3, pageId: 7, path: dir });
    assert.equal(value.path, join(dir, 'note.txt'));
    assert.equal(await readFile(value.path, 'utf8'), 'body');
  } finally {
    restore();
    await rm(dir, { recursive: true, force: true });
  }
});

test('wiki_download_attachment refuses to overwrite without permission', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wiki-download-'));
  const target = join(dir, 'note.txt');
  await writeFile(target, 'old', 'utf8');
  const { tools, restore } = harness({
    responses: {
      'GET /v1/pages/7/attachments': { results: [{ id: 3, name: 'note.txt' }] },
      'GET /v1/pages/7/attachments/3/download': { __raw: 'new' },
    },
  });
  try {
    await assert.rejects(run(tools, 'wiki_download_attachment', { fileId: 3, pageId: 7, path: target }), /already exists/);
    assert.equal(await readFile(target, 'utf8'), 'old');
    const value = await run(tools, 'wiki_download_attachment', { fileId: 3, pageId: 7, path: target, overwrite: true });
    assert.equal(value.bytes, 3);
    assert.equal(await readFile(target, 'utf8'), 'new');
  } finally {
    restore();
    await rm(dir, { recursive: true, force: true });
  }
});

test('wiki_download_attachment rejects an unknown attachment id', async () => {
  const { tools, restore } = harness({ responses: { 'GET /v1/pages/7/attachments': { results: [] } } });
  try {
    await assert.rejects(run(tools, 'wiki_download_attachment', { fileId: 99, pageId: 7 }), /No attachment with id 99 on page 7/);
  } finally {
    restore();
  }
});

test('wiki_delete_attachment detaches the file', async () => {
  const { tools, calls, restore } = harness({
    responses: {
      'GET /v1/pages/7/attachments': { results: [{ id: 3, name: 'note.txt' }] },
      'DELETE /v1/pages/7/attachments/3': { __status: 204, body: {} },
    },
  });
  try {
    const value = await run(tools, 'wiki_delete_attachment', { fileId: 3, pageId: 7 });
    assert.equal(value.name, 'note.txt');
    assert.match(value.text, /Removed «note\.txt» \(attachment id 3\) from page 7\./);
    assert.equal(calls[1].method, 'DELETE');
    assert.match(calls[1].path, /\/attachments\/3$/);
  } finally {
    restore();
  }
});

test('wiki_delete_attachment needs a fileId', async () => {
  const { tools, restore } = harness();
  try {
    await assert.rejects(run(tools, 'wiki_delete_attachment', { pageId: 7 }), /fileId is required/);
  } finally {
    restore();
  }
});

test('a tool without a token raises the setup instructions', async () => {
  const { tools, restore } = harness({ token: undefined });
  try {
    await assert.rejects(run(tools, 'wiki_search', { query: 'x' }), /Yandex Wiki is not connected/);
  } finally {
    restore();
  }
});

test('an API failure reaches the model with its hint', async () => {
  const { tools, restore } = harness({
    responses: { 'POST /v1/search': { __status: 403, body: { error_code: 'FORBIDDEN', debug_message: 'Access denied' } } },
  });
  try {
    await assert.rejects(run(tools, 'wiki_search', { query: 'x' }), /Access denied[\s\S]*Hint:[\s\S]*Code: WIKI_FORBIDDEN/);
  } finally {
    restore();
  }
});
