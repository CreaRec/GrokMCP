# Telegram search MCP

Model Context Protocol server over the owner's local tg-search API (CRE-31 + on-demand photo). There is no `ask` / LLM: the tools return matching chat fragments with Telegram links, and can fetch one photo on demand so the assistant can see image content that is not in the text index. The archive never leaves the home server; this service only calls `http://100.118.169.52:8787` on the Tailscale IP.

## Tools

### `telegram_search`

Calls `POST {TG_SEARCH_API_URL}/search` with bearer auth and returns hits:

- `chat_title`, `chat_type`, `ts_start` / `ts_end`
- `senders`, `snippet`
- per-message `date`, `sender`, `message_link`, `chat_link`, and `link_kind` (`message` / `chat` / `none`)
- per-message `has_photo` / `media_type` (from tg-search; `has_photo` is true when `media_type === "photo"`)
- hit-level `nearby[]`: neighbors just outside the chunk (`id`, `media_type`, `has_photo`, `relation`: `before` | `after`)

Search stays text-only (snippets may still show `[фото]` markers from the index). Use `telegram_get_photo` when a result or nearby entry has `has_photo: true`.

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `query` | string | required | Search query |
| `chat_ids` | string[] or number[] | — | Optional chat id filter |
| `from` | string | — | Inclusive start date (`YYYY-MM-DD` or ISO) |
| `to` | string | — | Inclusive end date (`YYYY-MM-DD` or ISO) |
| `limit` | integer | 10 | Max hits (1–50) |

### `telegram_get_photo`

Calls `GET {TG_SEARCH_API_URL}/photo?chat_id=&message_id=` with the same bearer credentials. tg-search returns JSON `{ chat_id, message_id, mime_type, size, data_base64, cached }`; this tool decodes `data_base64` and returns:

- a short JSON text block (`ok`, `chat_id`, `message_id`, `mime_type`, `bytes`, `cached` when present)
- an MCP `image` content block (base64 + mime type) so the assistant can view the photo

Images are kept in memory only (never written to disk). Logs never include image bytes or message text.

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `chat_id` | string or number | required | Chat id from a search hit |
| `message_id` | integer or string | required | Message id that has a photo |

Mapped API errors (`{ error, message, retry_after? }`): `bad_request`, `not_photo`, `forbidden`, `not_found`, `too_large`, `flood_wait` (with `retry_after` when present), `telegram_error`, `session_unavailable`, `sync_in_progress` (HTTP 503 while nightly sync runs; structured tool error with `retry_after` from body or `Retry-After` header — distinct from `session_unavailable`), `unauthorized`.

Contract matches [CreaRec/tg-search#10](https://github.com/CreaRec/tg-search/pull/10) and [CreaRec/tg-search#11](https://github.com/CreaRec/tg-search/pull/11) (`cached`, `sync_in_progress`).

## Environment

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `TG_SEARCH_API_URL` | no | `http://100.118.169.52:8787` | tg-search API base URL (no trailing path) |
| `TG_SEARCH_API_TOKEN` | yes | — | Bearer token; keep on the server, never commit |
| `TG_SEARCH_API_TIMEOUT_MS` | no | `30000` | HTTP timeout |
| `PORT` | no | `8798` | HTTP listen port |
| `HOST` | no | `0.0.0.0` | HTTP bind address |

OpenTelemetry variables match other GrokMCP servers (`OTEL_EXPORTER_OTLP_ENDPOINT`, etc.). Logs never include the token, query text, snippets, or image data.

## Development

```bash
cp .env.example .env
npm install
npm test
npm run dev:http
curl -sS http://127.0.0.1:8798/health
```

## Production

See [docs/deploy.md](../../docs/deploy.md). Public endpoint (once nginx is routed): `https://crearec.app/mcp/telegram`. Host port **8798**.
