---
name: yandex-wiki-connect
description: Connect Yandex Wiki — get the OAuth token, set the organization id, verify access, and diagnose 401/403/404/RESERVED_SLUG.
whenToUse: When a wiki_* tool reports a missing or rejected token, or the connection must be verified.
---

# Connecting Yandex Wiki

API `https://api.wiki.yandex.net/v1`, called as the signed-in user. The token is the credential reference
`YANDEX_WIKI_TOKEN` (`tokenEnv`), never in configuration files. ClientID and organization id are plain
configuration written by the same setup page.

## Setup

1. `https://oauth.yandex.ru` → application "For API access or debugging" → permissions `wiki:read`, `wiki:write`.
2. Copy the ClientID.
3. Open `https://oauth.yandex.ru/authorize?response_type=token&client_id=<ClientID>` and copy the printed
   token. Implicit flow: no code exchange, no refresh, so it cannot be renewed programmatically.
4. **Settings → Plugins → Yandex Wiki**: paste ClientID, token, organization id, save. The organization id is
   the "identifier" field at `https://tracker.yandex.ru/admin/orgs`; it travels in `X-Org-Id`.

## Verify

`wiki_status` reports the token reference, the effective `X-Org-Id`, and whether the credential service is
available; with `check` (the default) it calls `GET /v1/users/me` and returns the login, home section, and
organization ids.

## Failures

| Code | Meaning | Action |
|---|---|---|
| `WIKI_UNAUTHORIZED` 401 | token empty, expired, revoked, or API disabled by an administrator | save a new token |
| `WIKI_FORBIDDEN` 403 | token works, no rights on that page; a write right after creating a page can 403 while access is applied | retry once, then ask the page author |
| `WIKI_NOT_FOUND` 404 | page absent or invisible to this user | check the slug, use `wiki_search` |
| `RESERVED_SLUG` 404 | a virtual root such as `users` redirects | followed automatically via `details.redirect_to` |
| `VALIDATION_ERROR` | a field was rejected | read `details`, fix the argument |
| `WIKI_TIMEOUT` | no answer within `timeoutMs` | retry, raise `timeoutMs` |

Never put the token in chat, a file, or a log.
