# Media stack MCP

Model Context Protocol server for the owner's home media stack: Sonarr, Radarr, Prowlarr, qBittorrent, and optional Seerr/Jellyseerr. Streamable HTTP on `/mcp`. Secrets stay in env only — never commit keys, passwords, or cookies; logs never include them.

Default upstreams point at the debian host on Tailscale (`100.118.169.52`).

## Tools

| Tool | Purpose |
|------|---------|
| `media_lookup` | Sonarr `/series/lookup` and/or Radarr `/movie/lookup` |
| `media_library` | List/find library items with monitored + file/episode stats |
| `release_search` | Prowlarr indexer search with size/seeder/quality/language filters |
| `arr_release_search` | Sonarr/Radarr interactive `GET /release` |
| `media_options` | Quality profiles, root folders, tags, download clients (+ optional Seerr status) |
| `media_add` | Add series (`tvdbId`) or movie (`tmdbId`); defaults first profile/root |
| `release_grab` | Grab via `sonarr` / `radarr` / `prowlarr` (`guid` + `indexerId`) |
| `queue_status` | Sonarr/Radarr queues + qBittorrent torrents (use for hashes) |
| `torrent_pause` | Pause qBittorrent torrents (`hashes` or `all: true`; WebUI stop/pause) |
| `torrent_resume` | Resume qBittorrent torrents (`hashes` or `all: true`; WebUI start/resume) |
| `torrent_add` | Add via magnet/URL (`urls`) and/or base64 `.torrent` (`torrentBase64`); optional `category` / `savepath` / `paused` (5.x sends `stopped`) |
| `torrent_files` | List files in a torrent (`hash` from `queue_status`) with size/progress/priority |
| `torrent_file_priority` | Set file priority (`skip`/`normal`/`high`/`max` or `0`/`1`/`6`/`7`) for `fileIds` |
| `torrent_set_category` | Set/clear category (`hashes` or `all: true`; `""` clears) |
| `torrent_recheck` | Recheck torrents (`hashes` or `all: true`) |
| `manual_import` | List candidates or execute `ManualImport` (`mode: list\|import`) |
| `media_delete` | **Destructive** — queue / torrent / series / movie; requires `confirm: true` |

## Environment

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `SONARR_URL` | no | `http://100.118.169.52:8989` | Sonarr base URL |
| `SONARR_API_KEY` | yes* | — | Sonarr `X-Api-Key` |
| `RADARR_URL` | no | `http://100.118.169.52:7878` | Radarr base URL |
| `RADARR_API_KEY` | yes* | — | Radarr `X-Api-Key` |
| `PROWLARR_URL` | no | `http://100.118.169.52:9696` | Prowlarr base URL |
| `PROWLARR_API_KEY` | yes* | — | Prowlarr `X-Api-Key` |
| `QBIT_URL` | no | `http://100.118.169.52:8080` | qBittorrent WebUI |
| `QBIT_USERNAME` | yes* | — | WebUI username |
| `QBIT_PASSWORD` | yes* | — | WebUI password |
| `SEERR_URL` | no | `http://100.118.169.52:5055` | Optional Seerr/Jellyseerr base (used only when `SEERR_API_KEY` is set) |
| `SEERR_API_KEY` | no | — | Optional; status read only |
| `MEDIA_HTTP_TIMEOUT_MS` | no | `30000` | Upstream HTTP timeout |
| `PORT` | no | `8801` | HTTP listen port |
| `HOST` | no | `0.0.0.0` | HTTP bind address |

\*Required for the tools that talk to that upstream; the process still starts if keys are missing and tool calls return config errors. Seerr is optional for every tool.

OpenTelemetry variables match other GrokMCP servers (`OTEL_EXPORTER_OTLP_ENDPOINT`, etc.).

## Development

```bash
cp .env.example .env
npm install
npm test
npm run dev:http
curl -sS http://127.0.0.1:8801/health
```

## Production

See [docs/deploy.md](../../docs/deploy.md). Preferred secrets file on the host (not in git):

`/home/grok/media-mcp/media.env`

Compose loads it as a second `env_file` with `required: false` (same pattern as telegram’s `/home/grok/tg-search/mcp-telegram.env`), so deploy stays green before the file exists. Host port **8801**.
