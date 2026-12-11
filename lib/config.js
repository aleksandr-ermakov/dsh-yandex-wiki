/**
 * Plugin configuration defaults and validation.
 *
 * Secrets never live here: `tokenEnv` names a credential reference that is
 * resolved through the profile credential store on every operation. `clientId`
 * and `orgId` are not secrets — they are written by the authorization wizard and
 * stay in the plugin configuration.
 */

/** Credential reference used when the configuration names none. */
export const DEFAULT_TOKEN_ENV = 'YANDEX_WIKI_TOKEN';

/** Default Wiki Public API base URL. */
export const DEFAULT_BASE_URL = 'https://api.wiki.yandex.net/v1';

/** Default Wiki web origin, used for citation links. */
export const DEFAULT_WEB_URL = 'https://wiki.yandex.ru';

/** OAuth application page where the token is issued. */
export const OAUTH_AUTHORIZE_URL = 'https://oauth.yandex.ru/authorize';

/** Default per-request timeout. */
export const DEFAULT_TIMEOUT_MS = 30_000;

/** Default page size for list endpoints. */
export const DEFAULT_PAGE_SIZE = 20;

/** Largest page size the API accepts on list endpoints. */
export const MAX_PAGE_SIZE = 50;

/** Default content window returned by one page read. */
export const DEFAULT_MAX_CONTENT_CHARS = 20_000;

/** Default ceiling for one uploaded attachment, in bytes. */
export const DEFAULT_MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** Default ceiling for one downloaded attachment, in bytes. */
export const DEFAULT_MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;

/** Largest attachment the Wiki service accepts, in bytes. */
export const MAX_UPLOAD_BYTES_CEILING = 500 * 1024 * 1024;

const REFERENCE_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ORG_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const CLIENT_ID_PATTERN = /^[A-Za-z0-9._-]{4,128}$/;

/**
 * Read a value that may be a plain configuration value or a volatile
 * configuration reference (`config.field.get()`).
 * @param {unknown} value raw or referenced value
 * @returns {unknown} plain value
 */
export function readValue(value) {
  if (value !== null && typeof value === 'object' && typeof value.get === 'function') return value.get();
  return value;
}

/**
 * Read a trimmed string field, falling back to the default when absent or blank.
 * @param {unknown} value raw configuration value
 * @param {string} fallback default
 * @returns {string} trimmed value
 */
function text(value, fallback) {
  const plain = readValue(value);
  if (typeof plain !== 'string') return fallback;
  const trimmed = plain.trim();
  return trimmed.length === 0 ? fallback : trimmed;
}

/**
 * Read an optional trimmed string field; a blank value becomes an empty string.
 * @param {unknown} value raw configuration value
 * @returns {string} trimmed value or an empty string
 */
export function optionalText(value) {
  const plain = readValue(value);
  return typeof plain === 'string' ? plain.trim() : '';
}

/**
 * Validate and normalize one OAuth application id. An empty value is allowed:
 * the token can also be issued from a link the user builds by hand.
 * @param {unknown} value raw value
 * @returns {string} trimmed client id or an empty string
 */
export function resolveClientId(value) {
  const clientId = optionalText(value);
  if (clientId.length === 0) return '';
  if (!CLIENT_ID_PATTERN.test(clientId)) {
    throw new Error('dsh-plugin-yandex-wiki: clientId must be the OAuth application identifier from oauth.yandex.ru');
  }
  return clientId;
}

/**
 * Validate and normalize the organization identifier sent as `X-Org-Id`.
 * An empty value is allowed: requests then carry no organization header.
 * @param {unknown} value raw value
 * @returns {string} trimmed organization id or an empty string
 */
export function resolveOrgId(value) {
  const orgId = optionalText(value);
  if (orgId.length === 0) return '';
  if (!ORG_ID_PATTERN.test(orgId)) {
    throw new Error('dsh-plugin-yandex-wiki: orgId must be the organization identifier from Tracker → Administration → Organizations');
  }
  return orgId;
}

/**
 * Validate the API base URL.
 * @param {unknown} value raw value
 * @returns {string} normalized base URL without a trailing slash
 */
export function resolveBaseUrl(value) {
  const baseUrl = text(value, DEFAULT_BASE_URL).replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error('dsh-plugin-yandex-wiki: baseUrl must be an absolute http(s) URL');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('dsh-plugin-yandex-wiki: baseUrl must use http or https');
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new Error('dsh-plugin-yandex-wiki: baseUrl must not carry credentials');
  }
  return baseUrl;
}

/**
 * Validate the Wiki web origin used for citation links.
 * @param {unknown} value raw value
 * @returns {string} normalized origin without a trailing slash
 */
export function resolveWebUrl(value) {
  const webUrl = text(value, DEFAULT_WEB_URL).replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(webUrl);
  } catch {
    throw new Error('dsh-plugin-yandex-wiki: webUrl must be an absolute http(s) URL');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('dsh-plugin-yandex-wiki: webUrl must use http or https');
  }
  return webUrl;
}

/**
 * Read one bounded integer field.
 * @param {unknown} value raw value
 * @param {number} fallback default
 * @param {number} minimum inclusive lower bound
 * @param {number} maximum inclusive upper bound
 * @param {string} field field name for the diagnostic
 * @returns {number} validated integer
 */
function integer(value, fallback, minimum, maximum, field) {
  const plain = readValue(value);
  if (plain === undefined || plain === null || plain === '') return fallback;
  const parsed = typeof plain === 'number' ? plain : Number(plain);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`dsh-plugin-yandex-wiki: ${field} must be an integer from ${minimum} to ${maximum}`);
  }
  return parsed;
}

/**
 * Validate and normalize one raw plugin row configuration.
 * @param {Record<string, unknown> | undefined} raw the row's `config`
 * @returns {{tokenEnv: string, baseUrl: string, webUrl: string, clientId: string, orgId: string, timeoutMs: number, pageSize: number, maxContentChars: number, maxUploadBytes: number, maxDownloadBytes: number}}
 */
export function resolveConfig(raw) {
  const source = raw ?? {};
  const tokenEnv = text(source.tokenEnv, DEFAULT_TOKEN_ENV);
  if (!REFERENCE_PATTERN.test(tokenEnv)) {
    throw new Error(
      'dsh-plugin-yandex-wiki: tokenEnv must be a credential reference name such as YANDEX_WIKI_TOKEN ' +
        '(letters, digits, underscore; cannot start with a digit)',
    );
  }

  return {
    tokenEnv,
    baseUrl: resolveBaseUrl(source.baseUrl),
    webUrl: resolveWebUrl(source.webUrl),
    clientId: resolveClientId(source.clientId),
    orgId: resolveOrgId(source.orgId),
    timeoutMs: integer(source.timeoutMs, DEFAULT_TIMEOUT_MS, 1_000, 120_000, 'timeoutMs'),
    pageSize: integer(source.pageSize, DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE, 'pageSize'),
    maxContentChars: integer(source.maxContentChars, DEFAULT_MAX_CONTENT_CHARS, 1_000, 200_000, 'maxContentChars'),
    maxUploadBytes: integer(source.maxUploadBytes, DEFAULT_MAX_UPLOAD_BYTES, 1_024, MAX_UPLOAD_BYTES_CEILING, 'maxUploadBytes'),
    maxDownloadBytes: integer(source.maxDownloadBytes, DEFAULT_MAX_DOWNLOAD_BYTES, 1_024, MAX_UPLOAD_BYTES_CEILING, 'maxDownloadBytes'),
  };
}

/**
 * Build the OAuth authorize link that shows the token on the page.
 * Yandex OAuth answers `response_type=token` by printing the token, so the
 * wizard asks the user to copy it back — there is no server-side code exchange.
 * @param {string} clientId application identifier
 * @returns {string} authorize URL, or an empty string without a client id
 */
export function authorizeUrl(clientId) {
  const client = resolveClientId(clientId);
  if (client.length === 0) return '';
  return `${OAUTH_AUTHORIZE_URL}?response_type=token&client_id=${encodeURIComponent(client)}`;
}
