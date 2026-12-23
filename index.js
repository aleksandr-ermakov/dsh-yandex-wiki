/**
 * dsh-yandex-wiki: a Yandex Wiki connector for DeepSeek Harness.
 *
 * The Host half registers the Wiki tools and the companion skills and reads the
 * OAuth token from the profile credential store on every operation. The Client
 * half (client.js) renders the authorization wizard in Settings.
 */

import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';

import {
  DEFAULT_BASE_URL,
  DEFAULT_MAX_CONTENT_CHARS,
  DEFAULT_MAX_DOWNLOAD_BYTES,
  DEFAULT_MAX_UPLOAD_BYTES,
  DEFAULT_PAGE_SIZE,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_TOKEN_ENV,
  DEFAULT_WEB_URL,
  MAX_UPLOAD_BYTES_CEILING,
  authorizeUrl,
  optionalText,
  resolveConfig,
} from './lib/config.js';
import { registerSkills } from './lib/skills.js';
import { registerTools } from './lib/tools.js';

let schemaLoadError = 'not attempted';

/**
 * Candidate anchors whose `node_modules` may hold `@deepseek-ai/schemastery`.
 * The profile normally has it as a dependency of another plugin, and the
 * packaged installation always ships it.
 * @returns {string[]} existing package.json paths
 */
function schemaAnchors() {
  const anchors = [];
  const add = (path) => {
    if (path !== undefined && existsSync(path)) anchors.push(path);
  };
  add(process.env.DSH_PROFILE_DIR === undefined ? undefined : join(process.env.DSH_PROFILE_DIR, 'package.json'));
  add(process.env.DSH_INSTALL_DIR === undefined ? undefined : join(process.env.DSH_INSTALL_DIR, 'package.json'));
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh');
  const profiles = join(home, 'profiles');
  try {
    for (const name of readdirSync(profiles)) add(join(profiles, name, 'package.json'));
  } catch {
    // No profiles directory.
  }
  if (typeof process.resourcesPath === 'string') {
    add(join(process.resourcesPath, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'));
  }
  return anchors;
}

/**
 * Load the schema builder from the running Harness installation or profile.
 *
 * A locally linked checkout does not have its own `node_modules`, so a static
 * import of `@deepseek-ai/schemastery` would fail there. Resolving it through
 * an installed anchor keeps one package working both ways.
 * @returns {any | undefined} schemastery, or undefined when it cannot be found
 */
function loadSchemastery() {
  for (const anchor of schemaAnchors()) {
    try {
      const loaded = createRequire(anchor)('@deepseek-ai/schemastery');
      schemaLoadError = undefined;
      return loaded;
    } catch (cause) {
      schemaLoadError = `${anchor}: ${cause instanceof Error ? cause.message : String(cause)}`;
    }
  }
  try {
    const loaded = createRequire(import.meta.url)('@deepseek-ai/schemastery');
    schemaLoadError = undefined;
    return loaded;
  } catch (cause) {
    schemaLoadError = `${schemaLoadError}; local: ${cause instanceof Error ? cause.message : String(cause)}`;
    return undefined;
  }
}

const z = loadSchemastery();

/** Cordis plugin name used by loader diagnostics. */
export const name = 'dsh-yandex-wiki';

/** Services required before the plugin starts. */
export const inject = ['tools', 'systemPrompt', 'skills'];

/**
 * Editable settings. `clientId` and `orgId` are volatile: the authorization
 * wizard writes them through the settings service, and the tools read the
 * current value on every call instead of the value captured at activation.
 */
export const Config = z === undefined
  ? undefined
  : z.object({
      tokenEnv: z.string().default(DEFAULT_TOKEN_ENV),
      baseUrl: z.string().default(DEFAULT_BASE_URL),
      webUrl: z.string().default(DEFAULT_WEB_URL),
      clientId: z
        .string()
        .default('')
        .description('OAuth application id from oauth.yandex.ru, used to build the authorize link.')
        .volatile(),
      orgId: z
        .string()
        .default('')
        .description('Organization identifier sent as X-Org-Id (Tracker → Administration → Organizations).')
        .volatile(),
      timeoutMs: z.number().min(1_000).max(120_000).default(DEFAULT_TIMEOUT_MS),
      pageSize: z.number().min(1).max(50).default(DEFAULT_PAGE_SIZE),
      maxContentChars: z.number().min(1_000).max(200_000).default(DEFAULT_MAX_CONTENT_CHARS),
      maxUploadBytes: z
        .number()
        .min(1_024)
        .max(MAX_UPLOAD_BYTES_CEILING)
        .default(DEFAULT_MAX_UPLOAD_BYTES)
        .description('Ceiling for one uploaded attachment, in bytes. The Wiki service accepts up to 500 MiB.'),
      maxDownloadBytes: z
        .number()
        .min(1_024)
        .max(MAX_UPLOAD_BYTES_CEILING)
        .default(DEFAULT_MAX_DOWNLOAD_BYTES)
        .description('Ceiling for one downloaded attachment, in bytes; it bounds how much memory one call may hold.'),
      articlePrompt: z
        .string()
        .default('')
        .description(
          'User instructions for writing and editing Yandex Wiki articles. The agent reads them through wiki_article_guidelines, so they cost no context until then.',
        )
        .volatile(),
    });

/** The model-facing guidance registered with the system prompt. */
const GUIDANCE =
  'Use wiki_search to find pages by text, wiki_get_page to read a page by slug or numeric id, and wiki_list_descendants to walk the page tree. ' +
  'Use wiki_create_page, wiki_update_page, and wiki_append_content to write: wiki_update_page replaces the whole body, so read the page first and prefer wiki_append_content for a fragment. ' +
  'Use wiki_move_page to move or rename a page with its subpages once the target slug is free. ' +
  'Use wiki_list_comments and wiki_add_comment for discussions, wiki_list_attachments to see files, and wiki_upload_attachment to attach a local file to a page. ' +
  'Before creating a page or substantially rewriting one, call wiki_article_guidelines and follow the user instructions it returns. ' +
  'Cite a page as a markdown link to its wiki.yandex.ru URL. Call wiki_status when a call reports a missing or rejected token.';

/**
 * Register the Yandex Wiki tools, skills, and prompt section.
 * @param {object} ctx plugin context
 * @param {Record<string, unknown>} [config] the plugin row configuration
 * @returns {void}
 */
export function apply(ctx, config) {
  const settings = resolveConfig(config);
  const reference = settings.tokenEnv;

  /**
   * Resolve the credential service on demand. A plugin row can mount before the
   * credential provider does, so the service is looked up per call instead of
   * being captured once during apply: a captured `undefined` would silently
   * disable the stored token for the whole lifetime of this row.
   * @returns {any | undefined} the credentials service, when this profile has one
   */
  const credentialService = () => {
    try {
      return ctx.get('credentials');
    } catch {
      return undefined;
    }
  };

  /**
   * Read a live configuration field: a volatile field exposes `get()`.
   * @param {string} field field name on the row configuration
   * @returns {string} trimmed current value, or an empty string
   */
  const liveText = (field) => {
    const holder = config?.[field];
    if (holder !== null && typeof holder === 'object' && typeof holder.get === 'function') {
      try {
        return optionalText(holder.get());
      } catch {
        return '';
      }
    }
    return optionalText(holder);
  };

  const live = {
    orgId: () => liveText('orgId'),
    clientId: () => liveText('clientId'),
    // Kept out of the system prompt on purpose: the agent reads it on demand
    // through wiki_article_guidelines, so an empty or long prompt costs nothing.
    articlePrompt: () => liveText('articlePrompt'),
    webUrl: () => settings.webUrl,
    authorizeUrl: () => {
      const clientId = liveText('clientId');
      if (clientId.length === 0) return '';
      try {
        return authorizeUrl(clientId);
      } catch {
        return '';
      }
    },
  };

  /**
   * Resolve the current OAuth token. The credential store layers the profile
   * store over environment fallbacks; the environment read here keeps the
   * plugin usable in a composition without the credentials service.
   * @returns {Promise<string | undefined>} token, or undefined while unconfigured
   */
  const resolveToken = async () => {
    const credentials = credentialService();
    if (credentials !== undefined) {
      try {
        const hit = await credentials.resolve(reference);
        if (typeof hit?.value === 'string' && hit.value.length > 0) return hit.value.trim();
      } catch {
        // Fall through to the environment.
      }
    }
    const fromEnvironment = process.env[reference];
    return typeof fromEnvironment === 'string' && fromEnvironment.trim().length > 0 ? fromEnvironment.trim() : undefined;
  };

  /**
   * Describe the stored token without exposing its value.
   * @returns {Promise<{reference: string, configured: boolean, source?: string, writable?: boolean, masked?: string}>} description
   */
  const describeToken = async () => {
    const credentials = credentialService();
    if (credentials === undefined) {
      const present = typeof process.env[reference] === 'string' && `${process.env[reference]}`.trim().length > 0;
      return { reference, configured: present, service: false, ...(present ? { source: 'environment' } : {}) };
    }
    try {
      const info = await credentials.describe(reference);
      return {
        reference,
        service: true,
        configured: info?.configured === true,
        ...(typeof info?.source === 'string' ? { source: info.source } : {}),
        ...(typeof info?.writable === 'boolean' ? { writable: info.writable } : {}),
        ...(typeof info?.masked === 'string' ? { masked: info.masked } : {}),
      };
    } catch {
      return { reference, configured: false, service: true };
    }
  };

  ctx.systemPrompt.section({ name: 'tool:yandex-wiki', order: 117, text: GUIDANCE });
  registerSkills(ctx);
  registerTools(ctx, {
    settings,
    live,
    resolveToken,
    describeToken,
    schemaState: {
      present: Config !== undefined,
      ...(schemaLoadError === undefined ? {} : { error: schemaLoadError }),
    },
  });
}
