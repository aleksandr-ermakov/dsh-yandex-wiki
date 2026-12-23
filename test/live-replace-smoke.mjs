/**
 * Manual live smoke test for page replacement and undo:
 * create an original and a neighbouring replacement page, upload an image to
 * the replacement, delete the original, move the replacement to the original
 * slug, then undo: move the replacement back, restore the original by its
 * recovery token, check both pages, and clean everything up.
 *
 * Writes only inside the personal section under unique slugs, and deletes every
 * test page at the end, including after a failure. Credentials are read from
 * the profile credential store and never printed.
 *
 * Run: node test/live-replace-smoke.mjs
 */

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { registerTools } from '../lib/tools.js';
import { WikiClient } from '../lib/wiki-client.js';

const home = process.env.DSH_HOME ?? join(homedir(), '.dsh');
const token = (/YANDEX_WIKI_TOKEN:\s*(\S+)/.exec(readFileSync(join(home, '.credentials.yaml'), 'utf8')) ?? [])[1];
if (typeof token !== 'string' || token.length < 20) {
  console.error('YANDEX_WIKI_TOKEN is not stored in the profile credential store');
  process.exit(1);
}

const orgId = process.env.WIKI_ORG_ID ?? '1114';
const api = new WikiClient({ token, orgId });
const me = await api.me();
const section = typeof me.home_cluster === 'string' && me.home_cluster.length > 0 ? me.home_cluster : `users/${me.username}`;

const tools = new Map();
const ctx = {
  tools: { register: (definition) => { tools.set(definition.name, definition); return () => {}; } },
  systemPrompt: { section: () => () => {} },
  skills: { register: () => () => {} },
  get: () => undefined,
};

registerTools(ctx, {
  settings: {
    tokenEnv: 'YANDEX_WIKI_TOKEN',
    baseUrl: 'https://api.wiki.yandex.net/v1',
    timeoutMs: 30_000,
    pageSize: 20,
    maxContentChars: 20_000,
    maxUploadBytes: 50 * 1024 * 1024,
    maxDownloadBytes: 50 * 1024 * 1024,
  },
  live: {
    orgId: () => orgId,
    clientId: () => '',
    articlePrompt: () => '',
    webUrl: () => 'https://wiki.yandex.ru',
    authorizeUrl: () => '',
  },
  resolveToken: async () => token,
  describeToken: async () => ({ reference: 'YANDEX_WIKI_TOKEN', configured: true, source: 'file' }),
  schemaState: { present: true },
});

const exec = () => ({ signal: new AbortController().signal });
const call = async (name, args) => {
  const tool = tools.get(name);
  if (tool === undefined) throw new Error(`tool ${name} is not registered`);
  return tool.execute(args, exec());
};

const stamp = Date.now();
const originalSlug = `${section}/dsh-replace-smoke-${stamp}`;
const draftSlug = `${originalSlug}-new`;
const originalMarker = `Markdown-оригинал ${stamp}`;
const replacementMarker = `Markdown-замена ${stamp}`;
const attachmentName = 'smoke-icon.svg';
const iconPath = fileURLToPath(new URL('../img/SVG/dsh-yandex-wiki-logo.svg', import.meta.url));
const originalContent = `# Оригинал\n\n${originalMarker}\n`;
const previewContent = `# Замена\n\n${replacementMarker}\n\n![](/${draftSlug}/.files/${attachmentName})\n`;
const finalContent = `# Замена\n\n${replacementMarker}\n\n![](/${originalSlug}/.files/${attachmentName})\n`;

let originalId;
let replacementId;
let recoveryToken;
let originalRestored = false;

const pageExists = async (pageId) => {
  try {
    await call('wiki_get_page', { pageId, includeContent: false });
    return true;
  } catch (error) {
    if (/Code: WIKI_NOT_FOUND|Code: NOT_FOUND|404/.test(String(error))) return false;
    throw error;
  }
};

try {
  const original = await call('wiki_create_page', {
    slug: originalSlug,
    title: `Проверка замещения — оригинал ${stamp}`,
    content: originalContent,
  });
  originalId = original.id;
  console.log('1. original      :', originalId, originalSlug);

  const replacement = await call('wiki_create_page', {
    slug: draftSlug,
    title: `Проверка замещения — новый вариант ${stamp}`,
    content: previewContent,
  });
  replacementId = replacement.id;
  console.log('2. replacement   :', replacementId, draftSlug);

  const upload = await call('wiki_upload_attachment', {
    slug: draftSlug,
    path: iconPath,
    name: attachmentName,
  });
  console.log('3. attachment    :', upload.name, 'id', upload.id);

  const previewAttachments = await call('wiki_list_attachments', { slug: draftSlug, pageSize: 100 });
  if (!previewAttachments.text.includes(attachmentName)) throw new Error('the replacement preview has no uploaded image');

  const deleted = await call('wiki_delete_page', { pageId: originalId });
  recoveryToken = deleted.recoveryToken;
  if (typeof recoveryToken !== 'string') throw new Error('delete returned no recovery token');
  console.log('4. deleted       :', deleted.text.split('\n')[0]);

  const dryRun = await call('wiki_move_page', { source: draftSlug, target: originalSlug, dryRun: true });
  console.log('5. move dry-run  :', dryRun.status, '|', dryRun.text);

  const moved = await call('wiki_move_page', { source: draftSlug, target: originalSlug });
  console.log('6. moved         :', moved.status, '| pages:', moved.pageCount ?? '—');

  let atOriginal = await call('wiki_get_page', { slug: originalSlug });
  if (atOriginal.id !== replacementId) throw new Error('the original slug does not point at the replacement');
  if (!atOriginal.text.includes(replacementMarker)) throw new Error('the replacement content is missing at the original slug');
  console.log('7. read at slug  : id', atOriginal.id, '| type:', /^Type: (.*)$/m.exec(atOriginal.text)?.[1] ?? '?');

  await call('wiki_update_page', { slug: originalSlug, content: finalContent, silent: true });
  const finalAttachments = await call('wiki_list_attachments', { slug: originalSlug, pageSize: 100 });
  if (!finalAttachments.text.includes(attachmentName)) throw new Error('the moved replacement lost its attachment');
  const finalPage = await call('wiki_get_page', { slug: originalSlug });
  if (!finalPage.text.includes(`/${originalSlug}/.files/${attachmentName}`)) throw new Error('the final links were not retargeted');
  console.log('8. final content : updated and verified');

  // --- undo: put the replacement back, then recover the original ---
  const movedBack = await call('wiki_move_page', { source: originalSlug, target: draftSlug });
  console.log('9. moved back    :', movedBack.status, '| pages:', movedBack.pageCount ?? '—');

  await call('wiki_update_page', { slug: draftSlug, content: previewContent, silent: true });
  const draftAgain = await call('wiki_get_page', { slug: draftSlug });
  if (draftAgain.id !== replacementId) throw new Error('undo did not return the replacement to its draft slug');
  if (!draftAgain.text.includes(`/${draftSlug}/.files/${attachmentName}`)) throw new Error('undo did not restore the draft links');

  const recovered = await call('wiki_recover_page', { recoveryToken });
  originalRestored = true;
  console.log('10. recovered    :', recovered.text.split('\n')[0], '| pages:', recovered.pagesCount);

  const restored = await call('wiki_get_page', { slug: originalSlug });
  if (restored.id !== originalId) throw new Error('the recovered page has an unexpected id');
  if (!restored.text.includes(originalMarker)) throw new Error('the recovered page lost its original content');
  const restoredType = /^Type: (.*)$/m.exec(restored.text)?.[1];
  if (restoredType !== 'wysiwyg') throw new Error(`expected the smoke original to be wysiwyg, got ${restoredType}`);
  console.log('11. undo checked : original restored at', originalSlug, '| replacement kept at', draftSlug);
} catch (error) {
  console.error('live replace smoke failed:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  for (const [label, id] of [['replacement', replacementId], ['original', originalId]]) {
    if (id === undefined) continue;
    try {
      if (await pageExists(id)) {
        const removed = await call('wiki_delete_page', { pageId: id, recursive: true });
        console.log(`cleanup (${label}):`, removed.text.split('\n')[0]);
      } else {
        console.log(`cleanup (${label}): already gone`);
      }
    } catch (error) {
      console.error(`cleanup failed: ${label} ${id} may still exist —`, error instanceof Error ? error.message : String(error));
    }
  }
  if (
    recoveryToken !== undefined &&
    originalId !== undefined &&
    !originalRestored &&
    !(await pageExists(originalId).catch(() => true))
  ) {
    try {
      const recovered = await call('wiki_recover_page', { recoveryToken });
      console.log('cleanup: recovered original before deletion —', recovered.id);
      const removed = await call('wiki_delete_page', { pageId: recovered.id, recursive: true });
      console.log('cleanup (recovered original):', removed.text.split('\n')[0]);
    } catch (error) {
      console.error('cleanup recovery failed:', error instanceof Error ? error.message : String(error));
    }
  }
}
