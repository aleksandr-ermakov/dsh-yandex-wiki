/**
 * Yandex Wiki Public API client.
 *
 * One small wrapper over `fetch` that owns the header contract of the service:
 * `Authorization: OAuth <token>`, `X-Org-Id` for a Yandex 360 for business
 * organization, and the JSON error envelope `{error_code, debug_message,
 * details}`. Every failure becomes a WikiApiError with a stable code, so the
 * tools and the wizard report the same reason for the same response.
 */

import { DEFAULT_BASE_URL, DEFAULT_WEB_URL } from './config.js';

/**
 * A failure returned by the Wiki API or raised while talking to it.
 */
export class WikiApiError extends Error {
  /**
   * @param {string} code stable error code, such as WIKI_UNAUTHORIZED
   * @param {string} message human-readable reason
   * @param {{status?: number, details?: unknown, hint?: string}} [options] extra context
   */
  constructor(code, message, options = {}) {
    super(message);
    this.name = 'WikiApiError';
    this.code = code;
    if (options.status !== undefined) this.status = options.status;
    if (options.details !== undefined) this.details = options.details;
    if (options.hint !== undefined) this.hint = options.hint;
  }
}

/**
 * Render one page slug as a browser URL.
 * @param {string} slug page address relative to the Wiki root
 * @param {string} [webUrl] Wiki origin
 * @returns {string} absolute page URL, or the origin for an empty slug
 */
export function pageUrl(slug, webUrl = DEFAULT_WEB_URL) {
  const normalized = typeof slug === 'string' ? slug.trim().replace(/^\/+/, '').replace(/\/+$/, '') : '';
  const origin = (webUrl || DEFAULT_WEB_URL).replace(/\/+$/, '');
  return normalized.length === 0 ? origin : `${origin}/${normalized}`;
}

/**
 * Normalize a page address: a slug, a Wiki URL, or a URL with a query string.
 * @param {unknown} value raw address
 * @returns {string} slug without leading or trailing slashes
 */
export function normalizeSlug(value) {
  if (typeof value !== 'string') throw new Error('slug must be a Wiki page address such as team/project/page');
  let candidate = value.trim();
  if (candidate.length === 0) throw new Error('slug must not be empty');
  if (/^https?:\/\//i.test(candidate)) {
    try {
      candidate = new URL(candidate).pathname;
    } catch {
      throw new Error(`slug must be a Wiki page address, got ${value}`);
    }
    candidate = decodeURIComponent(candidate);
  }
  candidate = candidate.split('?')[0].split('#')[0];
  candidate = candidate.replace(/^\/+/, '').replace(/\/+$/, '');
  if (candidate.length === 0) throw new Error('slug must point at a page, not at the Wiki root');
  return candidate;
}

/**
 * Pick the page object out of a response that may be a page or a list wrapper.
 * @param {unknown} payload parsed response body
 * @returns {Record<string, any>} page object
 */
function unwrapPage(payload) {
  if (payload !== null && typeof payload === 'object' && !Array.isArray(payload)) {
    const record = /** @type {Record<string, any>} */ (payload);
    if (record.id !== undefined) return record;
    if (Array.isArray(record.results) && record.results.length > 0) return record.results[0];
    if (record.results !== undefined) return {};
  }
  return {};
}

/**
 * Build the resource path suffix for a page identifier.
 *
 * Wiki ids are not always positive: a personal section root such as `users/ai`
 * is a service page with a negative id (-102), so only zero is rejected.
 * @param {number} pageId page id
 * @param {string} suffix endpoint suffix, such as `/comments`
 * @returns {string} path
 */
function pagePath(pageId, suffix = '') {
  if (!Number.isInteger(pageId) || pageId === 0) throw new Error('pageId must be a non-zero integer page id');
  return `/pages/${pageId}${suffix}`;
}

/**
 * Read the redirect target the API names for a reserved slug.
 * `users` and similar virtual section roots answer 404 RESERVED_SLUG with
 * `details.redirect_to`, instructing the client to re-request that address.
 * @param {unknown} error thrown failure
 * @returns {string | undefined} slug to follow, or undefined
 */
function redirectTarget(error) {
  if (!(error instanceof WikiApiError) || error.status !== 404) return undefined;
  const target = error.details !== null && typeof error.details === 'object' ? error.details.redirect_to : undefined;
  return typeof target === 'string' && target.trim().length > 0 ? target.trim() : undefined;
}

/** The client itself. */
export class WikiClient {
  /**
   * @param {{baseUrl?: string, webUrl?: string, token: string, orgId?: string, timeoutMs?: number, fetchImpl?: typeof fetch}} options
   */
  constructor(options) {
    const token = typeof options.token === 'string' ? options.token.trim() : '';
    if (token.length === 0) throw new Error('a Wiki OAuth token is required');
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.webUrl = (options.webUrl ?? DEFAULT_WEB_URL).replace(/\/+$/, '');
    this.token = token;
    this.orgId = typeof options.orgId === 'string' ? options.orgId.trim() : '';
    this.timeoutMs = Number.isInteger(options.timeoutMs) ? options.timeoutMs : 30_000;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    if (typeof this.fetchImpl !== 'function') throw new Error('this runtime provides no fetch implementation');
  }

  /**
   * Request headers carrying the token and the organization identifier.
   * @returns {Record<string, string>} headers
   */
  headers() {
    return {
      authorization: `OAuth ${this.token}`,
      accept: 'application/json',
      'user-agent': 'dsh-yandex-wiki/0.2.2',
      ...(this.orgId.length === 0 ? {} : { 'x-org-id': this.orgId }),
    };
  }

  /**
   * Build an absolute request URL.
   * @param {string} path endpoint path starting with `/`
   * @param {Record<string, unknown>} [query] query parameters; undefined and null entries are skipped
   * @returns {string} absolute URL
   */
  url(path, query = {}) {
    const url = new URL(`${this.baseUrl}${path}`);
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue;
      url.searchParams.set(key, String(value));
    }
    return url.toString();
  }

  /**
   * Run one request and return the raw response.
   *
   * Downloads answer with bytes rather than JSON, so the wire layer stays
   * encoding-agnostic and callers decide whether to parse a document or keep a
   * file.
   * @param {string} method HTTP method
   * @param {string} path endpoint path
   * @param {{query?: Record<string, unknown>, body?: unknown, rawBody?: Uint8Array, signal?: AbortSignal, timeoutMs?: number}} [request] request parts
   * @returns {Promise<{status: number, headers: Headers, buffer: Uint8Array}>} response
   */
  async send(method, path, request = {}) {
    const url = this.url(path, request.query);
    const limit = Number.isInteger(request.timeoutMs) ? request.timeoutMs : this.timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('WIKI_TIMEOUT')), limit);
    const onAbort = () => controller.abort(request.signal?.reason);
    if (request.signal !== undefined) {
      if (request.signal.aborted) controller.abort(request.signal.reason);
      else request.signal.addEventListener('abort', onAbort, { once: true });
    }

    const headers = this.headers();
    const init = { method, headers, signal: controller.signal };
    if (request.rawBody !== undefined) {
      // The upload endpoint takes the file bytes themselves, not JSON.
      headers['content-type'] = 'application/octet-stream';
      init.body = request.rawBody;
    } else if (request.body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(request.body);
    }

    let response;
    try {
      response = await this.fetchImpl(url, init);
    } catch (cause) {
      if (controller.signal.aborted && request.signal?.aborted === true) throw cause;
      if (controller.signal.aborted) {
        throw new WikiApiError('WIKI_TIMEOUT', `The Wiki API did not answer within ${limit} ms`, {
          hint: 'Increase timeoutMs in the plugin configuration or retry.',
        });
      }
      throw new WikiApiError('WIKI_NETWORK', `Could not reach ${this.baseUrl}: ${messageOf(cause)}`, {
        hint: 'Check network access to api.wiki.yandex.net.',
      });
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', onAbort);
    }

    const buffer = new Uint8Array(await response.arrayBuffer());
    if (!response.ok) {
      const text = new TextDecoder().decode(buffer);
      throw failureOf(response.status, parseJson(text), text);
    }
    return { status: response.status, headers: response.headers, buffer };
  }

  /**
   * Run one request and return the parsed JSON body.
   * @param {string} method HTTP method
   * @param {string} path endpoint path
   * @param {{query?: Record<string, unknown>, body?: unknown, rawBody?: Uint8Array, signal?: AbortSignal, timeoutMs?: number}} [request] request parts
   * @returns {Promise<any>} parsed body
   */
  async request(method, path, request = {}) {
    const { buffer } = await this.send(method, path, request);
    if (buffer.byteLength === 0) return {};
    const payload = parseJson(new TextDecoder().decode(buffer));
    return payload ?? {};
  }

  /**
   * Read the current user; the cheapest way to prove the token works.
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<Record<string, any>>} user object
   */
  me(signal) {
    return this.request('GET', '/users/me', { signal });
  }

  /**
   * Search page text.
   * @param {{query: string, limit?: number, cursor?: number, orderBy?: string, type?: string, cluster?: string, showObsolete?: boolean}} options query
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<Record<string, any>>} `{results, next_cursor, prev_cursor}`
   */
  search(options, signal) {
    const body = {
      query: options.query,
      ...(options.limit === undefined ? {} : { limit: options.limit }),
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.orderBy === undefined ? {} : { order_by: options.orderBy }),
    };
    const filters = {
      ...(options.type === undefined ? {} : { type: options.type }),
      ...(options.cluster === undefined ? {} : { cluster: options.cluster }),
      ...(options.showObsolete === undefined ? {} : { show_obsolete: options.showObsolete }),
    };
    if (Object.keys(filters).length > 0) body.filters = filters;
    return this.request('POST', '/search', { body, signal });
  }

  /**
   * Read a page by slug, following the redirect a reserved slug names.
   * @param {string} slug page address
   * @param {string[]} fields extra response fields
   * @param {AbortSignal} [signal] cancellation
   * @param {number} [redirects] redirect hops already followed
   * @returns {Promise<Record<string, any>>} page object
   */
  async pageBySlug(slug, fields, signal, redirects = 0) {
    const normalized = normalizeSlug(slug);
    try {
      const payload = await this.request('GET', '/pages', {
        query: { slug: normalized, fields: fields.length === 0 ? undefined : fields.join(',') },
        signal,
      });
      return unwrapPage(payload);
    } catch (error) {
      const target = redirectTarget(error);
      if (target !== undefined && target !== normalized && redirects < 2) {
        return this.pageBySlug(target, fields, signal, redirects + 1);
      }
      throw error;
    }
  }

  /**
   * Read a page by id.
   * @param {number} pageId page id
   * @param {string[]} fields extra response fields
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<Record<string, any>>} page object
   */
  async pageById(pageId, fields, signal) {
    const payload = await this.request('GET', pagePath(pageId), {
      query: { fields: fields.length === 0 ? undefined : fields.join(',') },
      signal,
    });
    return unwrapPage(payload);
  }

  /**
   * Create a page.
   * @param {{slug: string, title: string, content?: string, accessType?: string, allStaffRole?: string}} body page body
   * @param {{fields?: string[], isSilent?: boolean}} [options] response and notification options
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<Record<string, any>>} created page
   */
  async createPage(body, options = {}, signal) {
    const payload = await this.request('POST', '/pages', {
      query: {
        fields: options.fields === undefined || options.fields.length === 0 ? undefined : options.fields.join(','),
        is_silent: options.isSilent === true ? 'true' : undefined,
      },
      body: {
        slug: normalizeSlug(body.slug),
        title: body.title,
        ...(body.content === undefined ? {} : { content: body.content }),
        ...(body.accessType === undefined
          ? {}
          : {
              access_policy: {
                access_type: body.accessType,
                ...(body.allStaffRole === undefined ? {} : { all_staff_role: body.allStaffRole }),
              },
            }),
      },
      signal,
    });
    return unwrapPage(payload);
  }

  /**
   * Replace a page title and content.
   * @param {number} pageId page id
   * @param {{title?: string, content?: string}} body fields to change
   * @param {{fields?: string[], isSilent?: boolean}} [options] response and notification options
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<Record<string, any>>} updated page
   */
  async updatePage(pageId, body, options = {}, signal) {
    const payload = await this.request('POST', pagePath(pageId), {
      query: {
        fields: options.fields === undefined || options.fields.length === 0 ? undefined : options.fields.join(','),
        is_silent: options.isSilent === true ? 'true' : undefined,
      },
      body,
      signal,
    });
    return unwrapPage(payload);
  }

  /**
   * Insert text at the top, at the bottom, or under an anchor.
   * @param {number} pageId page id
   * @param {{content: string, location?: 'top' | 'bottom', anchor?: string, anchorFallback?: boolean}} body insertion
   * @param {{fields?: string[], isSilent?: boolean}} [options] response and notification options
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<Record<string, any>>} updated page
   */
  async appendContent(pageId, body, options = {}, signal) {
    const insertion =
      body.anchor === undefined
        ? { body: { location: body.location ?? 'bottom' } }
        : { anchor: { name: body.anchor, fallback: body.anchorFallback === true } };
    const payload = await this.request('POST', pagePath(pageId, '/append-content'), {
      query: {
        fields: options.fields === undefined || options.fields.length === 0 ? undefined : options.fields.join(','),
        is_silent: options.isSilent === true ? 'true' : undefined,
      },
      body: { content: body.content, ...insertion },
      signal,
    });
    return unwrapPage(payload);
  }

  /**
   * List subpages of a page.
   *
   * The by-slug endpoint (`GET /pages/descendants?slug=…`) answers 404 for a
   * personal section root such as `users/ai`, while the by-id endpoint serves
   * it, so a slug is resolved to its id first and only the id endpoint is used.
   * @param {{slug?: string, pageId?: number, includeSelf?: boolean, pageSize?: number, cursor?: string, actuality?: string}} options query
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<{results: any[], nextCursor?: string}>} one page of subpages
   */
  async descendants(options, signal) {
    let pageId = options.pageId;
    if (pageId === undefined) {
      if (options.slug === undefined) throw new Error('pass slug or pageId');
      const page = await this.pageBySlug(options.slug, [], signal);
      if (!Number.isInteger(page?.id)) {
        throw new WikiApiError('WIKI_NOT_FOUND', `No page at ${normalizeSlug(options.slug)}`, {
          status: 404,
          hint: 'Check the address, or search for the page with wiki_search first.',
        });
      }
      pageId = page.id;
    }
    const payload = await this.request('GET', pagePath(pageId, '/descendants'), {
      query: {
        include_self: options.includeSelf === true ? 'true' : undefined,
        page_size: options.pageSize,
        cursor: options.cursor,
        actuality: options.actuality,
      },
      signal,
    });
    return listOf(payload);
  }

  /**
   * Delete a page.
   *
   * The API answers with a recovery token; the page stays restorable through
   * `POST /v1/recovery_tokens/{token}/recover` until the organization retention
   * window expires. Subpages are kept unless `recursive` is set.
   * @param {number} pageId page id
   * @param {{recursive?: boolean}} [options] deletion scope
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<{recoveryToken?: string}>} recovery token, when the API returned one
   */
  async deletePage(pageId, options = {}, signal) {
    const payload = await this.request('DELETE', pagePath(pageId), {
      query: { recursive: options.recursive === true ? 'true' : undefined },
      signal,
    });
    const token = payload !== null && typeof payload === 'object' ? payload.recovery_token : undefined;
    return typeof token === 'string' && token.length > 0 ? { recoveryToken: token } : {};
  }

  /**
   * Restore a page deleted earlier, by the recovery token its deletion returned.
   *
   * The token alone is not enough: the service also checks the caller's rights
   * (and, where the organization restricts top-level pages, that the parent
   * still accepts subpages).
   * @param {string} recoveryToken token from {@link deletePage}, a UUID
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<{id: number, slug: string, pagesCount: number}>} the restored page
   */
  async recoverPage(recoveryToken, signal) {
    const token = typeof recoveryToken === 'string' ? recoveryToken.trim() : '';
    if (!/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(token)) {
      throw new Error('recoveryToken must be the UUID returned by wiki_delete_page');
    }
    const payload = await this.request('POST', `/recovery_tokens/${encodeURIComponent(token)}/recover`, { signal });
    const id = payload !== null && typeof payload === 'object' ? payload.id : undefined;
    if (!Number.isInteger(id)) {
      throw new WikiApiError('WIKI_RECOVERY_FAILED', 'The recovery answer carries no page id', {
        hint: 'Retry the call; if it repeats, check the page in the Wiki interface.',
      });
    }
    return {
      id,
      slug: typeof payload.slug === 'string' ? payload.slug : '',
      pagesCount: Number.isInteger(payload.pages_count) ? payload.pages_count : 1,
    };
  }

  /**
   * Start an asynchronous move of one page and its subpages to a new slug.
   * The returned operation must be polled with {@link moveOperationStatus}.
   * @param {string} source current page slug
   * @param {string} target new page slug
   * @param {{dryRun?: boolean, copyInheritedAccess?: boolean}} [options] move options
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<Record<string, any>>} operation identity and status URL
   */
  movePage(source, target, options = {}, signal) {
    return this.request('POST', '/pages/move', {
      query: { dry_run: options.dryRun === true ? 'true' : undefined },
      body: {
        operations: [{ source: normalizeSlug(source), target: normalizeSlug(target) }],
        ...(options.copyInheritedAccess === undefined
          ? {}
          : { copy_inherited_access: options.copyInheritedAccess }),
      },
      signal,
    });
  }

  /**
   * Read the status of an asynchronous move started by {@link movePage}.
   * @param {string} taskId operation id from the move response
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<Record<string, any>>} status, progress and result
   */
  moveOperationStatus(taskId, signal) {
    const id = typeof taskId === 'string' ? taskId.trim() : '';
    if (id.length === 0) throw new Error('move operation id is required');
    return this.request('GET', `/operations/move/${encodeURIComponent(id)}`, { signal });
  }

  /**
   * Open an upload session for one file.
   * The session is created before any bytes travel, because the API records the
   * file name and the exact byte size it will accept.
   * @param {string} fileName name the attachment will carry
   * @param {number} fileSize size in bytes
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<{sessionId: string, status?: string, storageType?: string}>} session
   */
  async createUploadSession(fileName, fileSize, signal) {
    const payload = await this.request('POST', '/upload_sessions', {
      body: { file_name: fileName, file_size: fileSize },
      signal,
    });
    const sessionId = payload !== null && typeof payload === 'object' ? payload.session_id : undefined;
    if (typeof sessionId !== 'string' || sessionId.length === 0) {
      throw new WikiApiError('WIKI_UPLOAD_FAILED', 'The upload session was created without a session_id', {
        hint: 'Retry the upload; if it repeats, check the API access settings of the organization.',
      });
    }
    return {
      sessionId,
      ...(typeof payload.status === 'string' ? { status: payload.status } : {}),
      ...(typeof payload.storage_type === 'string' ? { storageType: payload.storage_type } : {}),
    };
  }

  /**
   * Send one part of the file bytes.
   * A file whose bytes fit one part is uploaded whole as part `1`; the service
   * refuses a part whose total size does not match the declared session size.
   * @param {string} sessionId upload session id
   * @param {Uint8Array} data part bytes
   * @param {number} [partNumber] part number starting at 1
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<Record<string, any>>} session state
   */
  uploadPart(sessionId, data, partNumber = 1, signal) {
    return this.request('PUT', `/upload_sessions/${encodeURIComponent(sessionId)}/upload_part`, {
      query: { part_number: partNumber },
      rawBody: data,
      // Bytes crawl where JSON flies: give one upload part its own budget.
      timeoutMs: Math.max(this.timeoutMs, 300_000),
      signal,
    });
  }

  /**
   * Close an upload session, making the bytes attachable.
   * @param {string} sessionId upload session id
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<Record<string, any>>} session state
   */
  finishUploadSession(sessionId, signal) {
    return this.request('POST', `/upload_sessions/${encodeURIComponent(sessionId)}/finish`, { signal });
  }

  /**
   * Attach finished upload sessions to a page.
   * @param {number} pageId page id
   * @param {string[]} sessionIds finished upload session ids
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<{results: any[], nextCursor?: string}>} created attachments
   */
  async attachUploads(pageId, sessionIds, signal) {
    const payload = await this.request('POST', pagePath(pageId, '/attachments'), {
      body: { upload_sessions: sessionIds },
      signal,
    });
    return listOf(payload);
  }

  /**
   * Download one attachment's bytes.
   * @param {number} pageId page id
   * @param {number} fileId attachment id from the attachments list
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<Uint8Array>} file bytes
   */
  async downloadAttachment(pageId, fileId, signal) {
    if (!Number.isInteger(fileId) || fileId <= 0) throw new Error('fileId must be a positive integer attachment id');
    const { buffer } = await this.send('GET', pagePath(pageId, `/attachments/${fileId}/download`), {
      // A download may run longer than a JSON call.
      timeoutMs: Math.max(this.timeoutMs, 300_000),
      signal,
    });
    return buffer;
  }

  /**
   * Detach a file from a page.
   * Only the uploader or a user who manages the page access can remove it.
   * @param {number} pageId page id
   * @param {number} fileId attachment id from the attachments list
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<void>} resolves once the API answered 204
   */
  async deleteAttachment(pageId, fileId, signal) {
    if (!Number.isInteger(fileId) || fileId <= 0) throw new Error('fileId must be a positive integer attachment id');
    await this.request('DELETE', pagePath(pageId, `/attachments/${fileId}`), { signal });
  }

  /**
   * List page comments.
   * @param {number} pageId page id
   * @param {{pageSize?: number, cursor?: string}} [options] paging
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<{results: any[], nextCursor?: string}>} one page of comments
   */
  async comments(pageId, options = {}, signal) {
    const payload = await this.request('GET', pagePath(pageId, '/comments'), {
      query: { page_size: options.pageSize, cursor: options.cursor },
      signal,
    });
    return listOf(payload);
  }

  /**
   * Add a comment, optionally as a reply in a thread.
   * @param {number} pageId page id
   * @param {{body: string, parentId?: number, threadId?: number}} comment comment body
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<Record<string, any>>} created comment
   */
  createComment(pageId, comment, signal) {
    return this.request('POST', pagePath(pageId, '/comments'), {
      body: {
        body: comment.body,
        ...(comment.parentId === undefined ? {} : { parent_id: comment.parentId }),
        ...(comment.threadId === undefined ? {} : { thread_id: comment.threadId }),
      },
      signal,
    });
  }

  /**
   * List files attached to a page.
   * @param {number} pageId page id
   * @param {{pageSize?: number, cursor?: string, orderBy?: string, orderDirection?: string}} [options] paging and order
   * @param {AbortSignal} [signal] cancellation
   * @returns {Promise<{results: any[], nextCursor?: string}>} one page of attachments
   */
  async attachments(pageId, options = {}, signal) {
    const payload = await this.request('GET', pagePath(pageId, '/attachments'), {
      query: {
        page_size: options.pageSize,
        cursor: options.cursor,
        order_by: options.orderBy,
        order_direction: options.orderDirection,
      },
      signal,
    });
    return listOf(payload);
  }
}

/**
 * Normalize a list response into `{results, nextCursor}`.
 * @param {unknown} payload parsed body
 * @returns {{results: any[], nextCursor?: string}} list
 */
export function listOf(payload) {
  if (Array.isArray(payload)) return { results: payload };
  if (payload === null || typeof payload !== 'object') return { results: [] };
  const record = /** @type {Record<string, any>} */ (payload);
  const results = Array.isArray(record.results) ? record.results : Array.isArray(record.items) ? record.items : [];
  return {
    results,
    ...(typeof record.next_cursor === 'string' && record.next_cursor.length > 0 ? { nextCursor: record.next_cursor } : {}),
  };
}

/**
 * Parse a response body as JSON without throwing.
 * @param {string} text raw body
 * @returns {any} parsed JSON, or undefined
 */
function parseJson(text) {
  if (typeof text !== 'string' || text.trim().length === 0) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Read an error message from an unknown thrown value.
 * @param {unknown} cause thrown value
 * @returns {string} message
 */
function messageOf(cause) {
  if (cause instanceof Error) return cause.message;
  return String(cause);
}

/**
 * Build the error for one failed HTTP response.
 * @param {number} status HTTP status
 * @param {any} payload parsed body
 * @param {string} text raw body
 * @returns {WikiApiError} error
 */
function failureOf(status, payload, text) {
  const code = typeof payload?.error_code === 'string' && payload.error_code.length > 0 ? payload.error_code : `HTTP_${status}`;
  const message = typeof payload?.debug_message === 'string' && payload.debug_message.length > 0
    ? payload.debug_message
    : text.trim().slice(0, 400) || `HTTP ${status}`;
  const details = payload?.details;
  const hint = hintOf(status, code);
  const statusCode = status === 401 ? 'WIKI_UNAUTHORIZED' : status === 403 ? 'WIKI_FORBIDDEN' : code;
  return new WikiApiError(statusCode, message, { status, details, hint });
}

/**
 * Explain one failure status to the model and to the wizard.
 * @param {number} status HTTP status
 * @param {string} code API error code
 * @returns {string} hint
 */
function hintOf(status, code) {
  if (status === 401) {
    return (
      'The OAuth token is missing, expired, or revoked. Issue a new token from oauth.yandex.ru ' +
      'and save it in Settings → Plugins → Yandex Wiki. A wiki administrator may also have disabled API access.'
    );
  }
  if (status === 403) {
    return (
      'The token works, but this user has no rights for the requested page or action in Wiki. ' +
      'A write attempted right after creating a page can answer 403 while access is still being applied: retry once, ' +
      'and if it persists ask the page author for rights.'
    );
  }
  if (status === 404) return 'The page or resource does not exist, or this user cannot see it.';
  if (status === 429) return 'The Wiki API rate limit was hit; retry after a pause.';
  if (status >= 500) return 'The Wiki API failed on its side; retry later.';
  if (code === 'VALIDATION_ERROR') return 'The request body or query failed validation; the details field names the rejected field.';
  return 'Check the request arguments and the plugin configuration.';
}
