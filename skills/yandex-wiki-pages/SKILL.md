---
name: yandex-wiki-pages
description: Read and edit Yandex Wiki pages with the wiki_* tools — search, read with a content window, create, update, append, comments, attachments.
whenToUse: When finding, reading, or changing a Wiki page, adding a comment, or walking the subpage tree.
---

# Yandex Wiki pages

## Read

- `wiki_search` — full-text hits with slug, URL, type, date, excerpt. Start here when the slug is unknown.
- `wiki_get_page` — by slug (`team/project/page`, or a `wiki.yandex.ru/...` URL) or `pageId`: title, URL,
  path, attributes, content.
- `wiki_list_descendants` — subpages, any depth. Needs a slug or `pageId`: `users/<login>` for a personal
  section, `team/project` for a space; there is no root listing. The virtual slug `users` redirects to
  `users/<login>`, followed automatically.
- `wiki_list_comments`, `wiki_list_attachments` — the comments and files of a page.
- `wiki_upload_attachment` — attach a local file (`path`, absolute or relative to the session directory) to a
  page. The file must fit `maxUploadBytes` (50 MiB by default). Wiki scans the file: `check_status` may stay
  `check` for a while before it turns `ready`.
- `wiki_download_attachment` — save an attachment to a local file: `fileId` from the listing, `path` is a file
  or an existing directory (default: the session directory, under the attachment name). Existing files are kept
  unless `overwrite: true`.
- `wiki_delete_attachment` — detach a file from the page by `fileId`; allowed to the uploader or a page access
  manager. The bytes are gone with the attachment, so confirm before calling it.

Ids can be negative (a personal section is a service page such as `-102`); `0` is rejected. Content is a
window: when the answer names an offset, repeat the call with `contentOffset=<nextOffset>`.

## Write

- Before creating a page or substantially rewriting one, call `wiki_article_guidelines`: it returns the
  user's own article-writing instructions (or says none are set), and only then costs context.
- `wiki_create_page` — `slug`, `title`, optional `content` in YFM.
- `wiki_append_content` — insert at the top, the bottom, or after an anchor; prefer it for a fragment.
- `wiki_update_page` — replaces the title and/or the **whole body**; read the page first, or append instead.
- `wiki_add_comment` — `parentId` with `threadId` replies in a thread.
- `wiki_delete_page` — deletes a page and returns a recovery token; subpages stay unless `recursive: true`.
  Pass the token on: it restores the page while the organization retention window lasts.

A write issued right after creating a page can answer 403 while Wiki applies the inherited access policy:
retry once, and treat a persistent 403 as a real rights problem.

Check `is_readonly` and `is_collaborative` before editing someone else's page: an unpublished draft may exist.

## Markup

Content is YFM: headings, lists, tables, code, `{% note %}`, embeds such as `{% wgrid id="..." %}`.
`page_type` is `wysiwyg` (new editor), `page`, `template`, or `grid` (dynamic table, not supported yet). No
arbitrary HTML — the editor will not render it.

## Answer

Cite `[Title](https://wiki.yandex.ru/<slug>)`. After a write, state what changed and link it; do not restate
the page unless the user asked.
