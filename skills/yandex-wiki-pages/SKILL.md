---
name: yandex-wiki-pages
description: Read and edit Yandex Wiki pages with the wiki_* tools — search, read with a content window, create, update, append, move, delete/recover, comments, attachments.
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
- `wiki_move_page` — moves/renames a page with its subpages (`source`, `target`). The API operation is
  asynchronous; the tool waits for completion. `dryRun: true` only checks feasibility; `operationId` resumes
  waiting for an operation that is still pending. The target slug must be free; the tool does not delete or
  overwrite pages for you.
- `wiki_add_comment` — `parentId` with `threadId` replies in a thread.
- `wiki_delete_page` — deletes a page and returns a recovery token; subpages stay unless `recursive: true`.
  Pass the token on: it restores the page while the organization retention window lasts.
- `wiki_recover_page` — restores a deleted page by `recoveryToken`; a recursive delete brings the page and its
  subpages back by one token (`pagesCount` tells how many). Wiki still checks rights and the parent page.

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

Banners are YFM colon blocks, returned verbatim by `wiki_get_page`. Full observed structure:

```yfm
:::banner{height="auto" width="m" valign="center"}

::banner-title[Заголовок баннера]

:::banner-content

Короткое описание.

:::

:::banner-actions
:button[Основная](https://example.test/){view="action" color="green" target="_blank"} :button[Второстепенная](https://wiki.yandex.ru/example/){view="normal" color="gray"}
:::

::banner-image[](/example/path/.files/banner.png)

:::
```

- The outer `:::banner{...}` is closed by the final `:::`. `::banner-title[...]` and `::banner-image[](...)`
  are leaf blocks; `:::banner-content` and `:::banner-actions` are containers closed by `:::`. Keep the
  blank lines and block order shown. Blocks are optional: omit `banner-title`, `banner-content`,
  `banner-actions`, or `banner-image` to hide it. An empty `::banner-image[]()` adds no visible picture.
- Outer attributes: both `height` and `width` accept the sizes `s`, `m`, and `l`. In addition, `height`
  accepts `auto`, and `width` accepts `full`. The measured `s`/`m`/`l` dimensions are in the table below.
  `height="auto"` uses the S height as its minimum (236 px) and grows with content. Narrower viewports cap
  the width to the available space.
- `halign` accepts omitted (left), `center`, or `end`; `valign` accepts omitted (top), `center`, or `bottom`.
  The tested combinations were `halign="center" valign="center"` and `halign="end" valign="bottom"`.
  Horizontal centering hides the side image automatically, so do not combine `halign="center"` with an image.
- `bg-color="blue-light"` adds a translucent blue fill (computed `rgba(82, 130, 255, 0.15)`).
  `bg-image="/path/.files/file.png"` adds an uploaded background image rendered with
  `background-size: cover`; it was tested on an `height="s" width="s"` banner. Other color tokens and other
  background options were not tested.
- `:::banner-content` holds the description; omit it to hide the description. It accepts formatted text and
  links, but not lists or tables.
- `:::banner-actions` holds up to three buttons, space-separated on one line. A button is
  `:button[Caption](URL){...}`; `(URL)` is optional, as is `target="_blank"`. Verified styles and colors:

| `view` | Style | Verified `color` values |
|---|---|---|
| `action` | accent | `blue`, `green`, `red`, `violet` |
| `normal` | secondary | `gray`, `blue`, `green`, `yellow`, `red`, `violet` |
| `outline` | outlined | `gray`, `blue`, `green`, `yellow`, `red`, `violet` |
| `flat` | text only | `standard`, `gray`, `blue`, `green`, `yellow`, `red`, `violet` |

- `::banner-image[](/path/.files/file.png)` adds a side image from an uploaded Wiki attachment. The rendered
  `<img>` uses `object-fit: cover`, `object-position: 50% 50%`, and `border-radius: 16px`. Because `cover`
  fills the box and center-crops the overflow, an image with a different aspect ratio loses its edges.

#### Banner and side-image sizes

Measured in CSS pixels in a 2560 px browser window wide enough for the L width. Cells are the outer
banner dimensions:

| `height` \ `width` | `s` | `m` | `l` |
|---|---|---|---|
| `s` | 740 × 236 | 900 × 236 | 1200 × 236 |
| `m` | 740 × 300 | 900 × 300 | 1200 × 300 |
| `l` | 740 × 420 | 900 × 420 | 1200 × 420 |

The side-image box (`::banner-image`) for the same combinations:

| `height` \ `width` | `s` | `m` | `l` |
|---|---|---|---|
| `s` | 354 × 220 | 434 × 220 | 584 × 220 |
| `m` | 354 × 284 | 434 × 284 | 584 × 284 |
| `l` | 354 × 404 | 434 × 404 | 584 × 404 |

Width `full` is excluded because it follows the viewport. When a user supplies or selects a banner image
whose pixel dimensions substantially exceed the target image box—as a rule of thumb, more than about 2×
its width or height—proactively suggest downscaling or cropping it to fit the box. Also check aspect ratio:
matching the box (using transparent padding if the whole logo must stay visible) avoids the automatic
center-cropping. For example, a 3840 × 958 source is far larger than the 434 × 220 box of a banner with
`width="m"` and `height="auto"` or `height="s"`, and is cropped to roughly its middle half.

## Answer

Cite `[Title](https://wiki.yandex.ru/<slug>)`. After a write, state what changed and link it; do not restate
the page unless the user asked.
