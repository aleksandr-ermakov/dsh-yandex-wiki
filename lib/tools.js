/**
 * Model-facing Yandex Wiki tools.
 *
 * Each tool validates its own arguments, resolves the OAuth token per call, and
 * returns text the model can quote. Reads cite the page URL so an answer can
 * link the source; writes report what changed and where.
 */

import { readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';

import { DEFAULT_MAX_CONTENT_CHARS } from './config.js';
import {
  WikiApiError,
  WikiClient,
  normalizeSlug,
  pageUrl,
} from './wiki-client.js';
import {
  attachmentLine,
  breadcrumbText,
  commentLines,
  contentWindow,
  descendantLine,
  formatDate,
  pageHeader,
  searchLines,
} from './render.js';

/** Extra page fields requested by the read tool. */
const READ_FIELDS = ['content', 'attributes', 'breadcrumbs', 'last_revision_id'];

/**
 * Bounds for a Wiki page id. Service pages are negative — a personal section
 * root such as `users/ai` is page -102 — so only zero is meaningless.
 */
const PAGE_ID_BOUNDS = { minimum: -2_147_483_648, maximum: 2_147_483_647 };

/** Links the setup instructions point at. */
export const LINKS = {
  oauth: 'https://oauth.yandex.ru',
  apiAccess: 'https://yandex.ru/support/wiki/ru/api-ref/access',
  orgs: 'https://tracker.yandex.ru/admin/orgs',
  scopes: 'https://yandex.ru/support/wiki/ru/api-ref/access#about_oauth',
};

/**
 * Build the message a tool raises when no token is configured.
 * @param {string} reference credential reference name
 * @param {string} authorizeUrl prebuilt authorize link, or an empty string
 * @returns {string} model-facing message
 */
export function setupRequiredMessage(reference, authorizeUrl) {
  return [
    `Yandex Wiki is not connected: the credential reference ${reference} holds no token.`,
    'First-run setup:',
    `1. Open ${LINKS.oauth}, create an application of the kind "For API access or debugging", and add the permissions wiki:read and wiki:write (${LINKS.scopes}).`,
    '2. Copy the application ClientID from the application page.',
    `3. Open the authorize link ${authorizeUrl.length > 0 ? authorizeUrl : `<${LINKS.oauth}/authorize?response_type=token&client_id=CLIENT_ID>`} and copy the token Yandex prints on the page.`,
    '4. In DeepSeek Harness open Settings → Plugins → Yandex Wiki, paste the ClientID, the token, and the organization id, then save.',
    `5. The organization id is the "identifier" field at ${LINKS.orgs} (Tracker → Administration → Organizations).`,
    'Then call wiki_status again to verify the connection.',
  ].join('\n');
}

/**
 * Read an optional trimmed string argument.
 * @param {Record<string, unknown>} args parsed arguments
 * @param {string} name argument name
 * @returns {string | undefined} trimmed value
 */
function stringArg(args, name) {
  const value = args[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new Error(`${name} must be a string`);
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

/**
 * Read one bounded integer argument.
 * @param {Record<string, unknown>} args parsed arguments
 * @param {string} name argument name
 * @param {{fallback?: number, minimum: number, maximum: number}} bounds limits
 * @returns {number | undefined} bounded integer
 */
function integerArg(args, name, bounds) {
  const value = args[name];
  if (value === undefined || value === null || value === '') {
    if (bounds.fallback === undefined) return undefined;
    return bounds.fallback;
  }
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < bounds.minimum || parsed > bounds.maximum) {
    throw new Error(`${name} must be an integer from ${bounds.minimum} to ${bounds.maximum}`);
  }
  return parsed;
}

/**
 * Read one optional boolean argument.
 * @param {Record<string, unknown>} args parsed arguments
 * @param {string} name argument name
 * @returns {boolean | undefined} value
 */
function booleanArg(args, name) {
  const value = args[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') throw new Error(`${name} must be a boolean`);
  return value;
}

/**
 * Resolve the target page id from `pageId` or `slug`.
 * @param {WikiClient} api client
 * @param {Record<string, unknown>} args parsed arguments
 * @param {AbortSignal | undefined} signal cancellation
 * @returns {Promise<number>} page id
 */
async function resolvePageId(api, args, signal) {
  const pageId = integerArg(args, 'pageId', PAGE_ID_BOUNDS);
  if (pageId !== undefined) {
    if (pageId === 0) throw new Error('pageId must be a non-zero integer page id');
    return pageId;
  }
  const slug = stringArg(args, 'slug');
  if (slug === undefined) throw new Error('pass slug or pageId');
  const page = await api.pageBySlug(slug, [], signal);
  const id = page?.id;
  if (!Number.isInteger(id)) {
    throw new WikiApiError('WIKI_NOT_FOUND', `No page at ${normalizeSlug(slug)}`, {
      status: 404,
      hint: 'Check the address, or search for the page with wiki_search first.',
    });
  }
  return id;
}

/**
 * Resolve a user-supplied file path to an absolute one.
 *
 * `~` expands to the home directory; a relative path resolves against the
 * session working directory, which is what the agent and the user see as "here".
 * @param {{get: (name: string) => any}} ctx plugin context
 * @param {{agent?: unknown, signal?: AbortSignal}} exec tool execution context
 * @param {string} value raw path
 * @returns {Promise<string>} absolute path
 */
async function resolveFilePath(ctx, exec, value) {
  let raw = value.trim();
  if (raw === '~') raw = homedir();
  else if (raw.startsWith('~/') || raw.startsWith('~\\')) raw = join(homedir(), raw.slice(2));
  if (isAbsolute(raw)) return raw;

  let base = process.cwd();
  const service = ctx.get('workingDirectory');
  if (exec?.agent !== undefined && service !== undefined && typeof service.ensure === 'function') {
    try {
      base = await service.ensure(exec.agent, exec.signal);
    } catch {
      // Keep the process directory when the session directory is unavailable.
    }
  }
  return join(base, raw);
}

/**
 * Turn a failure into one model-facing error that still carries the hint.
 * @param {unknown} error thrown value
 * @returns {never} always throws
 */
function rethrow(error) {
  if (error instanceof WikiApiError) {
    const parts = [error.message];
    if (error.hint !== undefined) parts.push(`Hint: ${error.hint}`);
    parts.push(`Code: ${error.code}`);
    if (error.details !== undefined && error.details !== null) parts.push(`Details: ${JSON.stringify(error.details)}`);
    throw new Error(parts.join('\n'));
  }
  throw error;
}

/**
 * Wait a bounded time while still honoring the tool cancellation signal.
 * @param {number} ms delay in milliseconds
 * @param {AbortSignal | undefined} signal cancellation
 * @returns {Promise<void>} resolves after the delay
 */
function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('The operation was aborted'));
      return;
    }
    let timer;
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('The operation was aborted'));
    };
    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

/**
 * Register the Wiki tools.
 * @param {{tools: {register: (definition: object) => () => void}}} ctx plugin context
 * @param {{
 *   settings: {tokenEnv: string, baseUrl: string, timeoutMs: number, pageSize: number, maxContentChars: number},
 *   live: {orgId: () => string, clientId: () => string, articlePrompt: () => string, webUrl: () => string, authorizeUrl: () => string},
 *   resolveToken: () => Promise<string | undefined>,
 *   describeToken: () => Promise<{reference: string, configured: boolean, source?: string, writable?: boolean, masked?: string}>,
 *   schemaState: {present: boolean, error?: string},
 * }} deps tool dependencies
 * @returns {void}
 */
export function registerTools(ctx, deps) {
  const { settings, live, resolveToken, describeToken, schemaState } = deps;
  const timeoutMs = settings.timeoutMs;

  /**
   * Build a client for one call.
   * @returns {Promise<WikiClient>} client bound to the current token and org
   */
  const client = async () => {
    const token = await resolveToken();
    if (token === undefined) throw new Error(setupRequiredMessage(settings.tokenEnv, live.authorizeUrl()));
    return new WikiClient({
      baseUrl: settings.baseUrl,
      webUrl: live.webUrl(),
      token,
      orgId: live.orgId(),
      timeoutMs,
    });
  };

  const renderOptions = () => ({ webUrl: live.webUrl() });

  ctx.tools.register({
    name: 'wiki_status',
    description:
      'Report the Yandex Wiki connection: which token reference is configured, the organization header, the API base, and the current user and organization the token resolves to. Call this first when a Wiki call reports a missing or rejected token.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        check: { type: 'boolean', description: 'Call the API to verify the token. Defaults to true.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, text: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    timeoutMs,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const check = booleanArg(args, 'check') !== false;
      const described = await describeToken();
      const orgId = live.orgId();
      const clientId = live.clientId();
      const lines = [
        stateLine('Connected', described.configured),
        `API base: ${settings.baseUrl}`,
        `Token reference: ${described.reference}${described.source === undefined ? '' : ` (source: ${described.source})`}`,
        `Credential service: ${described.service === false ? 'unavailable' : 'available'}`,
        `X-Org-Id: ${orgId.length === 0 ? '(not set)' : orgId}`,
        clientId.length === 0 ? 'OAuth client id: (not set)' : `OAuth client id: ${clientId}`,
        `Schema: ${schemaState.present ? 'loaded' : `unavailable (${schemaState.error ?? 'unknown reason'})`}`,
      ];
      if (!described.configured) {
        return {
          ok: false,
          text: [...lines, '', setupRequiredMessage(settings.tokenEnv, live.authorizeUrl())].join('\n'),
        };
      }
      if (!check) return { ok: true, text: lines.join('\n') };

      try {
        const api = await client();
        const me = await api.me(exec.signal);
        const org = me.org !== null && typeof me.org === 'object' ? me.org : {};
        const identity = me.identity !== null && typeof me.identity === 'object' ? me.identity : {};
        lines.push(
          `Signed in as: ${typeof me.username === 'string' ? me.username : '(unknown)'}`,
          typeof me.home_cluster === 'string' && me.home_cluster.length > 0 ? `Home section: ${me.home_cluster}` : '',
          typeof identity.uid === 'string' && identity.uid.length > 0 ? `User uid: ${identity.uid}` : '',
          typeof org.dir_id === 'string' && org.dir_id.length > 0 ? `Organization dir_id: ${org.dir_id}` : '',
          typeof org.collab_id === 'string' && org.collab_id.length > 0 ? `Organization collab_id: ${org.collab_id}` : '',
          'The token works.',
        );
        return { ok: true, text: lines.filter((line) => line.length > 0).join('\n') };
      } catch (error) {
        if (error instanceof WikiApiError) {
          return {
            ok: false,
            text: [
              ...lines,
              '',
              `Verification failed: ${error.message}`,
              `Code: ${error.code}`,
              error.hint === undefined ? '' : `Hint: ${error.hint}`,
            ]
              .filter((line) => line.length > 0)
              .join('\n'),
          };
        }
        throw error;
      }
    },
  });

  ctx.tools.register({
    name: 'wiki_article_guidelines',
    description:
      'Return the user\'s instructions for writing and editing Yandex Wiki articles, as configured in the plugin settings. Call it before creating a page or substantially rewriting one; when nothing is configured it says so.',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: {
      schema: { type: 'object', properties: { configured: { type: 'boolean' }, text: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    timeoutMs,
    isConcurrencySafe: () => true,
    async execute() {
      const prompt = live.articlePrompt().trim();
      if (prompt.length === 0) {
        return {
          configured: false,
          text:
            'No custom article prompt is configured. The user can add one in Settings → Plugins → Yandex Wiki → «Промпт для статей». ' +
            'Continue following the general wiki_* guidance.',
        };
      }
      return {
        configured: true,
        text: `Follow these user instructions when writing or substantially editing Yandex Wiki articles:\n\n${prompt}`,
      };
    },
  });

  ctx.tools.register({
    name: 'wiki_search',
    description:
      'Search Yandex Wiki by text. Returns page titles with slugs, URLs, type, modification date, and a text excerpt. Use wiki_get_page afterwards to read the page body.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'Search text.' },
        limit: { type: 'number', description: 'Results per page, 1-50. Defaults to the plugin pageSize.' },
        cursor: { type: 'number', description: 'Result page number, starting at 1. Defaults to 1.' },
        orderBy: { type: 'string', enum: ['relevancy', 'creation_date', 'modified_date'], description: 'Sort order. Defaults to relevancy.' },
        type: { type: 'string', enum: ['page', 'file'], description: 'Restrict to pages or to files.' },
        cluster: { type: 'string', description: 'Restrict to one space (cluster).' },
        showObsolete: { type: 'boolean', description: 'Include pages marked as obsolete. Defaults to false.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { count: { type: 'number' }, nextCursor: { type: 'string' }, text: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    timeoutMs,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const query = stringArg(args, 'query');
      if (query === undefined) throw new Error('query is required');
      const limit = integerArg(args, 'limit', { fallback: settings.pageSize, minimum: 1, maximum: 50 });
      const cursor = integerArg(args, 'cursor', { fallback: 1, minimum: 1, maximum: 500 });
      try {
        const api = await client();
        const payload = await api.search(
          {
            query,
            limit,
            cursor,
            orderBy: stringArg(args, 'orderBy'),
            type: stringArg(args, 'type'),
            cluster: stringArg(args, 'cluster'),
            showObsolete: booleanArg(args, 'showObsolete'),
          },
          exec.signal,
        );
        const results = Array.isArray(payload?.results) ? payload.results : [];
        const nextCursor = typeof payload?.next_cursor === 'string' && payload.next_cursor.length > 0 ? payload.next_cursor : undefined;
        const lines = [
          results.length === 0 ? `No results for «${query}».` : `Found ${results.length} result(s) for «${query}» on page ${cursor}.`,
          ...results.flatMap((result) => searchLines(result, renderOptions())),
          nextCursor === undefined ? '' : `Next page cursor: ${nextCursor}`,
        ].filter((line) => line.length > 0);
        return { count: results.length, ...(nextCursor === undefined ? {} : { nextCursor }), text: lines.join('\n') };
      } catch (error) {
        return rethrow(error);
      }
    },
  });

  ctx.tools.register({
    name: 'wiki_get_page',
    description:
      'Read one Yandex Wiki page: title, URL, path, attributes, and content. Address it by slug (team/project/page or a wiki.yandex.ru URL) or by numeric page id. The content is returned in a window; when it is truncated the result reports the next offset.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        slug: { type: 'string', description: 'Page address, such as team/project/page, or a wiki.yandex.ru URL.' },
        pageId: { type: 'number', description: 'Numeric page id, when the slug is unknown.' },
        includeContent: { type: 'boolean', description: 'Return the page body. Defaults to true.' },
        contentOffset: { type: 'number', description: 'Start the content window at this character. Defaults to 0.' },
        maxContentChars: { type: 'number', description: 'Content window size, 1000-200000. Defaults to the plugin maxContentChars.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { id: { type: 'number' }, title: { type: 'string' }, url: { type: 'string' }, nextOffset: { type: 'number' }, text: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    timeoutMs,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const includeContent = booleanArg(args, 'includeContent') !== false;
      const offset = integerArg(args, 'contentOffset', { fallback: 0, minimum: 0, maximum: 20_000_000 });
      const limit = integerArg(args, 'maxContentChars', {
        fallback: settings.maxContentChars ?? DEFAULT_MAX_CONTENT_CHARS,
        minimum: 1_000,
        maximum: 200_000,
      });
      const pageId = integerArg(args, 'pageId', PAGE_ID_BOUNDS);
      const slug = stringArg(args, 'slug');
      if (pageId === undefined && slug === undefined) throw new Error('pass slug or pageId');
      if (pageId === 0) throw new Error('pageId must be a non-zero integer page id');
      const fields = includeContent ? READ_FIELDS : READ_FIELDS.filter((field) => field !== 'content');

      try {
        const api = await client();
        const page = pageId === undefined
          ? await api.pageBySlug(slug, fields, exec.signal)
          : await api.pageById(pageId, fields, exec.signal);
        if (!Number.isInteger(page?.id)) {
          throw new WikiApiError('WIKI_NOT_FOUND', `No page at ${pageId === undefined ? slug : `id ${pageId}`}`, {
            status: 404,
            hint: 'Check the address, or search for the page with wiki_search first.',
          });
        }
        const lines = pageHeader(page, renderOptions());
        const url = pageUrl(typeof page.slug === 'string' ? page.slug : '', live.webUrl());
        if (includeContent) {
          const window = contentWindow(page.content, offset, limit);
          lines.push('', window.total === 0 ? '(empty page)' : 'Content:', window.text);
          if (window.nextOffset !== undefined) {
            lines.push(
              '',
              `(content truncated at character ${window.nextOffset} of ${window.total}: ` +
                `call wiki_get_page again with contentOffset=${window.nextOffset})`,
            );
          }
          return {
            id: page.id,
            title: typeof page.title === 'string' ? page.title : '',
            url,
            ...(window.nextOffset === undefined ? {} : { nextOffset: window.nextOffset }),
            text: lines.join('\n'),
          };
        }
        return {
          id: page.id,
          title: typeof page.title === 'string' ? page.title : '',
          url,
          text: lines.join('\n'),
        };
      } catch (error) {
        return rethrow(error);
      }
    },
  });

  ctx.tools.register({
    name: 'wiki_list_descendants',
    description:
      'List subpages of a Yandex Wiki page, all levels deep under it. Address the parent by slug or page id: users/<login> is a personal section, team/project a space. The API has no unfiltered root listing, so one of them is required.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        slug: { type: 'string', description: 'Parent page address, or a wiki.yandex.ru URL, such as users/<login> or team/project.' },
        pageId: { type: 'number', description: 'Numeric id of the parent page.' },
        includeSelf: { type: 'boolean', description: 'Include the parent page itself. Defaults to false.' },
        pageSize: { type: 'number', description: 'Items per page, 1-50. Defaults to the plugin pageSize.' },
        cursor: { type: 'string', description: 'Cursor from a previous response.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { count: { type: 'number' }, nextCursor: { type: 'string' }, text: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    timeoutMs,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const pageSize = integerArg(args, 'pageSize', { fallback: settings.pageSize, minimum: 1, maximum: 50 });
      const pageId = integerArg(args, 'pageId', PAGE_ID_BOUNDS);
      if (pageId === 0) throw new Error('pageId must be a non-zero integer page id');
      const slug = stringArg(args, 'slug');
      if (pageId === undefined && slug === undefined) {
        throw new Error(
          'pass slug or pageId: users/<login> for your personal section, or team/project for a space',
        );
      }
      try {
        const api = await client();
        const listing = await api.descendants(
          {
            ...(pageId === undefined ? { slug } : { pageId }),
            includeSelf: booleanArg(args, 'includeSelf') === true,
            pageSize,
            cursor: stringArg(args, 'cursor'),
          },
          exec.signal,
        );
        const target = pageId === undefined ? normalizeSlug(slug) : `page ${pageId}`;
        const lines = [
          listing.results.length === 0 ? `No subpages under ${target}.` : `${listing.results.length} subpage(s) under ${target} (all levels):`,
          ...listing.results.map((page) => descendantLine(page, renderOptions())),
          listing.nextCursor === undefined ? '' : `Next page cursor: ${listing.nextCursor}`,
        ].filter((line) => line.length > 0);
        return {
          count: listing.results.length,
          ...(listing.nextCursor === undefined ? {} : { nextCursor: listing.nextCursor }),
          text: lines.join('\n'),
        };
      } catch (error) {
        return rethrow(error);
      }
    },
  });

  ctx.tools.register({
    name: 'wiki_create_page',
    description:
      'Create a Yandex Wiki page with a slug, a title, and optional YFM/Markdown content. The slug decides the address, for example team/project/notes.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['slug', 'title'],
      properties: {
        slug: { type: 'string', description: 'Address of the new page, such as team/project/notes.' },
        title: { type: 'string', description: 'Page title, up to 255 characters.' },
        content: { type: 'string', description: 'Initial page text in YFM (Yandex Flavored Markdown).' },
        accessType: { type: 'string', enum: ['inherited', 'all_staff', 'custom'], description: 'Access type. Defaults to the parent page setting.' },
        allStaffRole: { type: 'string', enum: ['reader', 'editor', 'extra_editor'], description: 'Role for "all staff" access, when accessType is all_staff.' },
        silent: { type: 'boolean', description: 'Do not notify page subscribers. Defaults to false.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { id: { type: 'number' }, slug: { type: 'string' }, url: { type: 'string' }, text: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    timeoutMs,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const slug = stringArg(args, 'slug');
      const title = stringArg(args, 'title');
      if (slug === undefined) throw new Error('slug is required');
      if (title === undefined) throw new Error('title is required');
      try {
        const api = await client();
        const page = await api.createPage(
          {
            slug,
            title,
            content: stringArg(args, 'content'),
            accessType: stringArg(args, 'accessType'),
            allStaffRole: stringArg(args, 'allStaffRole'),
          },
          { fields: ['last_revision_id'], isSilent: booleanArg(args, 'silent') === true },
          exec.signal,
        );
        const pageSlug = typeof page.slug === 'string' ? page.slug : normalizeSlug(slug);
        const url = pageUrl(pageSlug, live.webUrl());
        const lines = [
          `Created page [${title}](${url}).`,
          `ID: ${page.id}`,
          `Slug: ${pageSlug}`,
          Number.isInteger(page.last_revision_id) ? `Revision: ${page.last_revision_id}` : '',
          Number.isInteger(page.id) ? 'Next: wiki_get_page to verify the content, or wiki_append_content to add more text.' : '',
        ].filter((line) => line.length > 0);
        return { id: page.id, slug: pageSlug, url, text: lines.join('\n') };
      } catch (error) {
        return rethrow(error);
      }
    },
  });

  ctx.tools.register({
    name: 'wiki_update_page',
    description:
      'Replace a Yandex Wiki page title and/or content. The content field completely replaces the page body, so read the page first and send the full text; to add a fragment without rewriting, use wiki_append_content.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        pageId: { type: 'number', description: 'Numeric page id.' },
        slug: { type: 'string', description: 'Page address, when the id is unknown.' },
        title: { type: 'string', description: 'New title.' },
        content: { type: 'string', description: 'New full page body in YFM. Replaces everything on the page.' },
        silent: { type: 'boolean', description: 'Do not notify page subscribers. Defaults to false.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { id: { type: 'number' }, url: { type: 'string' }, text: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    timeoutMs,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const title = stringArg(args, 'title');
      const body = args.content === undefined || args.content === null ? undefined : String(args.content);
      if (title === undefined && body === undefined) throw new Error('nothing to update: pass title and/or content');
      try {
        const api = await client();
        const pageId = await resolvePageId(api, args, exec.signal);
        const page = await api.updatePage(
          pageId,
          { ...(title === undefined ? {} : { title }), ...(body === undefined ? {} : { content: body }) },
          { fields: ['last_revision_id', 'attributes'], isSilent: booleanArg(args, 'silent') === true },
          exec.signal,
        );
        const slug = typeof page.slug === 'string' ? page.slug : '';
        const url = pageUrl(slug, live.webUrl());
        const lines = [
          `Updated page [${typeof page.title === 'string' && page.title.length > 0 ? page.title : `id ${pageId}`}](${url}).`,
          `ID: ${pageId}`,
          slug.length > 0 ? `Slug: ${slug}` : '',
          title === undefined ? '' : `Title: ${title}`,
          body === undefined ? '' : `Content length: ${body.length} characters.`,
          Number.isInteger(page.last_revision_id) ? `Revision: ${page.last_revision_id}` : '',
          formatDate(page.attributes?.modified_at) ? `Modified: ${formatDate(page.attributes.modified_at)}` : '',
        ].filter((line) => line.length > 0);
        return { id: pageId, url, text: lines.join('\n') };
      } catch (error) {
        return rethrow(error);
      }
    },
  });

  ctx.tools.register({
    name: 'wiki_append_content',
    description:
      'Add a fragment to a Yandex Wiki page without rewriting it: at the bottom or the top of the page, or under a section anchor. The fragment is YFM (Yandex Flavored Markdown).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['content'],
      properties: {
        pageId: { type: 'number', description: 'Numeric page id.' },
        slug: { type: 'string', description: 'Page address, when the id is unknown.' },
        content: { type: 'string', description: 'Text to insert, in YFM.' },
        location: { type: 'string', enum: ['top', 'bottom'], description: 'Insert at the top or the bottom of the page. Defaults to bottom.' },
        anchor: { type: 'string', description: 'Insert after this anchor instead of the page edges.' },
        anchorFallback: { type: 'boolean', description: 'Append to the end when the anchor is missing instead of failing. Defaults to false.' },
        silent: { type: 'boolean', description: 'Do not notify page subscribers. Defaults to false.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { id: { type: 'number' }, url: { type: 'string' }, text: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    timeoutMs,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const content = args.content === undefined || args.content === null ? '' : String(args.content);
      if (content.trim().length === 0) throw new Error('content must contain text to insert');
      const location = stringArg(args, 'location');
      if (location !== undefined && location !== 'top' && location !== 'bottom') {
        throw new Error('location must be top or bottom');
      }
      try {
        const api = await client();
        const pageId = await resolvePageId(api, args, exec.signal);
        const page = await api.appendContent(
          pageId,
          {
            content,
            ...(location === undefined ? {} : { location }),
            anchor: stringArg(args, 'anchor'),
            anchorFallback: booleanArg(args, 'anchorFallback') === true,
          },
          { fields: ['last_revision_id'], isSilent: booleanArg(args, 'silent') === true },
          exec.signal,
        );
        const slug = typeof page.slug === 'string' ? page.slug : '';
        const url = pageUrl(slug, live.webUrl());
        const where = stringArg(args, 'anchor') === undefined ? `the ${location ?? 'bottom'}` : `after anchor «${stringArg(args, 'anchor')}»`;
        const lines = [
          `Added ${content.length} character(s) to ${where} of [${typeof page.title === 'string' && page.title.length > 0 ? page.title : `page ${pageId}`}](${url}).`,
          `ID: ${pageId}`,
          Number.isInteger(page.last_revision_id) ? `Revision: ${page.last_revision_id}` : '',
        ].filter((line) => line.length > 0);
        return { id: pageId, url, text: lines.join('\n') };
      } catch (error) {
        return rethrow(error);
      }
    },
  });

  ctx.tools.register({
    name: 'wiki_delete_page',
    description:
      'Delete a Yandex Wiki page. Subpages are kept unless recursive is set. The API answers with a recovery token, and the page stays restorable with it inside the organization retention window (30 days by default), so report the token when the deletion may need undoing.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        pageId: { type: 'number', description: 'Numeric page id.' },
        slug: { type: 'string', description: 'Page address, when the id is unknown.' },
        recursive: {
          type: 'boolean',
          description: 'Delete subpages too. Needs delete rights on every one of them. Defaults to false.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          id: { type: 'number' },
          title: { type: 'string' },
          url: { type: 'string' },
          recoveryToken: { type: 'string' },
          text: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    timeoutMs,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const recursive = booleanArg(args, 'recursive') === true;
      try {
        const api = await client();
        const pageId = await resolvePageId(api, args, exec.signal);
        // Read the page first: the report names what disappeared, and a missing
        // page fails before anything is deleted.
        const page = await api.pageById(pageId, [], exec.signal);
        if (!Number.isInteger(page?.id)) {
          throw new WikiApiError('WIKI_NOT_FOUND', `No page with id ${pageId}`, {
            status: 404,
            hint: 'Check the id, or search for the page with wiki_search first.',
          });
        }
        const title = typeof page.title === 'string' ? page.title : '';
        const slug = typeof page.slug === 'string' ? page.slug : '';
        const url = pageUrl(slug, live.webUrl());
        const deletion = await api.deletePage(pageId, { recursive }, exec.signal);
        const lines = [
          `Deleted page «${title.length > 0 ? title : `id ${pageId}`}» (id ${pageId})${slug.length > 0 ? ` at ${url}` : ''}.`,
          recursive ? 'Subpages were deleted too.' : 'Subpages were kept; pass recursive=true to delete them too.',
          deletion.recoveryToken === undefined
            ? ''
            : `Recovery token: ${deletion.recoveryToken} — restore it with wiki_recover_page while the retention window lasts.`,
        ].filter((line) => line.length > 0);
        return {
          id: pageId,
          title,
          url,
          ...(deletion.recoveryToken === undefined ? {} : { recoveryToken: deletion.recoveryToken }),
          text: lines.join('\n'),
        };
      } catch (error) {
        return rethrow(error);
      }
    },
  });

  ctx.tools.register({
    name: 'wiki_recover_page',
    description:
      'Restore a Yandex Wiki page from the recovery token that wiki_delete_page returned. Works while the organization retention window lasts (30 days by default). The token alone is not enough: Wiki also checks the caller rights and the parent page.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['recoveryToken'],
      properties: {
        recoveryToken: {
          type: 'string',
          description: 'recoveryToken from the wiki_delete_page result, a UUID.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          id: { type: 'number' },
          slug: { type: 'string' },
          pagesCount: { type: 'number' },
          url: { type: 'string' },
          title: { type: 'string' },
          text: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    timeoutMs,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const recoveryToken = stringArg(args, 'recoveryToken');
      if (recoveryToken === undefined) throw new Error('recoveryToken is required');
      try {
        const api = await client();
        const restored = await api.recoverPage(recoveryToken, exec.signal);
        // The recovery answer carries no title, so read the restored page for the report.
        let page = {};
        try {
          page = await api.pageById(restored.id, [], exec.signal);
        } catch {
          // The page is restored even when the follow-up read fails.
        }
        const slug = typeof page.slug === 'string' && page.slug.length > 0 ? page.slug : restored.slug;
        const title = typeof page.title === 'string' ? page.title : '';
        const url = pageUrl(slug, live.webUrl());
        const lines = [
          `Restored page${title.length > 0 ? ` «${title}»` : ''} (id ${restored.id})${slug.length > 0 ? ` at ${url}` : ''}.`,
          restored.pagesCount > 1
            ? `The token restored ${restored.pagesCount} pages (the page and its subpages).`
            : 'Only this page was restored.',
        ];
        return {
          id: restored.id,
          slug,
          pagesCount: restored.pagesCount,
          url,
          ...(title.length > 0 ? { title } : {}),
          text: lines.join('\n'),
        };
      } catch (error) {
        return rethrow(error);
      }
    },
  });

  ctx.tools.register({
    name: 'wiki_move_page',
    description:
      'Move (rename) a Yandex Wiki page and its subpages to a new slug. The move is asynchronous; this tool starts it and waits for completion. Use it for page replacement after the replacement copy exists and the original slug is free. dryRun checks whether the move is possible without doing it; operationId resumes waiting for an operation started earlier.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        source: { type: 'string', description: 'Current slug of the page to move.' },
        target: { type: 'string', description: 'New slug for the page.' },
        dryRun: { type: 'boolean', description: 'Only check whether the move is possible. Defaults to false.' },
        copyInheritedAccess: {
          type: 'boolean',
          description: 'Copy inherited access settings when moving between parents. Optional API flag.',
        },
        operationId: {
          type: 'string',
          description: 'Wait for an already started move by operation id, without starting a new one.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          status: { type: 'string' },
          operationId: { type: 'string' },
          source: { type: 'string' },
          target: { type: 'string' },
          url: { type: 'string' },
          pageCount: { type: 'number' },
          dryRun: { type: 'boolean' },
          text: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    timeoutMs: Math.max(timeoutMs, 120_000),
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const operationIdArg = stringArg(args, 'operationId');
      const dryRun = booleanArg(args, 'dryRun') === true;
      const copyInheritedAccess = booleanArg(args, 'copyInheritedAccess');
      const sourceArg = stringArg(args, 'source');
      const targetArg = stringArg(args, 'target');
      try {
        const api = await client();
        let operationId = operationIdArg;
        const source = sourceArg === undefined ? undefined : normalizeSlug(sourceArg);
        const target = targetArg === undefined ? undefined : normalizeSlug(targetArg);

        if (operationId === undefined) {
          if (source === undefined || target === undefined) {
            throw new Error('pass source and target, or an operationId');
          }
          const started = await api.movePage(
            source,
            target,
            {
              dryRun,
              ...(copyInheritedAccess === undefined ? {} : { copyInheritedAccess }),
            },
            exec.signal,
          );
          if (dryRun) {
            const possible = started?.dry_run === true || typeof started?.operation?.id === 'string';
            const text = possible
              ? `Dry run passed: move ${source} → ${target} is possible; nothing was moved.`
              : `Dry run did not confirm the move ${source} → ${target}; nothing was moved.`;
            return { status: possible ? 'dry_run_ok' : 'dry_run_unclear', dryRun: true, source, target, text };
          }
          operationId = typeof started?.operation?.id === 'string' ? started.operation.id : undefined;
          if (operationId === undefined || operationId.length === 0) {
            throw new WikiApiError('WIKI_MOVE_FAILED', 'The move answer carries no operation id', {
              hint: 'Retry the call, or check both page addresses with wiki_get_page.',
            });
          }
        }

        const deadline = Date.now() + Math.max(timeoutMs, 30_000);
        let waitMs = 250;
        let state;
        for (;;) {
          state = await api.moveOperationStatus(operationId, exec.signal);
          const status = typeof state?.status === 'string' ? state.status : '';
          if (status === 'success') {
            const pageCount = state?.result?.page_count;
            const lines = [
              source !== undefined && target !== undefined
                ? `Moved page ${source} → ${target}.`
                : `Move operation ${operationId} completed: status success.`,
              Number.isInteger(pageCount) ? `Pages moved (including subpages): ${pageCount}.` : '',
            ].filter((line) => line.length > 0);
            return {
              status,
              operationId,
              ...(source === undefined ? {} : { source }),
              ...(target === undefined ? {} : { target }),
              ...(target === undefined ? {} : { url: pageUrl(target, live.webUrl()) }),
              ...(Number.isInteger(pageCount) ? { pageCount } : {}),
              text: lines.join('\n'),
            };
          }
          if (status === 'failed') {
            throw new WikiApiError('WIKI_MOVE_FAILED', `Move operation ${operationId} failed`, {
              details: state,
              hint: 'The page was not moved. Check both slugs and the caller rights before retrying.',
            });
          }
          if (Date.now() >= deadline) {
            throw new WikiApiError('WIKI_MOVE_PENDING', `Move operation ${operationId} is still ${status || 'pending'}`, {
              details: { operationId, status: state?.status, progress: state?.progress },
              hint: 'Call wiki_move_page with operationId to keep waiting. Check the page addresses before deleting anything else.',
            });
          }
          await delay(waitMs, exec.signal);
          waitMs = Math.min(Math.round(waitMs * 1.5), 2_000);
        }
      } catch (error) {
        return rethrow(error);
      }
    },
  });

  ctx.tools.register({
    name: 'wiki_list_comments',
    description: 'List comments on a Yandex Wiki page, with author, date, and thread replies.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        pageId: { type: 'number', description: 'Numeric page id.' },
        slug: { type: 'string', description: 'Page address, when the id is unknown.' },
        pageSize: { type: 'number', description: 'Comments per page, 1-50. Defaults to the plugin pageSize.' },
        cursor: { type: 'string', description: 'Cursor from a previous response.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { count: { type: 'number' }, nextCursor: { type: 'string' }, text: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    timeoutMs,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const pageSize = integerArg(args, 'pageSize', { fallback: settings.pageSize, minimum: 1, maximum: 50 });
      try {
        const api = await client();
        const pageId = await resolvePageId(api, args, exec.signal);
        const listing = await api.comments(pageId, { pageSize, cursor: stringArg(args, 'cursor') }, exec.signal);
        const lines = [
          listing.results.length === 0 ? `No comments on page ${pageId}.` : `${listing.results.length} comment(s) on page ${pageId}:`,
          ...listing.results.flatMap((comment) => commentLines(comment)),
          listing.nextCursor === undefined ? '' : `Next page cursor: ${listing.nextCursor}`,
        ].filter((line) => line.length > 0);
        return {
          count: listing.results.length,
          ...(listing.nextCursor === undefined ? {} : { nextCursor: listing.nextCursor }),
          text: lines.join('\n'),
        };
      } catch (error) {
        return rethrow(error);
      }
    },
  });

  ctx.tools.register({
    name: 'wiki_add_comment',
    description: 'Add a comment to a Yandex Wiki page, optionally as a reply in an existing thread.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['body'],
      properties: {
        pageId: { type: 'number', description: 'Numeric page id.' },
        slug: { type: 'string', description: 'Page address, when the id is unknown.' },
        body: { type: 'string', description: 'Comment text.' },
        parentId: { type: 'number', description: 'Comment id this one answers.' },
        threadId: { type: 'number', description: 'Thread (root comment) id, when replying.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { id: { type: 'number' }, pageId: { type: 'number' }, text: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    timeoutMs,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const body = stringArg(args, 'body');
      if (body === undefined) throw new Error('body is required');
      const parentId = integerArg(args, 'parentId', { minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
      const threadId = integerArg(args, 'threadId', { minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
      try {
        const api = await client();
        const pageId = await resolvePageId(api, args, exec.signal);
        const comment = await api.createComment(pageId, { body, parentId, threadId }, exec.signal);
        const lines = [
          `Added a comment to page ${pageId}${Number.isInteger(comment?.id) ? ` (comment id ${comment.id})` : ''}.`,
          parentId === undefined ? '' : `Reply to comment ${parentId}.`,
        ].filter((line) => line.length > 0);
        return { ...(Number.isInteger(comment?.id) ? { id: comment.id } : {}), pageId, text: lines.join('\n') };
      } catch (error) {
        return rethrow(error);
      }
    },
  });

  ctx.tools.register({
    name: 'wiki_list_attachments',
    description:
      'List files attached to a Yandex Wiki page with MIME type, size, upload date, antivirus status, and a download link.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        pageId: { type: 'number', description: 'Numeric page id.' },
        slug: { type: 'string', description: 'Page address, when the id is unknown.' },
        pageSize: { type: 'number', description: 'Files per page, 1-100. Defaults to the plugin pageSize.' },
        cursor: { type: 'string', description: 'Cursor from a previous response.' },
        orderBy: { type: 'string', enum: ['name', 'size', 'created_at'], description: 'Sort field.' },
        orderDirection: { type: 'string', enum: ['asc', 'desc'], description: 'Sort direction. Defaults to asc.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { count: { type: 'number' }, nextCursor: { type: 'string' }, text: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    timeoutMs,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const pageSize = integerArg(args, 'pageSize', { fallback: settings.pageSize, minimum: 1, maximum: 100 });
      try {
        const api = await client();
        const pageId = await resolvePageId(api, args, exec.signal);
        const listing = await api.attachments(
          pageId,
          {
            pageSize,
            cursor: stringArg(args, 'cursor'),
            orderBy: stringArg(args, 'orderBy'),
            orderDirection: stringArg(args, 'orderDirection'),
          },
          exec.signal,
        );
        const lines = [
          listing.results.length === 0 ? `No files attached to page ${pageId}.` : `${listing.results.length} file(s) attached to page ${pageId}:`,
          ...listing.results.map((attachment) => attachmentLine(attachment, renderOptions())),
          listing.nextCursor === undefined ? '' : `Next page cursor: ${listing.nextCursor}`,
        ].filter((line) => line.length > 0);
        return {
          count: listing.results.length,
          ...(listing.nextCursor === undefined ? {} : { nextCursor: listing.nextCursor }),
          text: lines.join('\n'),
        };
      } catch (error) {
        return rethrow(error);
      }
    },
  });

  ctx.tools.register({
    name: 'wiki_upload_attachment',
    description:
      'Attach a local file to a Yandex Wiki page: reads the file from disk, uploads it through an upload session, and attaches it to the page. Needs edit rights on the page. The file must fit the plugin maxUploadBytes limit.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['path'],
      properties: {
        path: {
          type: 'string',
          description: 'File path: absolute, ~/…, or relative to the session working directory.',
        },
        pageId: { type: 'number', description: 'Numeric page id.' },
        slug: { type: 'string', description: 'Page address, when the id is unknown.' },
        name: { type: 'string', description: 'Attachment name shown in Wiki. Defaults to the file name.' },
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          id: { type: 'number' },
          name: { type: 'string' },
          size: { type: 'string' },
          mimetype: { type: 'string' },
          downloadUrl: { type: 'string' },
          text: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    // Reading bytes, opening a session, one PUT, finishing, and attaching.
    timeoutMs: Math.max(timeoutMs, 300_000),
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const rawPath = stringArg(args, 'path');
      if (rawPath === undefined) throw new Error('path is required');
      try {
        const absolute = await resolveFilePath(ctx, exec, rawPath);
        const info = await stat(absolute);
        if (!info.isFile()) throw new Error(`${absolute} is not a regular file`);
        if (info.size === 0) throw new Error(`${absolute} is empty; Wiki stores no zero-byte attachments`);
        const limit = settings.maxUploadBytes;
        if (info.size > limit) {
          throw new Error(
            `${absolute} is ${info.size} bytes, above the plugin maxUploadBytes limit of ${limit} bytes; ` +
              'raise maxUploadBytes in the plugin configuration, or upload the file in the Wiki interface',
          );
        }

        const bytes = await readFile(absolute);
        const fileName = stringArg(args, 'name') ?? basename(absolute);

        const api = await client();
        const pageId = await resolvePageId(api, args, exec.signal);
        const session = await api.createUploadSession(fileName, bytes.byteLength, exec.signal);
        await api.uploadPart(session.sessionId, bytes, 1, exec.signal);
        await api.finishUploadSession(session.sessionId, exec.signal);
        const attached = await api.attachUploads(pageId, [session.sessionId], exec.signal);
        const attachment = attached.results[0];

        if (attachment === undefined) {
          throw new WikiApiError('WIKI_UPLOAD_FAILED', 'The upload finished but the page returned no attachment', {
            hint: 'Check the page in the Wiki interface, then retry; the upload session is already used.',
          });
        }
        const rawDownload = typeof attachment.download_url === 'string' ? attachment.download_url : '';
        const downloadUrl = rawDownload.startsWith('/') ? `${live.webUrl()}${rawDownload}` : rawDownload;
        const size = humanBytes(info.size);
        const lines = [
          `Uploaded «${typeof attachment.name === 'string' ? attachment.name : fileName}» (${size}) and attached it to page ${pageId}` +
            `${Number.isInteger(attachment.id) ? ` (attachment id ${attachment.id})` : ''}.`,
          typeof attachment.mimetype === 'string' && attachment.mimetype.length > 0 ? `Type: ${attachment.mimetype}` : '',
          downloadUrl.length > 0 ? `Download: ${downloadUrl}` : '',
          `Source: ${absolute}`,
        ].filter((line) => line.length > 0);
        return {
          ...(Number.isInteger(attachment.id) ? { id: attachment.id } : {}),
          name: typeof attachment.name === 'string' ? attachment.name : fileName,
          size,
          ...(typeof attachment.mimetype === 'string' ? { mimetype: attachment.mimetype } : {}),
          ...(downloadUrl.length > 0 ? { downloadUrl } : {}),
          text: lines.join('\n'),
        };
      } catch (error) {
        return rethrow(error);
      }
    },
  });

  ctx.tools.register({
    name: 'wiki_download_attachment',
    description:
      'Download a file attached to a Yandex Wiki page into a local folder. Take fileId from wiki_list_attachments. Without path the file is written to the session working directory under its attachment name; an existing directory writes into it.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['fileId'],
      properties: {
        fileId: { type: 'number', description: 'Attachment id from wiki_list_attachments.' },
        pageId: { type: 'number', description: 'Numeric page id.' },
        slug: { type: 'string', description: 'Page address, when the id is unknown.' },
        path: {
          type: 'string',
          description: 'Destination file or an existing directory: absolute, ~/…, or relative to the session working directory.',
        },
        overwrite: { type: 'boolean', description: 'Replace an existing local file. Defaults to false.' },
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          name: { type: 'string' },
          bytes: { type: 'number' },
          text: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    timeoutMs: Math.max(timeoutMs, 300_000),
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const fileId = integerArg(args, 'fileId', { minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
      if (fileId === undefined) throw new Error('fileId is required');
      try {
        const api = await client();
        const pageId = await resolvePageId(api, args, exec.signal);
        const attachment = await findAttachment(api, pageId, fileId, exec.signal);
        const bytes = await api.downloadAttachment(pageId, fileId, exec.signal);

        const limit = settings.maxDownloadBytes;
        if (bytes.byteLength > limit) {
          throw new Error(
            `«${attachment.name}» is ${bytes.byteLength} bytes, above the plugin maxDownloadBytes limit of ${limit} bytes; ` +
              'raise maxDownloadBytes in the plugin configuration',
          );
        }

        const name = typeof attachment.name === 'string' && attachment.name.length > 0 ? attachment.name : `attachment-${fileId}`;
        const requested = stringArg(args, 'path');
        let destination;
        if (requested === undefined) {
          destination = join(await sessionDirectory(ctx, exec), name);
        } else {
          const resolved = await resolveFilePath(ctx, exec, requested);
          let existing;
          try {
            existing = await stat(resolved);
          } catch {
            existing = undefined;
          }
          destination = existing?.isDirectory() === true ? join(resolved, name) : resolved;
        }

        if (booleanArg(args, 'overwrite') !== true) {
          try {
            await stat(destination);
            throw new Error(`${destination} already exists; pass overwrite=true or choose another path`);
          } catch (error) {
            if (error instanceof Error && error.message.includes('already exists')) throw error;
            // Missing file is the expected case.
          }
        }

        await writeFile(destination, bytes);
        const lines = [
          `Downloaded «${name}» (${humanBytes(bytes.byteLength)}) from page ${pageId} to ${destination}.`,
        ];
        return { path: destination, name, bytes: bytes.byteLength, text: lines.join('\n') };
      } catch (error) {
        return rethrow(error);
      }
    },
  });

  ctx.tools.register({
    name: 'wiki_delete_attachment',
    description:
      'Detach a file from a Yandex Wiki page. The uploader or a user who manages the page access can remove it. This only removes the attachment from the page; the file itself is not recoverable through this plugin.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['fileId'],
      properties: {
        fileId: { type: 'number', description: 'Attachment id from wiki_list_attachments.' },
        pageId: { type: 'number', description: 'Numeric page id.' },
        slug: { type: 'string', description: 'Page address, when the id is unknown.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { pageId: { type: 'number' }, fileId: { type: 'number' }, name: { type: 'string' }, text: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    timeoutMs,
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const fileId = integerArg(args, 'fileId', { minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
      if (fileId === undefined) throw new Error('fileId is required');
      try {
        const api = await client();
        const pageId = await resolvePageId(api, args, exec.signal);
        const attachment = await findAttachment(api, pageId, fileId, exec.signal);
        await api.deleteAttachment(pageId, fileId, exec.signal);
        const name = typeof attachment.name === 'string' && attachment.name.length > 0 ? attachment.name : `attachment-${fileId}`;
        return {
          pageId,
          fileId,
          name,
          text: `Removed «${name}» (attachment id ${fileId}) from page ${pageId}.`,
        };
      } catch (error) {
        return rethrow(error);
      }
    },
  });
}

/**
 * Read the session working directory, or the process one when it is unavailable.
 * @param {{get: (name: string) => any}} ctx plugin context
 * @param {{agent?: unknown, signal?: AbortSignal}} exec tool execution context
 * @returns {Promise<string>} absolute directory
 */
async function sessionDirectory(ctx, exec) {
  const service = ctx.get('workingDirectory');
  if (exec?.agent !== undefined && service !== undefined && typeof service.ensure === 'function') {
    try {
      return await service.ensure(exec.agent, exec.signal);
    } catch {
      // Fall back to the process directory.
    }
  }
  return process.cwd();
}

/**
 * Read one attachment of a page by its id.
 * @param {WikiClient} api client
 * @param {number} pageId page id
 * @param {number} fileId attachment id
 * @param {AbortSignal | undefined} signal cancellation
 * @returns {Promise<Record<string, any>>} attachment
 */
async function findAttachment(api, pageId, fileId, signal) {
  const listing = await api.attachments(pageId, { pageSize: 100 }, signal);
  const found = listing.results.find((attachment) => attachment !== null && typeof attachment === 'object' && attachment.id === fileId);
  if (found === undefined) {
    throw new WikiApiError('WIKI_NOT_FOUND', `No attachment with id ${fileId} on page ${pageId}`, {
      status: 404,
      hint: 'Call wiki_list_attachments to see the ids of this page.',
    });
  }
  return found;
}

/**
 * Render a byte count for a human.
 * @param {number} bytes size in bytes
 * @returns {string} formatted size
 */
function humanBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return 'unknown size';
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

/**
 * Render the configured/unconfigured word of a status line.
 * @param {string} label label such as Connected
 * @param {boolean} ok whether the subject is configured
 * @returns {string} status line
 */
function stateLine(label, ok) {
  return `${label}: ${ok ? 'yes' : 'no'}`;
}

/**
 * Re-exported for tests: the breadcrumb helper of the wiki_status style output.
 * @type {typeof breadcrumbText}
 */
export { breadcrumbText };
