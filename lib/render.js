/**
 * Rendering helpers: turn Wiki API objects into compact model-facing text.
 *
 * The model reads a headline, then one line per item; anything long enough to
 * flood the context (page content, comments, search snippets) is clipped here
 * with an explicit marker, so the caller can request the next window.
 */

import { pageUrl } from './wiki-client.js';

/**
 * Format an ISO timestamp as `YYYY-MM-DD HH:MM`.
 * @param {unknown} value ISO timestamp
 * @returns {string} formatted date, or an empty string
 */
export function formatDate(value) {
  if (typeof value !== 'string' || value.length === 0) return '';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  const pad = (input) => String(input).padStart(2, '0');
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())} ${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`;
}

/**
 * Collapse whitespace and clip one snippet.
 * @param {unknown} value raw text
 * @param {number} limit maximum characters
 * @returns {string} one-line snippet
 */
export function snippet(value, limit = 200) {
  if (typeof value !== 'string') return '';
  const flat = value.replace(/\s+/g, ' ').trim();
  if (flat.length <= limit) return flat;
  return `${flat.slice(0, limit).trimEnd()}…`;
}

/**
 * Join breadcrumb titles into a path line.
 * @param {unknown} breadcrumbs breadcrumb array
 * @returns {string} `A → B → C`, or an empty string
 */
export function breadcrumbText(breadcrumbs) {
  if (!Array.isArray(breadcrumbs)) return '';
  const titles = breadcrumbs
    .map((item) => (item !== null && typeof item === 'object' && typeof item.title === 'string' ? item.title.trim() : ''))
    .filter((title) => title.length > 0);
  return titles.join(' → ');
}

/**
 * Build the header lines of a page read.
 * @param {Record<string, any>} page page object
 * @param {{webUrl: string}} options rendering options
 * @returns {string[]} header lines
 */
export function pageHeader(page, options) {
  const slug = typeof page.slug === 'string' ? page.slug : '';
  const attributes = page.attributes !== null && typeof page.attributes === 'object' ? page.attributes : undefined;
  const breadcrumbs = breadcrumbText(page.breadcrumbs);
  const comments = attributes !== undefined && Number.isInteger(attributes.comments_count) ? attributes.comments_count : undefined;
  const lines = [
    `Page: ${typeof page.title === 'string' && page.title.length > 0 ? page.title : '(untitled)'}`,
    `URL: ${pageUrl(slug, options.webUrl)}`,
    `ID: ${page.id}`,
    slug.length > 0 ? `Slug: ${slug}` : '',
    typeof page.page_type === 'string' ? `Type: ${page.page_type}` : '',
    breadcrumbs.length > 0 ? `Path: ${breadcrumbs}` : '',
    attributes?.is_readonly === true ? 'Read-only: yes' : '',
    attributes?.is_collaborative === true ? 'Collaborative editing: on' : '',
    attributes?.is_draft === true ? 'Has an unpublished draft: yes' : '',
    attributes?.comments_enabled === false ? 'Comments: disabled' : '',
    comments === undefined ? '' : `Comments: ${comments}`,
    attributes?.modified_at !== undefined ? `Modified: ${formatDate(attributes.modified_at)}` : '',
    Number.isInteger(page.last_revision_id) ? `Revision: ${page.last_revision_id}` : '',
  ];
  return lines.filter((line) => line.length > 0);
}

/**
 * Cut the requested content window out of a page body.
 * @param {unknown} content page content
 * @param {number} offset starting character
 * @param {number} limit maximum characters
 * @returns {{text: string, nextOffset?: number, total: number}} window
 */
export function contentWindow(content, offset, limit) {
  if (typeof content !== 'string') return { text: '', total: 0 };
  const total = content.length;
  const start = Math.max(0, Math.min(offset, total));
  const end = Math.min(total, start + Math.max(1, limit));
  return {
    text: content.slice(start, end),
    total,
    ...(end < total ? { nextOffset: end } : {}),
  };
}

/**
 * Render one search hit.
 * @param {{title?: string, slug?: string, type?: string, modified_at?: string, content?: string, url?: string}} result hit
 * @param {{webUrl: string}} options rendering options
 * @returns {string[]} lines for one hit
 */
export function searchLines(result, options) {
  const title = typeof result.title === 'string' && result.title.length > 0 ? result.title : '(untitled)';
  const slug = typeof result.slug === 'string' ? result.slug : '';
  const url = typeof result.url === 'string' && result.url.length > 0 ? result.url : pageUrl(slug, options.webUrl);
  const meta = [
    typeof result.type === 'string' ? result.type : '',
    formatDate(result.modified_at),
    slug.length > 0 ? `\`${slug}\`` : '',
  ].filter((part) => part.length > 0);
  const lines = [`- [${title}](${url})${meta.length > 0 ? ` — ${meta.join(', ')}` : ''}`];
  const excerpt = snippet(result.content, 240);
  if (excerpt.length > 0) lines.push(`  ${excerpt}`);
  return lines;
}

/**
 * Render one subpage line.
 * @param {Record<string, any>} page subpage
 * @param {{webUrl: string}} options rendering options
 * @returns {string} one line
 */
export function descendantLine(page, options) {
  const title = typeof page.title === 'string' && page.title.length > 0 ? page.title : '(untitled)';
  const slug = typeof page.slug === 'string' ? page.slug : '';
  const meta = [
    slug.length > 0 ? `\`${slug}\`` : '',
    typeof page.page_type === 'string' ? page.page_type : '',
    `id ${page.id}`,
  ].filter((part) => part.length > 0);
  return `- [${title}](${pageUrl(slug, options.webUrl)}) — ${meta.join(', ')}`;
}

/**
 * Render one comment with its thread position.
 * @param {Record<string, any>} comment comment object
 * @returns {string[]} lines for one comment
 */
export function commentLines(comment) {
  const author = commentAuthor(comment);
  const created = formatDate(comment.created_at);
  const meta = [author, created, Number.isInteger(comment.id) ? `id ${comment.id}` : ''].filter((part) => part.length > 0);
  const replyTo = Number.isInteger(comment.parent_id) && comment.parent_id > 0 ? ` ↳ reply to ${comment.parent_id}` : '';
  const body = typeof comment.body === 'string' ? comment.body.trim() : '';
  const lines = [`- ${meta.join(', ')}${replyTo}`];
  for (const line of body.split('\n')) lines.push(`  ${line}`);
  return lines;
}

/**
 * Read the display name of a comment author.
 * @param {Record<string, any>} comment comment object
 * @returns {string} author name
 */
export function commentAuthor(comment) {
  const author = comment.author ?? comment.user ?? comment.created_by;
  if (typeof author === 'string') return author;
  if (author !== null && typeof author === 'object') {
    for (const key of ['display_name', 'username', 'login', 'name']) {
      if (typeof author[key] === 'string' && author[key].length > 0) return author[key];
    }
  }
  return '';
}

/**
 * Render one attachment line.
 * @param {Record<string, any>} attachment attachment object
 * @param {{webUrl?: string}} [options] rendering options
 * @returns {string} one line
 */
export function attachmentLine(attachment, options = {}) {
  const name = typeof attachment.name === 'string' && attachment.name.length > 0 ? attachment.name : '(unnamed)';
  const meta = [
    typeof attachment.mimetype === 'string' && attachment.mimetype.length > 0 ? attachment.mimetype : '',
    typeof attachment.size === 'string' && attachment.size.length > 0 ? `${attachment.size} MiB` : '',
    formatDate(attachment.created_at),
    Number.isInteger(attachment.id) ? `id ${attachment.id}` : '',
    typeof attachment.check_status === 'string' && attachment.check_status !== 'ready' ? `scan: ${attachment.check_status}` : '',
  ].filter((part) => part.length > 0);
  const raw = typeof attachment.download_url === 'string' ? attachment.download_url : '';
  const webUrl = typeof options.webUrl === 'string' ? options.webUrl.replace(/\/+$/, '') : '';
  // The API answers with a wiki-relative path here, so a citation needs the origin.
  const link = raw.length === 0 ? '' : ` — [download](${raw.startsWith('/') && webUrl.length > 0 ? `${webUrl}${raw}` : raw})`;
  return `- ${name}${meta.length > 0 ? ` (${meta.join(', ')})` : ''}${link}`;
}
