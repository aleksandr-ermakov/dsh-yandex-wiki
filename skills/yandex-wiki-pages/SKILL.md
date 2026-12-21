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

### Notes

Callouts use `{% note <type> "<title>" %}` … `{% endnote %}` with blank lines around the body, as returned
by `wiki_get_page`. The note type is encoded only by the `<type>` token: `info`, `tip`, `warning`, or
`alert`. These are the default titles for the Russian locale:

| `<type>` | Default title |
|---|---|
| `info` | `Примечание` |
| `tip` | `Совет` |
| `warning` | `Важно` |
| `alert` | `Внимание` |

The quoted title is an editable custom heading, and the body is arbitrary text:

```yfm
{% note info "Примечание" %}

Текст примечания.

{% endnote %}
```

The other types use the same syntax with `tip`, `warning`, or `alert` in place of `info`; their default
titles for the Russian locale are listed in the table. A custom heading does not change the note type. The
Wiki editor starts with the generic placeholders `"Заголовок примечания"` and
`"Добавьте содержание для примечания"`; they are not required values and should be replaced with the
type's default title (or a custom heading) and real body text.

Notes can be nested (observed with `info` inside `info`); close the inner note before the outer one:

```yfm
{% note info "Есть вложенное примечание" %}

{% note info "Вложенное примечание" %}

Текст вложенного примечания.

{% endnote %}

{% endnote %}
```

`important` is not a recognized type in this Wiki: it appeared as plain text. Use one of the four types
above instead.

### Banners

A page-top banner is stored as YFM colon-block markup and returned verbatim by `wiki_get_page`. Use this
structure (blank lines are part of the observed source):

```yfm
:::banner{height="auto" width="m" valign="center"}

::banner-title[Gitea]

:::banner-actions
:button[Открыть](https://example.test/){view="action" color="green" target="_blank"} :button[Подключить](https://wiki.yandex.ru/example/){view="normal" color="gray"}
:::

::banner-image[](/example/path/.files/banner.png)

:::
```

- The outer `:::banner{...}` wraps the whole banner and is closed by `:::` at the end. The observed
  attributes are `height="auto"`, `width="m"`, and `valign="center"`.
- `::banner-title[...]` is the title. `:::banner-actions` … `:::` contains one or more `:button` blocks,
  placed on one line and separated by a space. Each button is `:button[Caption](URL){...}`; the observed
  attributes are `view="action"` (`color="green"`) for the primary button and `view="normal"`
  (`color="gray"`) for the secondary one. `target="_blank"` was specified only on the primary button.
- `::banner-image[](/path/.files/file.png)` points to an uploaded Wiki attachment (the example uses an
  empty image caption/alt text). It follows the actions block, before the closing `:::`.

Only these attribute values and layout are confirmed by the observed page source; do not assume other
values are supported.

## Answer

Cite `[Title](https://wiki.yandex.ru/<slug>)`. After a write, state what changed and link it; do not restate
the page unless the user asked.
