/**
 * Manual live smoke test against a real Yandex Wiki organization.
 *
 * Read-only: it never creates, updates, or deletes anything, and it never
 * prints the token. It reads the stored token straight from the profile
 * credential store so it can exercise the client without the running app.
 *
 * Run: node test/live-smoke.mjs
 */

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { WikiClient } from '../lib/wiki-client.js';

const home = process.env.DSH_HOME ?? join(homedir(), '.dsh');
const raw = readFileSync(join(home, '.credentials.yaml'), 'utf8');
const token = (/YANDEX_WIKI_TOKEN:\s*(\S+)/.exec(raw) ?? [])[1];
if (typeof token !== 'string' || token.length < 20) {
  console.error('YANDEX_WIKI_TOKEN is not stored in the profile credential store');
  process.exit(1);
}

const api = new WikiClient({ token, orgId: process.env.WIKI_ORG_ID ?? '1114' });

const me = await api.me();
console.log('me:', me.username, '| org:', me.org?.dir_id, '| home:', me.home_cluster ?? '—');

const page = await api.pageBySlug('users/ai', ['content', 'attributes']);
console.log('page:', page.id, page.slug, '|', page.title, '|', page.page_type);

const personal = await api.descendants({ slug: 'users/ai', pageSize: 10 });
console.log('descendants of users/ai:', personal.results.length);

const redirected = await api.pageBySlug('users', []);
console.log('reserved slug users ->', redirected.slug, '| id', redirected.id);

const section = await api.descendants({ slug: 'users', pageSize: 3 });
console.log('descendants of users (followed redirect):', section.results.length);
for (const item of section.results) console.log(' -', item.slug, '| id', item.id);

const search = await api.search({ query: 'регламент', limit: 3 });
console.log('search «регламент»:', search.results?.length ?? 0, 'hit(s)');
for (const hit of search.results ?? []) console.log(' -', hit.slug, '|', hit.title);

console.log('live smoke: ok');
