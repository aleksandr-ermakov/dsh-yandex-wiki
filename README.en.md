# Yandex Wiki for DeepSeek Harness

[Русский](README.md) | **English**

The plugin connects Yandex Wiki to DeepSeek Harness. Requests run as your own account, so Wiki enforces the
rights: what you cannot do in the browser, the agent cannot do either.

Requires DeepSeek Harness `>= 0.2.0-rc.1` (verified on `0.3.0-rc.4`).

## Capabilities

| What it does | Tool |
|---|---|
| Searches page and file text | `wiki_search` |
| Reads a page by address or id, with a content window | `wiki_get_page` |
| Shows the subpage tree at any depth | `wiki_list_descendants` |
| Creates a page | `wiki_create_page` |
| Changes a page title and body | `wiki_update_page` |
| Appends a fragment at the top, the bottom, or after an anchor | `wiki_append_content` |
| Moves or renames a page together with its subpages | `wiki_move_page` |
| Deletes a page and returns a recovery token | `wiki_delete_page` |
| Restores a deleted page from its recovery token | `wiki_recover_page` |
| Reads comments and replies in a thread | `wiki_list_comments`, `wiki_add_comment` |
| Lists attached files with download links | `wiki_list_attachments` |
| Attaches a local file to a page | `wiki_upload_attachment` |
| Downloads an attached file into a local folder | `wiki_download_attachment` |
| Detaches a file from a page | `wiki_delete_attachment` |
| Verifies the connection and shows the acting account | `wiki_status` |
| Returns your article-writing prompt | `wiki_article_guidelines` |

Three skills ship with the tools — `yandex-wiki-connect`, `yandex-wiki-pages`, and `yandex-wiki-convert`:
the agent handles 401/403/404 answers and YFM markup on its own, and migrates an old-editor page to the new
editor — converts the markup with a bundled script, creates a `wysiwyg` copy, re-uploads images, and verifies
the result. The conversion skill can also replace the page: build a neighbouring draft, delete the original,
move the draft onto its address, and undo on request by recovering the original from its recovery token while
keeping the new version as a draft. If the section forbids adding pages, it leaves the original alone and
offers to create the converted copy in the user's personal space.

Not supported yet: dynamic tables.

## Installation

The plugin is published on npm: [`dsh-yandex-wiki`](https://www.npmjs.com/package/dsh-yandex-wiki).
The former package name `dsh-plugin-yandex-wiki` is marked deprecated in npm — install `dsh-yandex-wiki`.

**Through the agent** — ask in chat: “install the plugin `dsh-yandex-wiki`”. The agent installs the
bundle and enables it.

**In a terminal:**

```powershell
dsh plugin add dsh-yandex-wiki
```

Then switch “Yandex Wiki” on the **Plugins** page in the sidebar if it is still off.

**From GitHub** — the same version from the repository:

```powershell
dsh plugin add github:aleksandr-ermakov/dsh-yandex-wiki
```

**From a local clone** — for development:

```powershell
git clone https://github.com/aleksandr-ermakov/dsh-yandex-wiki
dsh plugin add .\dsh-yandex-wiki
```

The plugin installs into the profile and applies to every session; open a new session afterwards.

## Authorization

1. Open `https://oauth.yandex.ru`, create an application of the kind “For API access or debugging”, and add
   the permissions `wiki:read` and `wiki:write`.
2. Copy the application **ClientID**.
3. Open **Settings → Plugins → Yandex Wiki**, paste the ClientID, and press “Open the authorize link”.
4. Copy the token Yandex prints on the page and paste it into the “OAuth token” field.
5. Enter the organization id — the “identifier” field in Tracker: Administration → Organizations.
6. Press “Save and connect”.

The token lives in the profile's secure credential store, not in configuration files: the configuration keeps
only the name of the reference to it. The same wizard replaces or removes the token.

Verification: send `wiki_status` in the chat. The answer shows the login, the home section, and the
organization ids — if they match, the tools are ready.

## Article prompt

The plugin page in **Settings → Plugins → Yandex Wiki** has two tabs — “Connection” and “Article prompt”.
The second one holds the rules the agent follows when it creates a page or substantially rewrites one. The text
is not part of the system prompt and costs no context until the agent calls `wiki_article_guidelines` while
writing; the constant prompt carries only a short pointer to that tool. Changes apply immediately, with no
restart. An empty field means the agent follows the general plugin guidance.
