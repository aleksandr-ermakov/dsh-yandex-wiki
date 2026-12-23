---
name: yandex-wiki-convert
description: Convert a legacy (old-editor) Yandex Wiki page into a new-editor (wysiwyg) copy — convert legacy markup to YFM with the bundled script, re-upload images, and verify the stored result.
whenToUse: When the user asks to convert, migrate, or copy a Yandex Wiki page from the old editor to the new editor, or to convert legacy Wiki markup (=== headings, {{toc}}, file: images, !!(red), ((email))).
---

# Convert a Yandex Wiki page to the new editor

The public Yandex Wiki API has no conversion endpoint: its page operations are read, create, update, delete,
clone, append-content, move, revisions and backlinks. The official conversion lives only in the web UI
(“Действия → Перевести на новый редактор”) and is irreversible. The API creates new pages as `wysiwyg`; an
old-editor page (`Type: page`) needs its markup converted first. This skill makes a **new `wysiwyg` copy** at
a target slug and leaves the source untouched. The bundled converter, `scripts/convert-legacy-wiki.mjs`, is
next to this file — resolve it from the skill resource base directory, not from the session working directory.

Do not use `/v1/pages/{idx}/clone` as a shortcut: a clone of an old-editor page keeps `page_type: page` and
the old markup; `page_type` is read-only (sending it in an update is ignored).

## Supported legacy markup

| Legacy source | New-editor YFM |
|---|---|
| `===Heading===`, `====Heading====`, … (2–7 `=`) | `## Heading`, `### Heading`, … (level = number of `=` minus one) |
| `{{toc}}` | `{% toc page="/<target-slug>" from="h1" to="h6" %}` |
| a line `file:picture.png` | `![](/<target-slug>/.files/picture.png)` |
| `!!(red)TEXT!!` | `{red}(TEXT)` |
| `**//TEXT//**` | `**_TEXT_**` |
| `((user@example.com label))` | `[label](mailto:user@example.com)` |

Tables (`#|` … `|#`) already use syntax shared with the new editor and are kept as-is. Existing Markdown,
lists, links, headings and plain text are left untouched. The script adds the blank lines YFM needs around
converted block elements and normalizes CRLF line endings and trailing spaces.

The converter is deliberately strict: any remaining legacy-looking construct (`{{note}}`, another color,
a non-email `((…))` link, a non-image `file:` reference, an unsupported heading level) makes it exit with an
error and line numbers. Do not route around that guard. Either report the unsupported construct to the user
or extend the converter and its tests first. The transformer is line/regex based, not a full Markdown
parser; pages with legacy-looking tokens inside code blocks need manual review.

## Workflow

### 1. Read the source and inventory its images

- Call `wiki_get_page` with `maxContentChars: 200000`; if it reports truncation, fetch the remaining windows
  with `contentOffset` until you have the whole body. Confirm `Type: page`. If it is already `wysiwyg`, no
  markup conversion is needed. Stop on `template` or `grid` and explain that this skill does not cover it.
- Record the exact title, slug and page id. The raw markup starts after the `Content:` line — it is not a
  rendered view. Save that text verbatim as `<work>/source.md` in a new temporary folder. Do not include the
  header, the `(content truncated …)` note, or line numbers in the file.
- Call `wiki_list_attachments` for the source. Download every image referenced by a standalone `file:<name>`
  line with `wiki_download_attachment` into `<work>/files/<name>`, keeping the original names. Do not print
  or copy page contents into the repository's committed fixtures — use a synthetic fixture for tests.

### 2. Pick the target slug

The target is the page the user wants created, for example `users/<login>/<slug>` in their personal space.
Check that nothing exists at that slug before creating anything. Never overwrite the source page or an
existing page; if the user did not specify a target, ask. The official browser action “Перевести на новый
редактор” changes a page in place and is irreversible — this skill's API path creates a separate copy instead.

### 3. Convert the markup

Run the bundled script with the saved body and the **target** slug:

```powershell
node "<skill-base>/scripts/convert-legacy-wiki.mjs" "<work>/source.md" "<work>/converted.md" "<target-slug>"
```

It prints a JSON report such as:

```json
{
  "output": "<work>/converted.md",
  "sourceChars": 1234,
  "convertedChars": 1400,
  "counters": {
    "headingsH1": 0, "headingsH2": 2, "headingsH3": 1, "headingsH4": 0,
    "headingsH5": 0, "headingsH6": 0,
    "toc": 1, "images": 8, "red": 6, "boldItalic": 1, "emailLinks": 3
  },
  "targetSlug": "users/<login>/<slug>"
}
```

Check the counters against the source before publishing: for example `images` equals the number of
standalone `file:` lines you downloaded, `toc` equals the number of `{{toc}}` lines, and the heading/red/
italic/email counts match the legacy constructs you saw. The target slug inside the TOC directive and image
paths must be the new page's slug. If the command exits non-zero, stop and handle the reported markup; do not
use a partially converted file.

### 4. Create the new-editor page and publish the exact body

- Follow the plugin rule and call `wiki_article_guidelines` before creating the page. This is a verbatim
  migration: keep the author's wording and structure; do not rewrite the content to fit style guidance.
- Create the target with `wiki_create_page` (`slug`, `title`, and `content` from `converted.md`). New pages
  are created as `wysiwyg`; there is no `page_type` argument to pass.
- **Read the page back and compare the stored `content` with `converted.md`.** The new editor can normalize
  text on creation (a Russian spell-check correction was observed once). If the stored body differs, publish
  the exact full body again with `wiki_update_page` (same endpoint as the API update, `silent: true` is
  reasonable for a migration) and read it back again. Compare ignoring only a trailing newline; do not edit
  `converted.md` to match an unwanted mutation. If the difference persists, report the exact differences.

### 5. Re-upload the images

A new page does not inherit the source page's `.files/` resources. Upload every image you downloaded from
the source to the **target** page with `wiki_upload_attachment`, using the target slug and the original
file name. Do it one at a time. The converted `![](/<target>/.files/<name>)` references only resolve after
the matching attachment exists on the new page.

Check `wiki_list_attachments` on the target: every referenced name must be present. For fidelity, download
the target attachments too and compare their SHA-256 hashes with the source downloads; do not rely on file
size alone. Ask before copying attachments that were not referenced by the source markup.

### 6. Verify and report

- `wiki_get_page` on the target: `Type: wysiwyg`, expected slug/title, and stored content equal to
  `converted.md` up to a trailing newline.
- `wiki_list_attachments`: all referenced images exist; every `.files/<name>` path in the body has a
  matching attachment. Hash comparison confirms the bytes.
- The source page is unchanged: still `Type: page` with the same revision/title. If it was already
  `wysiwyg`, say so and do not pretend a conversion happened.
- Remove the temporary `<work>` folder after successful verification — it contains a full copy of the page
  and images. Report the new page link, what was transferred, the image count, and any limitations found.

If the API returns 403 immediately after creating a page, retry once: Wiki may still be applying inherited
access policy. Treat a persistent 403 as a real rights problem. For general page reading/writing, attachment
details, or API failures, use the `yandex-wiki-pages` and `yandex-wiki-connect` skills.
