import test from 'node:test';
import assert from 'node:assert/strict';

import {
  WikiApiError,
  WikiClient,
  listOf,
  normalizeSlug,
  pageUrl,
} from '../lib/wiki-client.js';

/**
 * Build a fetch replacement that answers one canned response.
 * @param {{status?: number, body?: unknown, raw?: string, capture?: (url: string, init: any) => void}} options response
 * @returns {typeof fetch} fetch replacement
 */
function fakeFetch(options) {
  return async (url, init) => {
    options.capture?.(String(url), init);
    const raw = options.raw ?? JSON.stringify(options.body ?? {});
    return {
      ok: (options.status ?? 200) < 400,
      status: options.status ?? 200,
      statusText: 'test',
      headers: new Headers(),
      text: async () => raw,
      arrayBuffer: async () => new TextEncoder().encode(raw).buffer,
    };
  };
}

/**
 * Build a client over a fake fetch.
 * @param {typeof fetch} fetchImpl fetch replacement
 * @param {Record<string, unknown>} [overrides] client options
 * @returns {WikiClient} client
 */
function client(fetchImpl, overrides = {}) {
  return new WikiClient({
    token: 'y0_test_token',
    orgId: '1234567890',
    fetchImpl,
    ...overrides,
  });
}

test('requests carry the OAuth token and the organization header', async () => {
  let captured;
  const api = client(
    fakeFetch({
      body: { username: 'ivanov', org: { dir_id: '1234567890' } },
      capture: (url, init) => {
        captured = { url, headers: init.headers };
      },
    }),
  );
  const me = await api.me();
  assert.equal(me.username, 'ivanov');
  assert.equal(captured.url, 'https://api.wiki.yandex.net/v1/users/me');
  assert.equal(captured.headers.authorization, 'OAuth y0_test_token');
  assert.equal(captured.headers['x-org-id'], '1234567890');
});

test('an empty organization id sends no X-Org-Id header', async () => {
  let captured;
  const api = client(fakeFetch({ body: {}, capture: (_url, init) => (captured = init) }), { orgId: '' });
  await api.me();
  assert.equal('x-org-id' in captured.headers, false);
});

test('a 401 becomes WIKI_UNAUTHORIZED with a renewal hint', async () => {
  const api = client(fakeFetch({ status: 401, body: { error_code: 'UNAUTHORIZED', debug_message: 'Invalid token' } }));
  await assert.rejects(api.me(), (error) => {
    assert.ok(error instanceof WikiApiError);
    assert.equal(error.code, 'WIKI_UNAUTHORIZED');
    assert.equal(error.status, 401);
    assert.match(error.message, /Invalid token/);
    assert.match(error.hint, /oauth\.yandex\.ru/);
    return true;
  });
});

test('a validation failure exposes the API details', async () => {
  const details = { body: { slug: [{ error_code: 'value_error' }] } };
  const api = client(fakeFetch({ status: 400, body: { error_code: 'VALIDATION_ERROR', debug_message: 'Validation failed', details } }));
  await assert.rejects(api.createPage({ slug: 'team/page', title: 'T' }), (error) => {
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.deepEqual(error.details, details);
    assert.match(error.hint, /validation/);
    return true;
  });
});

test('a network failure becomes WIKI_NETWORK', async () => {
  const api = client(async () => {
    throw new Error('getaddrinfo ENOTFOUND');
  });
  await assert.rejects(api.me(), (error) => {
    assert.equal(error.code, 'WIKI_NETWORK');
    assert.match(error.message, /ENOTFOUND/);
    return true;
  });
});

test('a request that never answers becomes WIKI_TIMEOUT', async () => {
  const hanging = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
  const api = client(hanging, { timeoutMs: 20 });
  await assert.rejects(api.me(), (error) => {
    assert.equal(error.code, 'WIKI_TIMEOUT');
    return true;
  });
});

test('search posts the documented body', async () => {
  let body;
  const api = client(
    fakeFetch({
      body: { results: [], next_cursor: null },
      capture: (_url, init) => {
        body = JSON.parse(init.body);
      },
    }),
  );
  await api.search({ query: 'регламент', limit: 10, orderBy: 'modified_date', type: 'page', showObsolete: true });
  assert.deepEqual(body, {
    query: 'регламент',
    limit: 10,
    order_by: 'modified_date',
    filters: { type: 'page', show_obsolete: true },
  });
});

test('page reads request the extra fields', async () => {
  let url;
  const api = client(
    fakeFetch({
      body: { id: 42, slug: 'team/page', title: 'Page' },
      capture: (value) => (url = value),
    }),
  );
  const page = await api.pageBySlug('/team/page/', ['content', 'attributes']);
  assert.equal(page.id, 42);
  assert.match(url, /slug=team%2Fpage/);
  assert.match(url, /fields=content%2Cattributes/);
});

test('created pages send slug, title, content, and access policy', async () => {
  let body;
  const api = client(
    fakeFetch({
      body: { id: 7, slug: 'team/new', title: 'New' },
      capture: (_url, init) => {
        body = JSON.parse(init.body);
      },
    }),
  );
  await api.createPage({ slug: 'team/new', title: 'New', content: '# Hi', accessType: 'all_staff', allStaffRole: 'reader' });
  assert.deepEqual(body, {
    slug: 'team/new',
    title: 'New',
    content: '# Hi',
    access_policy: { access_type: 'all_staff', all_staff_role: 'reader' },
  });
});

test('append-content chooses exactly one insertion point', async () => {
  const bodies = [];
  const api = client(
    fakeFetch({
      body: { id: 7 },
      capture: (_url, init) => {
        bodies.push(JSON.parse(init.body));
      },
    }),
  );
  await api.appendContent(7, { content: 'a', location: 'top' });
  await api.appendContent(7, { content: 'b', anchor: '#section', anchorFallback: true });
  assert.deepEqual(bodies[0], { content: 'a', body: { location: 'top' } });
  assert.deepEqual(bodies[1], { content: 'b', anchor: { name: '#section', fallback: true } });
});

test('descendants resolve a slug to an id first', async () => {
  const urls = [];
  const api = client(
    fakeFetch({
      body: { id: 1, slug: 'team', title: 'Team', results: [{ id: 2, slug: 'team/a', title: 'A' }], next_cursor: 'abc' },
      capture: (url) => urls.push(url),
    }),
  );
  const listing = await api.descendants({ slug: 'team', includeSelf: true, pageSize: 100 });
  assert.equal(listing.results.length, 1);
  assert.equal(listing.nextCursor, 'abc');
  assert.equal(urls.length, 2);
  assert.match(urls[0], /\/v1\/pages\?slug=team/);
  assert.match(urls[1], /\/v1\/pages\/1\/descendants\?/);
  assert.match(urls[1], /include_self=true/);
  assert.match(urls[1], /page_size=100/);
});

test('a reserved slug is followed to the address the API names', async () => {
  const urls = [];
  let calls = 0;
  const respond = (status, payload) => {
    const raw = JSON.stringify(payload);
    return {
      ok: status < 400,
      status,
      statusText: 'test',
      headers: new Headers(),
      text: async () => raw,
      arrayBuffer: async () => new TextEncoder().encode(raw).buffer,
    };
  };
  const api = client(async (url) => {
    urls.push(String(url));
    calls += 1;
    if (calls === 1) {
      return respond(404, {
        error_code: 'RESERVED_SLUG',
        debug_message: 'Page slug is reserved; client should redirect',
        details: { redirect_to: 'users/ai' },
      });
    }
    return respond(200, { id: -102, slug: 'users/ai', title: 'Раздел' });
  });
  const page = await api.pageBySlug('users', []);
  assert.equal(page.id, -102);
  assert.equal(urls.length, 2);
  assert.match(urls[0], /slug=users$/);
  assert.match(urls[1], /slug=users%2Fai/);
});

test('deleting a page returns the recovery token and can be recursive', async () => {
  let url;
  let method;
  const api = client(
    fakeFetch({
      body: { recovery_token: 'r-1' },
      capture: (value, init) => {
        url = value;
        method = init.method;
      },
    }),
  );
  const deletion = await api.deletePage(7, { recursive: true });
  assert.deepEqual(deletion, { recoveryToken: 'r-1' });
  assert.equal(method, 'DELETE');
  assert.match(url, /\/v1\/pages\/7\?recursive=true$/);
});

test('recovering a page posts the token to the recovery endpoint', async () => {
  let url;
  let method;
  const token = '11111111-2222-3333-4444-555555555555';
  const api = client(
    fakeFetch({
      body: { id: 42, slug: 'team/restored', pages_count: 3 },
      capture: (value, init) => {
        url = value;
        method = init.method;
      },
    }),
  );
  const restored = await api.recoverPage(token);
  assert.deepEqual(restored, { id: 42, slug: 'team/restored', pagesCount: 3 });
  assert.equal(method, 'POST');
  assert.match(url, /\/v1\/recovery_tokens\/11111111-2222-3333-4444-555555555555\/recover$/);
});

test('recovering a page rejects a token that is not a UUID', async () => {
  const api = client(fakeFetch({}));
  await assert.rejects(api.recoverPage('not-a-token'), /recoveryToken must be the UUID/);
});

test('moving a page posts the documented asynchronous operation', async () => {
  let url;
  let method;
  let body;
  const api = client(
    fakeFetch({
      body: { operation: { type: 'move', id: 'op-1' }, dry_run: false, status_url: '/v1/operations/move/op-1' },
      capture: (value, init) => {
        url = value;
        method = init.method;
        body = JSON.parse(init.body);
      },
    }),
  );
  const started = await api.movePage('/team/old/', 'team/new', { copyInheritedAccess: true });
  assert.equal(started.operation.id, 'op-1');
  assert.equal(method, 'POST');
  assert.match(url, /\/v1\/pages\/move$/);
  assert.deepEqual(body, {
    operations: [{ source: 'team/old', target: 'team/new' }],
    copy_inherited_access: true,
  });
});

test('a dry-run move passes the query flag and omits the access option by default', async () => {
  let url;
  let body;
  const api = client(
    fakeFetch({
      body: { operation: { type: 'move', id: 'op-2' }, dry_run: true },
      capture: (value, init) => {
        url = value;
        body = JSON.parse(init.body);
      },
    }),
  );
  await api.movePage('team/old', 'team/new', { dryRun: true });
  assert.match(url, /\/v1\/pages\/move\?dry_run=true$/);
  assert.deepEqual(body, { operations: [{ source: 'team/old', target: 'team/new' }] });
});

test('move status reads the move operation endpoint and validates its id', async () => {
  let url;
  let method;
  const api = client(
    fakeFetch({
      body: { status: 'success', result: { page_count: 2 } },
      capture: (value, init) => {
        url = value;
        method = init.method;
      },
    }),
  );
  const status = await api.moveOperationStatus('op-1');
  assert.equal(status.result.page_count, 2);
  assert.equal(method, 'GET');
  assert.match(url, /\/v1\/operations\/move\/op-1$/);
  assert.throws(() => api.moveOperationStatus('   '), /move operation id is required/);
});

test('an upload session records the file name and size', async () => {
  let url;
  let body;
  const api = client(
    fakeFetch({
      body: { session_id: 's-1', status: 'not_started', storage_type: 'mds' },
      capture: (value, init) => {
        url = value;
        body = JSON.parse(init.body);
      },
    }),
  );
  const session = await api.createUploadSession('note.txt', 10);
  assert.equal(session.sessionId, 's-1');
  assert.equal(session.storageType, 'mds');
  assert.match(url, /\/v1\/upload_sessions$/);
  assert.deepEqual(body, { file_name: 'note.txt', file_size: 10 });
});

test('an upload session without an id is a failure', async () => {
  const api = client(fakeFetch({ body: { status: 'not_started' } }));
  await assert.rejects(api.createUploadSession('note.txt', 10), (error) => {
    assert.equal(error.code, 'WIKI_UPLOAD_FAILED');
    return true;
  });
});

test('a part travels as raw bytes with the octet-stream type', async () => {
  let init;
  const bytes = new TextEncoder().encode('hello wiki');
  const api = client(fakeFetch({ body: {}, capture: (_url, request) => (init = request) }));
  await api.uploadPart('s-1', bytes);
  assert.equal(init.method, 'PUT');
  assert.equal(init.headers['content-type'], 'application/octet-stream');
  assert.deepEqual(Buffer.from(init.body), Buffer.from(bytes));
});

test('finishing and attaching call the documented endpoints', async () => {
  const urls = [];
  const bodies = [];
  const api = client(
    fakeFetch({
      body: { results: [{ id: 3, name: 'note.txt' }] },
      capture: (url, init) => {
        urls.push(url);
        if (typeof init.body === 'string') bodies.push(JSON.parse(init.body));
      },
    }),
  );
  await api.finishUploadSession('s-1');
  const attached = await api.attachUploads(7, ['s-1']);
  assert.equal(attached.results.length, 1);
  assert.match(urls[0], /\/v1\/upload_sessions\/s-1\/finish$/);
  assert.match(urls[1], /\/v1\/pages\/7\/attachments$/);
  assert.deepEqual(bodies[0], { upload_sessions: ['s-1'] });
});

test('comments on a page are listed', async () => {
  let url;
  const api = client(
    fakeFetch({ body: { results: [{ id: 1, body: 'Привет' }] }, capture: (value) => (url = value) }),
  );
  const listing = await api.comments(-102, { pageSize: 5 });
  assert.equal(listing.results.length, 1);
  assert.match(url, /\/pages\/-102\/comments/);
});

test('page ids may be negative service pages', async () => {
  let url;
  const api = client(
    fakeFetch({ body: { id: -102, slug: 'users/ai', title: 'ai' }, capture: (value) => (url = value) }),
  );
  const page = await api.pageById(-102, []);
  assert.equal(page.id, -102);
  assert.match(url, /\/v1\/pages\/-102$/);
});

test('comment creation keeps parent and thread ids', async () => {
  let body;
  const api = client(
    fakeFetch({
      body: { id: 99 },
      capture: (_url, init) => {
        body = JSON.parse(init.body);
      },
    }),
  );
  const comment = await api.createComment(7, { body: 'Ответ', parentId: 5, threadId: 5 });
  assert.equal(comment.id, 99);
  assert.deepEqual(body, { body: 'Ответ', parent_id: 5, thread_id: 5 });
});

test('normalizeSlug accepts slugs, paths, and wiki URLs', () => {
  assert.equal(normalizeSlug('team/page'), 'team/page');
  assert.equal(normalizeSlug('/team/page/'), 'team/page');
  assert.equal(normalizeSlug('https://wiki.yandex.ru/team/page?anchor=1'), 'team/page');
  assert.equal(normalizeSlug('https://wiki.yandex.ru/team/%D0%BF%D0%BB%D0%B0%D0%BD'), 'team/план');
  assert.throws(() => normalizeSlug(''), /must not be empty/);
  assert.throws(() => normalizeSlug('https://wiki.yandex.ru/'), /not at the Wiki root/);
});

test('pageUrl builds a citation link', () => {
  assert.equal(pageUrl('team/page'), 'https://wiki.yandex.ru/team/page');
  assert.equal(pageUrl('team/page', 'https://wiki.example.test/'), 'https://wiki.example.test/team/page');
  assert.equal(pageUrl(''), 'https://wiki.yandex.ru');
});

test('listOf tolerates arrays and wrappers', () => {
  assert.deepEqual(listOf([{ id: 1 }]), { results: [{ id: 1 }] });
  assert.deepEqual(listOf({ results: [{ id: 1 }], next_cursor: 'x' }), { results: [{ id: 1 }], nextCursor: 'x' });
  assert.deepEqual(listOf(null), { results: [] });
});

test('a client without a token is refused', () => {
  assert.throws(() => new WikiClient({ token: '  ' }), /OAuth token is required/);
});
