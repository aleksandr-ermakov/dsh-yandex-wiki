import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_BASE_URL,
  DEFAULT_MAX_CONTENT_CHARS,
  DEFAULT_PAGE_SIZE,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_TOKEN_ENV,
  authorizeUrl,
  readValue,
  resolveBaseUrl,
  resolveClientId,
  resolveConfig,
  resolveOrgId,
} from '../lib/config.js';

test('defaults are applied to an empty configuration', () => {
  const config = resolveConfig({});
  assert.equal(config.tokenEnv, DEFAULT_TOKEN_ENV);
  assert.equal(config.baseUrl, DEFAULT_BASE_URL);
  assert.equal(config.webUrl, 'https://wiki.yandex.ru');
  assert.equal(config.clientId, '');
  assert.equal(config.orgId, '');
  assert.equal(config.timeoutMs, DEFAULT_TIMEOUT_MS);
  assert.equal(config.pageSize, DEFAULT_PAGE_SIZE);
  assert.equal(config.maxContentChars, DEFAULT_MAX_CONTENT_CHARS);
});

test('blank values fall back to defaults', () => {
  const config = resolveConfig({ tokenEnv: '  ', baseUrl: '', pageSize: '', clientId: ' ', orgId: '' });
  assert.equal(config.tokenEnv, DEFAULT_TOKEN_ENV);
  assert.equal(config.baseUrl, DEFAULT_BASE_URL);
  assert.equal(config.pageSize, DEFAULT_PAGE_SIZE);
  assert.equal(config.clientId, '');
  assert.equal(config.orgId, '');
});

test('a volatile field is read through get()', () => {
  const config = resolveConfig({
    clientId: { get: () => 'abc123' },
    orgId: { get: () => ' 1234567890 ' },
    pageSize: { get: () => 7 },
  });
  assert.equal(config.clientId, 'abc123');
  assert.equal(config.orgId, '1234567890');
  assert.equal(config.pageSize, 7);
});

test('readValue unwraps a volatile reference', () => {
  assert.equal(readValue({ get: () => 'value' }), 'value');
  assert.equal(readValue('plain'), 'plain');
  assert.equal(readValue(undefined), undefined);
});

test('a trailing slash is removed from the base URL', () => {
  assert.equal(resolveBaseUrl('https://api.wiki.yandex.net/v1/'), 'https://api.wiki.yandex.net/v1');
});

test('a non-URL base is rejected', () => {
  assert.throws(() => resolveBaseUrl('api.wiki.yandex.net'), /absolute http\(s\) URL/);
  assert.throws(() => resolveBaseUrl('ftp://example.test/v1'), /http or https/);
  assert.throws(() => resolveBaseUrl('https://user:pass@example.test/v1'), /must not carry credentials/);
});

test('an invalid credential reference is rejected', () => {
  assert.throws(() => resolveConfig({ tokenEnv: '9BAD' }), /tokenEnv must be a credential reference/);
  assert.throws(() => resolveConfig({ tokenEnv: 'HAS-DASH' }), /tokenEnv must be a credential reference/);
});

test('the organization id is optional and validated', () => {
  assert.equal(resolveOrgId(''), '');
  assert.equal(resolveOrgId(undefined), '');
  assert.equal(resolveOrgId(' 1234567890 '), '1234567890');
  assert.equal(resolveOrgId('org.example-1'), 'org.example-1');
  assert.throws(() => resolveOrgId('has space'), /orgId must be the organization identifier/);
  assert.throws(() => resolveConfig({ orgId: 'плохо' }), /orgId must be the organization identifier/);
});

test('the OAuth client id is optional and validated', () => {
  assert.equal(resolveClientId(''), '');
  assert.equal(resolveClientId(' abcdef0123456789 '), 'abcdef0123456789');
  assert.throws(() => resolveClientId('a b'), /clientId must be the OAuth application identifier/);
});

test('the authorize link follows the implicit flow', () => {
  assert.equal(authorizeUrl(''), '');
  assert.equal(
    authorizeUrl('abcdef0123456789'),
    'https://oauth.yandex.ru/authorize?response_type=token&client_id=abcdef0123456789',
  );
});

test('bounded integers reject out-of-range values', () => {
  assert.throws(() => resolveConfig({ pageSize: 0 }), /pageSize must be an integer from 1 to 50/);
  assert.throws(() => resolveConfig({ pageSize: 51 }), /pageSize must be an integer from 1 to 50/);
  assert.throws(() => resolveConfig({ timeoutMs: 10 }), /timeoutMs must be an integer from 1000 to 120000/);
  assert.throws(() => resolveConfig({ maxContentChars: 10 }), /maxContentChars must be an integer/);
});
