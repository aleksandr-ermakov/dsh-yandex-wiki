---
name: yandex-wiki-convert
description: Convert a legacy (old-editor) Yandex Wiki page into a new-editor (wysiwyg) copy, or replace the original at the same address (draft duplicate → delete original → move duplicate), with verified undo via the recovery token.
whenToUse: When the user asks to convert, migrate, or copy a Yandex Wiki page from the old editor to the new editor, to replace the original with the converted version at the same address, or to undo such a replacement after viewing the result.
---

# Convert a Yandex Wiki page to the new editor

The public Yandex Wiki API has no conversion endpoint: its page operations are read, create, update, delete,
clone, append-content, move, revisions and backlinks. The official conversion lives only in the web UI
(“Действия → Перевести на новый редактор”) and is irreversible. The API creates new pages as `wysiwyg`; an
old-editor page (`Type: page`) needs its markup converted first. The bundled converter,
`scripts/convert-legacy-wiki.mjs`, is next to this file — resolve it from the skill resource base directory,
not from the session working directory.

Do not use `/v1/pages/{idx}/clone` as a shortcut: a clone of an old-editor page keeps `page_type: page` and
the old markup; `page_type` is read-only (sending it in an update is ignored).

There are two modes:

- **Copy mode (default)** — create a new `wysiwyg` page at a free target slug and leave the source untouched.
- **Replace mode** — create a draft copy next to the source, verify it, then delete the original and move the
  copy onto the original slug. The original is restorable by the recovery token from `wiki_delete_page`; keep
  the state file and undo instructions below until the user accepts the new version.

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

## Workflow: read, convert, build the duplicate

### 1. Read the source and inventory its images

- Call `wiki_get_page` with `maxContentChars: 200000`; if it reports truncation, fetch the remaining windows
  with `contentOffset` until you have the whole body. Confirm `Type: page`. If it is already `wysiwyg`, no
  markup conversion is needed. Stop on `template` or `grid` and explain that this skill does not cover it.
- Record the exact title, slug, page id, revision and attributes. The raw markup starts after the `Content:`
  line — it is not a rendered view. Save that text verbatim as `<work>/source.md` in a new temporary folder.
  Do not include the header, the `(content truncated …)` note, or line numbers in the file.
- Call `wiki_list_attachments` for the source. Download every image referenced by a standalone `file:<name>`
  line with `wiki_download_attachment` into `<work>/files/<name>`, keeping the original names. Do not print
  or copy page contents into the repository's committed fixtures — use a synthetic fixture for tests.

### 2. Choose the slugs and the mode

Ask which outcome the user wants if it is not clear from the request. For **copy mode**, the target is a free
page address the user names (for example in their personal space). For **replace mode**, keep the original
slug `S` as the final address and choose a free neighbouring draft slug `D` in the same parent, for example
`<S>-new-<short-stamp>`. Check D with `wiki_get_page` before creating anything.

A section may forbid adding new pages (including subpages) even when you can read or edit an existing page in
it. That blocks a copy into the section and the draft-next-to-the-original step of replace mode. The
restriction surfaces on `wiki_create_page` before anything is deleted; never delete the original to test it.
See “When page creation is forbidden in this location” below.

Replacement is only for a **leaf page with no subpages**: call `wiki_list_descendants` and require an empty
list. Check `wiki_list_comments`; comments are not copied to a new page, so stop and ask if there are any.
The new page also starts its own revision history and inherits access from the parent, so do not use
replacement for a page with custom access settings or shared links without checking those settings first.
Attachments not referenced by the converted markup must be copied explicitly or the replacement stopped.
For a replacement, tell the user the plan (draft slug, original slug, that the original is deleted after the
draft is verified and can be restored by its recovery token) and get their confirmation before the delete.

### 3. Convert the markup

Run the bundled script with the saved body and the slug the page will have while it is created:

```powershell
node "<skill-base>/scripts/convert-legacy-wiki.mjs" "<work>/source.md" "<work>/converted-preview.md" "<D-or-target-slug>"
```

In replace mode also produce the final body for the original slug:

```powershell
node "<skill-base>/scripts/convert-legacy-wiki.mjs" "<work>/source.md" "<work>/converted-final.md" "<S-original-slug>"
```

The preview body is used on the draft at D so its TOC and image links resolve; the final body is used after
the move to S. It prints a JSON report such as:

```json
{
  "output": "<work>/converted-preview.md",
  "sourceChars": 1234,
  "convertedChars": 1400,
  "counters": {
    "headingsH1": 0, "headingsH2": 2, "headingsH3": 1, "headingsH4": 0,
    "headingsH5": 0, "headingsH6": 0,
    "toc": 1, "images": 8, "red": 6, "boldItalic": 1, "emailLinks": 3
  },
  "targetSlug": "users/<login>/<draft-or-target-slug>"
}
```

Check the counters against the source before publishing: for example `images` equals the number of
standalone `file:` lines you downloaded, `toc` equals the number of `{{toc}}` lines, and the heading/red/
italic/email counts match the legacy constructs you saw. The target slug inside the TOC directive and image
paths must match the slug used for that output. If the command exits non-zero, stop and handle the reported
markup; do not use a partially converted file.

### 4. Create the page at the working slug and publish the exact body

- Follow the plugin rule and call `wiki_article_guidelines` before creating the page. This is a verbatim
  migration: keep the author's wording and structure; do not rewrite the content to fit style guidance.
- Create the page with `wiki_create_page` (`slug` D or the copy target, `title`, and `content` from the
  corresponding converted file). New pages are created as `wysiwyg`; there is no `page_type` argument.
- **Read the page back and compare the stored `content` with the converted file.** The new editor can
  normalize text on creation (a Russian spell-check correction was observed once). If the stored body
  differs, publish the exact full body again with `wiki_update_page` (same endpoint as the API update,
  `silent: true` is reasonable for a migration) and read it back again. Compare ignoring only a trailing
  newline; do not edit the converted file to match an unwanted mutation. If the difference persists, report
  the exact differences.

### When page creation is forbidden in this location

Wiki can disable creating pages under a particular parent/cluster even when the existing page is readable
and editable (for editors, subpage creation may be restricted; `extra_editor`/`author` roles can bypass
that). `wiki_create_page` then fails with a rights/location error, most likely 403/`FORBIDDEN` or a
validation message about creation being unavailable in the section. This is not a transient error and must
not be bypassed.

- **Do not delete the original**, do not call `wiki_move_page` into that location, and do not create the
  draft elsewhere with the intention of moving it in as a workaround — the same restriction may block the
  move, and deleting before proving it would put the original at risk. The original stays intact and no
  recovery token exists yet.
- Distinguish real location restrictions from `SLUG_OCCUPIED`/invalid-slug errors (choose another free
  slug at the same place) and from a 403 on a write to a page you have just created (retry that write once
  while inherited access is applied). If the message is clearly about rights to create in this location,
  stop the replacement flow.
- Tell the user plainly that new pages cannot be added in this section. **Propose creating the converted
  copy in their personal space instead** — for example `users/<login>/<short-page-name>`, based on
  `wiki_status` / their home section, checked free first. Ask for confirmation before creating there.
- If the user agrees, use **copy mode** with that personal-space slug: rerun the converter for the new
  slug (its TOC and image paths must use the personal slug), create and verify the `wysiwyg` page, upload
  its images, and report it. The original page stays untouched in the old editor. There is nothing to undo
  because no original was deleted.
- If the source is already in the personal space or creation there fails too, report the rights problem;
  do not silently choose another space. Mention that `extra_editor`/`author` access on the original parent
  would be needed if the user insists on replacing in place.

### 5. Re-upload the images

A new page does not inherit the source page's `.files/` resources. Upload every image you downloaded from
the source to the new page with `wiki_upload_attachment`, using its slug and the original file name. Do it
one at a time. The `![](/<slug>/.files/<name>)` references only resolve after the matching attachment exists
on that page.

Check `wiki_list_attachments` on the new page: every referenced name must be present. For fidelity, download
the attachments too and compare their SHA-256 hashes with the source downloads; do not rely on file size.
For replace mode, complete all uploads and verify this draft at D before touching the original.

## Copy mode: finish

Verify `wiki_get_page` on the target: `Type: wysiwyg`, expected slug/title, stored content equal to the
converted file up to a trailing newline, and all referenced images present. The source stays `Type: page`
with its revision and title unchanged. Remove `<work>` after verification (it contains page content and
images). Report the new page link, what was transferred, the image count, and any limitations found.

## Replace mode: swap and verification

Keep `<work>` and the state file through the whole replacement until the user accepts; do not delete them
directly after the swap.

1. Write `<work>/replacement-state.json` with the original id/slug/title/revision, the replacement page id,
   draft slug D, final slug S, `recoveryToken: null`, and `status: "prepared"`. Do not lose this file: it is
   the undo record.
2. Re-read the original with `wiki_get_page` and confirm its revision/title/content still match the source
   snapshot. If it changed, stop: someone edited it while the draft was being built.
3. Delete the original with `wiki_delete_page` by its original id (non-recursive; the page must have no
   subpages). Save the returned `recoveryToken` into the state file **immediately**, with
   `status: "original_deleted"`. The token restores the original while the organization retention window
   lasts (30 days by default). If the call returns no token, stop and report before moving anything.
4. Run `wiki_move_page` with `source: D`, `target: S`, `dryRun: true` to confirm the vacated address can be
   used. If the dry run does not pass, stop and recover the original from the token (its slug S is free).
5. Run `wiki_move_page` with `source: D`, `target: S`. The tool starts the async API move and waits for it.
   If it returns `WIKI_MOVE_PENDING`, call it again with the same `operationId` until it finishes; do not
   start another move or delete anything meanwhile. On `WIKI_MOVE_FAILED`, recover the original from the
   token (S is free), verify it, and report the failure. On success the replacement keeps its page id and
   attachments and now answers at S; update the state file to `status: "moved"`.
6. Publish the final body for S with `wiki_update_page` (`slug: S`, content from `converted-final.md`,
   `silent: true`). The body is not retargeted automatically: its TOC and `/.files/` links contain the slug
   they were generated for. Read back and compare, republishing the exact body if the editor normalizes
   text. If this still fails, follow the undo procedure below (or retry the update) rather than leaving
   broken links.
7. Verify at S: `wiki_get_page` shows the replacement id, `Type: wysiwyg`, the expected title, and content
   equal to `converted-final.md`; `wiki_list_attachments` shows every reference and hashes still match the
   source downloads. Write the observed revision and `status: "replaced"` into the state file.
8. Report the page link at the original address, what changed, the image count, and that the original was
   deleted but can be restored. Tell the user to review the new version and say if they want the previous
   one back — the undo record is in `<work>/replacement-state.json`. Do not delete the state file or the
   recovery token until the user accepts the replacement; if there is no response, leave them in place.

The state file should contain at least:

```json
{
  "mode": "replace",
  "status": "replaced",
  "original": { "id": 0, "slug": "<S>", "title": "<title>", "revision": 0, "pageType": "page" },
  "replacement": { "id": 0, "draftSlug": "<D>", "finalSlug": "<S>", "finalRevision": 0 },
  "recoveryToken": "<uuid from wiki_delete_page>",
  "files": { "source": "<work>/source.md", "preview": "<work>/converted-preview.md", "final": "<work>/converted-final.md" }
}
```

This local file contains the recovery token: keep it out of git and out of the Wiki page; never print the
token in a public report.

## Undo: user liked the copy but not the result

Trigger: after reviewing the new version at S the user says it is wrong / they want the old page back.
Undo restores the original at S and keeps the replacement as a draft at D, so nothing is lost if they want
to revise it later. It needs the state file (and its token) from the replacement.

1. Read the state file. If the user accepted already and you removed it, or the recovery window expired,
   say so; do not pretend the original can be restored automatically. Do not guess a token.
2. Check the current page at S with `wiki_get_page`: its id must be the replacement id from the state and,
   ideally, its revision must still equal the recorded final revision. If it changed, someone edited the
   replacement; preserve those edits — do not overwrite them during undo, and warn that its links may still
   point at S.
3. Vacate S: call `wiki_move_page` with `source: S`, `target: D` (or another free neighbouring draft slug,
   recorded in the state). Wait for `success`. Do this **before** recovering the original: the original's
   slug must be free. If D was taken meanwhile, choose a fresh free slot and use it consistently.
4. On the draft at D, only if the replacement content was not changed since your final publish, restore the
   preview body with `wiki_update_page` (`slug: D`, content from `converted-preview.md`, `silent: true`) so
   the TOC and image links point at D again; verify it. If the content changed, keep the user's edits and
   note the stale links instead of overwriting them.
5. Call `wiki_recover_page` with the stored `recoveryToken`. It restores the original page (its pages and
   its prior state); if it fails, leave the replacement at D, keep the token, report the failure, and retry
   later while the retention window lasts. Do not delete the token or the draft.
6. Verify the original at S: same id as in the state, its original title and `Type` (`page` for an
   old-editor source), content matching `<work>/source.md`, and its attachments restored. Verify the
   replacement still exists at D with its id and type `wysiwyg`. Record `status: "undone"` in the state.
7. Report both: the original is back at S (link), and the new version is preserved at D (link) for further
   changes or deletion. Keep the draft unless the user asks to delete it; if they do, use `wiki_delete_page`
   and report its recovery token.

## Failure handling during the swap

- Before `wiki_delete_page` succeeds: the original is intact; optionally delete or keep the draft D.
- After the delete but before the move succeeds: S is free; call `wiki_recover_page(token)` immediately,
  verify S, and report that the replacement stayed at D. If a move is still pending, check its status with
  `wiki_move_page({ operationId })` before deciding where the pages are.
- After the move but before the final body update: either retry the update to `converted-final.md`, or run
  the undo procedure (move S → D, restore the preview body if safe, recover the original by token).
- Never run `wiki_delete_page` on the original until the draft at D is fully verified, the token can be
  recorded, and the user confirmed the replacement. Never discard the token before the user accepts.

If a write (update or attachment upload) returns 403 immediately after creating a page, retry once: Wiki
may still be applying inherited access policy. That retry rule is not for `wiki_create_page` itself being
forbidden by the parent's creation restriction — stop and use the personal-space fallback above. Treat a
persistent 403 as a real rights problem. For general page reading/writing, attachments, page moves and
recovery, use the `yandex-wiki-pages` and `yandex-wiki-connect` skills.
