# GrokMCP

A monorepo of custom MCP (Model Context Protocol) servers for Grok Bot.

## Structure

```
GrokMCP/
├── servers/
│   ├── apple-calendar/   # Apple Calendar (iCloud CalDAV) MCP
│   ├── grafana-mcp/      # Grafana MCP health wrapper (upstream mcp-grafana)
│   ├── utilities/        # CreaDashboard utility bills MCP
│   ├── print/            # Home CUPS / HP LaserJet print MCP
│   ├── findvid/          # Findvid Telegram search → forward to downloader
│   ├── telegram/         # Owner Telegram archive search (tg-search API)
│   ├── media/            # Home media stack (Sonarr/Radarr/Prowlarr/qBittorrent)
│   ├── track/            # Package tracking (USPS live; FedEx/UPS TBD)
│   ├── synology/         # Synology semantic search MCP
│   └── synology-indexer/ # Synology indexer daemon (not MCP)
├── docker-compose.yml    # Production deployment
├── docs/
│   └── deploy.md         # Deployment guide
└── README.md
```

## Deployment

Production deployment uses Docker Compose + GHCR. See **[docs/deploy.md](./docs/deploy.md)** for:

- One-time server bootstrap
- GitHub Actions secrets (same as CreaJarvis2)
- Day-to-day operations

## Available Servers

### [Apple Calendar](./servers/apple-calendar/)

iCloud CalDAV integration for listing, creating, updating, and deleting calendar events.

**Tools:**
- `calendar_list` — List events in a time range
- `calendar_create_event` — Create calendar events
- `calendar_update_event` — Update existing events
- `calendar_delete_event` — Delete events

### [Grafana MCP](./servers/grafana-mcp/)

Official [Grafana MCP server](https://grafana.com/docs/grafana/latest/developer-resources/mcp/) for querying dashboards, Prometheus metrics, Loki logs, and more.

Image `ghcr.io/crearec/grok-mcp-grafana` wraps upstream `grafana/mcp-grafana:1.1.0` to add sibling `GET /health` on port **8793**. See **[docs/deploy.md](./docs/deploy.md)** for setup.

### [Utilities](./servers/utilities/)

Read-only MCP server for utility bills and daily water usage from the CreaDashboard REST API.

**Tools:**
- `utility_bills` — Latest vs previous billed month with cost/consumption deltas
- `water_daily` — Daily water gallons for a month or date range (from CreaDashboard, not WaterSmart scrape)

**Env:** `DASHBOARD_API_URL` (default in compose: `http://192.168.1.135:3080`), port **8795**

### [Print](./servers/print/)

Home MCP for printing files on the HP LaserJet Tank 2504dw via host CUPS (`lp` / `lpstat`). For **Nikita’s agents** only — do not auto-wire for Sergey/Pizduk. Prints only when `print_file` is called (no autopilot).

**Tools:**
- `print_file` — Print PDF/PNG/JPG as-is, or TXT/DOCX/ODT/RTF/DOC (converted to PDF in-container via LibreOffice) from spool path, URL, or base64
- `list_printers` — List CUPS queues

**Env:** `CUPS_SERVER=127.0.0.1:631` (host cupsd; compose uses `network_mode: host`), `CUPS_PRINTER`, spool mount; port **8797** on host

### [Findvid](./servers/findvid/)

Telegram Findvid VIP search UX for Nikita’s agents: inline search → optional озвучка/quality browse → **forward** the final video message to CreaVideoDownloaderBot. Does **not** download multi‑GB files.

**Tools:**
- `search` — best match (+ alternatives) via Findvid inline bot
- `list_voiceovers` / `list_qualities` — optional button browse
- `confirm_and_forward` — pick defaults/overrides, wait for video, forward to downloader bot

**Env:** reuse downloader `settings.json` (`TELEGRAM_SETTINGS_PATH` + `TELEGRAM_USER_ID`) or `TELEGRAM_API_ID` / `TELEGRAM_API_HASH` / `TELEGRAM_SESSION`; `FINDVID_BOT_USERNAME`, `DOWNLOADER_BOT_USERNAME`; port **8800**. VIP/rate-limits/UI changes on Findvid can break automation.


### [Telegram search](./servers/telegram/)

Search-only access to the owner's Telegram archive via the local tg-search API. No `ask` / LLM.

**Tools:**
- `telegram_search` — hybrid search (query, optional chat filter, date range, limit) returning snippets and Telegram links

**Env:** `TG_SEARCH_API_URL` (default `http://100.118.169.52:8787`), `TG_SEARCH_API_TOKEN`; port **8798**

### [Media stack](./servers/media/)

Search and queue downloads on the owner's home media stack (Sonarr / Radarr / Prowlarr / qBittorrent; optional Seerr status).

**Tools:**
- `media_lookup` / `media_library` / `media_options` / `media_add`
- `release_search` / `arr_release_search` / `release_grab`
- `queue_status` / `manual_import` / `media_delete` (destructive; requires `confirm: true`)

**Env:** `SONARR_*`, `RADARR_*`, `PROWLARR_*`, `QBIT_*`, optional `SEERR_*` (secrets in `/home/grok/media-mcp/media.env`; upstream URLs via env_file / code defaults, not compose `environment:`); port **8801**

### [Track](./servers/track/)

Package tracking MCP (carrier auto-detect, unified shipment model, provider registry, OAuth/result caches). Live **USPS** provider when `USPS_CLIENT_ID` + `USPS_CLIENT_SECRET` are set; FedEx/UPS are follow-ups. Local smoke can use `TRACK_STUB_ENABLED=1`.

**Tools:**
- `track` — track one or more numbers (optional `carrier`: fedex|ups|usps)

**Env:** `USPS_CLIENT_ID`, `USPS_CLIENT_SECRET`, optional `USPS_BASE_URL` (TEM: `https://apis-tem.usps.com`); optional `TRACK_STUB_ENABLED`, cache/retry knobs; port **8802** (compose/deploy wiring TBD — CRE-38)

## Adding a New Server

1. Create a new directory under `servers/`:
   ```bash
   mkdir -p servers/my-new-server/src
   ```

2. Initialize with standard MCP structure:
   ```bash
   cd servers/my-new-server
   npm init -y
   ```

3. Add required dependencies:
   ```bash
   npm install @modelcontextprotocol/sdk zod
   npm install -D typescript tsx vitest @types/node
   ```

4. Create the server entry point at `src/index.ts`:
   ```typescript
   import { Server } from "@modelcontextprotocol/sdk/server/index.js";
   import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
   // ... implement your tools
   ```

5. Add a README documenting:
   - Required environment variables
   - Available tools and their parameters
   - How to connect to Grok Bot / Cursor

## Development

Each server is independent with its own `package.json`. To work on a server:

```bash
cd servers/apple-calendar
npm install
npm test        # Run tests
npm run dev     # Run stdio mode (local)
npm run dev:http  # Run HTTP mode (production-like)
npm run build   # Compile TypeScript
```

## CI/CD

- **PRs**: Run tests, build images (no push)
- **Push to main**: Test → publish to GHCR → deploy via Tailscale SSH

Path filters ensure only changed services rebuild/redeploy.

## License

MIT
