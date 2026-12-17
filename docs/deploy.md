# Docker + GHCR Deployment

Production runs as a Docker Compose stack. Images come from GitHub Container Registry (GHCR). Releases happen only through GitHub Actions when changes land on `main`. There is no local deploy script.

| Image | Service |
|-------|---------|
| `ghcr.io/crearec/grok-mcp-apple-calendar` | `apple-calendar` |
| `ghcr.io/crearec/grok-mcp-grafana` (wraps `grafana/mcp-grafana:1.1.0`) | `grafana-mcp` |
| `ghcr.io/crearec/grok-mcp-utilities` | `utilities` |
| `ghcr.io/crearec/grok-mcp-print` | `print` |
| `ghcr.io/crearec/grok-mcp-findvid` | `findvid` |
| `ghcr.io/crearec/grok-mcp-telegram` | `telegram` |
| `ghcr.io/crearec/grok-mcp-media` | `media` |
| `pgvector/pgvector:0.8.6-pg16` (Docker Hub) | `synology-db` |

Deploy directory: `/home/crearec/grok-mcp`

## How a release works

1. Merge or push to `main`.
2. Actions runs tests and builds changed images.
3. **Path filters** decide what publishes:
   - `servers/apple-calendar/**` → push `grok-mcp-apple-calendar` (`:main` + `:sha-<short>`)
   - `servers/utilities/**` → push `grok-mcp-utilities` (`:main` + `:sha-<short>`)
   - `servers/print/**` → push `grok-mcp-print` (`:main` + `:sha-<short>`)
  - `servers/findvid/**` → push `grok-mcp-findvid` (`:main` + `:sha-<short>`)
  - `servers/telegram/**` → push `grok-mcp-telegram` (`:main` + `:sha-<short>`)
  - `servers/media/**` → push `grok-mcp-media` (`:main` + `:sha-<short>`)
  - `servers/grafana-mcp/**` → push `grok-mcp-grafana` (`:main` + `:sha-<short>`)
  - `docker-compose.yml` alone → redeploy without rebuilding images
4. Actions copies `docker-compose.yml` to the server, then runs `docker compose pull && docker compose up -d`. Compose pins every grok-mcp service to the floating `:main` tag (no `*_IMAGE_TAG` / SHA pins). Pull refreshes digests for all services; a utilities-only (or calendar-only) publish cannot roll another service back to a stale `sha-*` left in `.env`.
5. After a successful image publish, `ghcr_cleanup` keeps the **10** newest `sha-*` tags per package, always preserves `:main`, and deletes untagged/orphaned manifests.

App secrets stay on the server in `.env`. CI never mutates `.env` and never commits secrets. Debian `.env` should **not** set `IMAGE_TAG`, `SYNOLOGY_IMAGE_TAG`, `SYNOLOGY_INDEXER_IMAGE_TAG`, `UTILITIES_IMAGE_TAG`, or `PRINT_IMAGE_TAG` — drop those lines if present; compose ignores them.

## One-time server bootstrap

Use the same Linux user that already runs Docker (`crearec`).

### 1. GitHub / GHCR

After the first successful publish job:

1. Open the `grok-mcp-apple-calendar` package under your GitHub user/org.
2. Link it to the `GrokMCP` repository if needed.
3. Keep the package **Private**.
4. Under **Package settings → Manage Actions access**, grant the `GrokMCP` repository **Admin** (required for `ghcr_cleanup` to delete old versions with `GITHUB_TOKEN`).
5. Ensure the server can pull private GHCR images (same `docker login ghcr.io` used for other bots is fine).

### 2. Deploy directory

```sh
mkdir -p /home/crearec/grok-mcp
cd /home/crearec/grok-mcp
```

Create `.env` (never commit it). Copy from the repo `.env.example` and fill in real values:

```sh
ICLOUD_CALDAV_USERNAME=your-icloud-email@icloud.com
ICLOUD_CALDAV_PASSWORD=xxxx-xxxx-xxxx-xxxx
ICLOUD_CALDAV_CALENDAR_URL=https://caldav.icloud.com/YOUR_USER_ID/calendars/YOUR_CALENDAR/
USER_TIMEZONE=America/Chicago
```

Do **not** add `IMAGE_TAG` / `*_IMAGE_TAG` lines. Images are `ghcr.io/crearec/grok-mcp-<service>:main` in compose.

`PORT` and `HOST` have defaults in the container and are not required in `.env`.

#### Grafana MCP

The `grafana-mcp` service wraps the official [Grafana MCP image](https://grafana.com/docs/grafana/latest/developer-resources/mcp/) (`grafana/mcp-grafana:1.1.0`) so host port **8793** exposes the same `GET /health` JSON as the other grok-mcp services (`{"status":"ok","service":"grafana-mcp",...}`). Upstream still speaks streamable HTTP on `/mcp`. It connects to your existing CreaGrafana instance on the `lgtm` Docker network.

Add these variables to `.env`:

```sh
# Grafana URL as seen from this container (on the lgtm network)
GRAFANA_URL=http://grafana:3000

# Service account token (create in Grafana: Configuration → Service accounts)
# Viewer role is sufficient for read-only queries
GRAFANA_SERVICE_ACCOUNT_TOKEN=glsa_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx

# Optional registry path override only (tag is always :main in compose)
# GRAFANA_IMAGE=ghcr.io/crearec/grok-mcp-grafana
```

Health check:

```sh
curl -sS http://127.0.0.1:8793/health
```

**Optional caller authentication:** `MCP_GRAFANA_SERVER_TOKEN` can require callers to pass a Bearer token. If you want this, add `MCP_GRAFANA_SERVER_TOKEN=your-caller-auth-token` to `.env`. Do **not** add it to `docker-compose.yml`—environment entries with empty values (e.g., `${MCP_GRAFANA_SERVER_TOKEN:-}`) cause mcp-grafana to reject all requests. Omit it from compose entirely and only set it in `.env` when needed.

To create the service account token:

1. In Grafana, go to **Administration → Users and access → Service accounts**
2. Click **Add service account**, name it (e.g., `mcp-reader`), set role to **Viewer**
3. Click **Add service account token**, copy the `glsa_...` token
4. Paste the token as `GRAFANA_SERVICE_ACCOUNT_TOKEN` in `/home/crearec/grok-mcp/.env`

#### Utilities MCP

The `utilities` service reads monthly electricity, water, and gas bills plus daily water usage from the existing CreaDashboard REST API on the LAN. It does **not** scrape utility portals or reimplement dashboard sync — it only `GET`s `{DASHBOARD_API_URL}/api/utilities` and `{DASHBOARD_API_URL}/api/water/daily`.

Add these variables to `.env`:

```sh
# CreaDashboard base URL (no trailing path)
DASHBOARD_API_URL=http://192.168.1.135:3080

# Optional registry path override only (tag is always :main in compose)
# UTILITIES_IMAGE=ghcr.io/crearec/grok-mcp-utilities
```

The container exposes port **8795**. Health check:

```sh
curl -sS http://127.0.0.1:8795/health
```

**Tools:**
- `utility_bills` — returns latest vs previous billed month for electricity, water, and gas (cost + consumption deltas, `latest_unbilled` when the newest month has no bill yet).
- `water_daily` — returns daily water gallons for the current month, a `YYYY-MM` month, or a `start`/`end` range (multi-month ranges are merged from per-month `/api/water/daily` calls).

#### Print MCP (home — Nikita agents only)

The `print` service submits jobs to the household **HP LaserJet Tank 2504dw** through **host CUPS** (`lp` / `lpstat`). The container installs `cups-client` plus **LibreOffice Writer (nogui)** so agents can send TXT/DOCX/ODT/RTF/DOC; those are converted to PDF inside the container before `lp`. PDF/PNG/JPG still go straight to CUPS. It does **not** run cupsd itself.

**Networking:** On `debian-server`, cupsd listens only on `127.0.0.1:631`, so a bridge-networked container cannot reach CUPS (`lpstat: Scheduler is not running`). Compose therefore sets `network_mode: host` for `print` and defaults `CUPS_SERVER=127.0.0.1:631`. The MCP HTTP server still binds **8797** on the host; Tailscale clients reach `debian-server:8797`. Spool remains a bind mount.

**Do not auto-wire this MCP for Sergey or Pizduk.** Connect it only for Nikita’s Jarvis / Grok Bot agents (same home-MCP policy as utilities). **No autopilot print** — jobs run only when the agent explicitly calls `print_file`.

On the Debian host, install/configure CUPS and the queue first (see [servers/print/README.md](../servers/print/README.md)):

```sh
lpstat -p -d
lp -d HP_LaserJet_Tank_2504dw /usr/share/cups/data/testprint
sudo mkdir -p /home/crearec/print-spool
sudo chown crearec:crearec /home/crearec/print-spool
```

Add these variables to `.env`:

```sh
# Host cupsd (localhost-only). Compose print uses network_mode: host.
CUPS_SERVER=127.0.0.1:631
CUPS_PRINTER=HP_LaserJet_Tank_2504dw
PRINT_SPOOL_DIR=/var/tmp/print-mcp
PRINT_SPOOL_HOST_PATH=/home/crearec/print-spool

# Optional registry path override only (tag is always :main in compose)
# PRINT_IMAGE=ghcr.io/crearec/grok-mcp-print
```

After deploy, verify CUPS from inside the container (no compose override needed):

```sh
docker exec grok-mcp-print lpstat -p -d
```

The MCP listens on host port **8797** (avoids colliding with CreaParks on `debian-server`; `ports:` mapping is unused with host networking). Health check:

```sh
curl -sS http://127.0.0.1:8797/health
```

**Tools:** `print_file` (path under spool / URL / base64; PDF/PNG/JPG as-is, office/text → PDF via LibreOffice), `list_printers`.

After upgrading the print image, confirm LibreOffice is present:

```sh
docker exec grok-mcp-print soffice --version
```

#### Synology DB

The `synology-db` service is a PostgreSQL + pgvector database for the Synology MCP. It stores labels, share URLs, and embeddings for semantic search—**never** file bytes or share passwords.

Add these variables to `.env`:

```sh
# PostgreSQL credentials (required for synology-db to start)
SYNOLOGY_DB_USER=synology
SYNOLOGY_DB_PASSWORD=your_strong_random_password
SYNOLOGY_DB_NAME=synology

# Prisma DATABASE_URL (for running migrations)
DATABASE_URL=postgresql://synology:your_strong_random_password@127.0.0.1:5434/synology
```

**Important:** The `synology-db` container will fail to start if `SYNOLOGY_DB_PASSWORD` is empty or missing. Set these variables in `.env` before starting the stack.

The database binds only to `127.0.0.1:5434` (not exposed externally). The Synology MCP service will connect via the Docker network.

**Data policy:** Descriptions may include names/addresses; must **never** include passport numbers, SSN, bank account numbers, or driver's license numbers.

#### Initialize the Synology DB schema (after first start)

After `synology-db` is running, apply Prisma migrations to create the tables:

```sh
cd /home/crearec/grok-mcp
git clone https://github.com/CreaRec/GrokMCP.git --depth 1 /tmp/grok-mcp-schema
cd /tmp/grok-mcp-schema/servers/synology
npm install
DATABASE_URL="postgresql://synology:YOUR_PASSWORD@127.0.0.1:5434/synology" npx prisma migrate deploy
rm -rf /tmp/grok-mcp-schema
```

Or if you have the repo already checked out:

```sh
cd /path/to/GrokMCP/servers/synology
npm install
npx prisma migrate deploy  # uses DATABASE_URL from .env or environment
```

### 3. First start

Either merge to `main` and let Actions deploy, or:

```sh
cd /home/crearec/grok-mcp
docker compose pull
docker compose up -d
```

Then:

```sh
docker compose ps
docker compose logs -f apple-calendar
curl -sS http://127.0.0.1:8792/health
```

**Do not** place `docker-compose.override.yml` in the deploy directory. CI copies only `docker-compose.yml`.

### 4. Connect Grok Bot / Cursor

Add the MCP servers with URLs:

```json
{
  "mcpServers": {
    "apple-calendar": {
      "url": "http://<DEPLOY_HOST>:8792/mcp"
    },
    "grafana": {
      "url": "http://<DEPLOY_HOST>:8793/mcp"
    },
    "utilities": {
      "url": "http://<DEPLOY_HOST>:8795/mcp"
    },
    "print": {
      "url": "http://<DEPLOY_HOST>:8797/mcp"
    },
    "findvid": {
      "url": "http://<DEPLOY_HOST>:8800/mcp"
    },
    "telegram": {
      "url": "http://<DEPLOY_HOST>:8798/mcp"
    },
    "media": {
      "url": "http://<DEPLOY_HOST>:8801/mcp"
    }
  }
}
```

Or behind an nginx reverse proxy:

```json
{
  "mcpServers": {
    "apple-calendar": {
      "url": "https://crearec.app/mcp/calendar"
    },
    "grafana": {
      "url": "https://crearec.app/mcp/grafana"
    },
    "utilities": {
      "url": "https://crearec.app/mcp/utilities"
    },
    "print": {
      "url": "https://crearec.app/mcp/print"
    },
    "findvid": {
      "url": "https://crearec.app/mcp/findvid"
    },
    "telegram": {
      "url": "https://crearec.app/mcp/telegram"
    },
    "media": {
      "url": "https://crearec.app/mcp/media"
    }
  }
}
```

#### Reverse proxy note (Grafana MCP)

The `grafana-mcp` container listens on port 8793 (mapped from internal 8000) with endpoint path `/mcp`. Configure nginx to forward:

- `https://crearec.app/mcp/grafana` → `http://127.0.0.1:8793/mcp`

**Why `--allowed-hosts "*"`:** mcp-grafana 1.1.0 includes DNS-rebinding protection that defaults `--allowed-hosts` to the loopback of `--address`. The wrapper runs upstream on `127.0.0.1:8001` and publishes `:8000` via the health proxy, so requests arrive with `Host: crearec.app` or `Host: 127.0.0.1:8793`. Since nginx on the same host is a trusted reverse proxy, the entrypoint keeps `--allowed-hosts "*"`. The apple-calendar service uses the same pattern.

Create `/etc/nginx/snippets/grok-mcp-grafana.conf` and include it from `/etc/nginx/sites-available/default` (same pattern as the calendar snippet):

```nginx
# /etc/nginx/snippets/grok-mcp-grafana.conf
# Grafana MCP (streamable-http transport)

location = /mcp/grafana {
    proxy_pass http://127.0.0.1:8793/mcp;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

#### Reverse proxy note (Utilities MCP)

The `utilities` container listens on port **8795** with endpoint path `/mcp`. Configure nginx to forward:

- `https://crearec.app/mcp/utilities` → `http://127.0.0.1:8795/mcp`

Create `/etc/nginx/snippets/grok-mcp-utilities.conf` and include it from `/etc/nginx/sites-available/default`:

```nginx
# /etc/nginx/snippets/grok-mcp-utilities.conf
# Utilities MCP (streamable-http transport)

location = /mcp/utilities {
    proxy_pass http://127.0.0.1:8795/mcp;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

After merge, on the Debian host:

1. Add `DASHBOARD_API_URL=http://192.168.1.135:3080` to `/home/crearec/grok-mcp/.env` (if not already set).
2. Add the nginx snippet above and reload nginx.
3. Let CI deploy the new `utilities` service, or run `docker compose pull && docker compose up -d utilities`.

#### Reverse proxy note (Print MCP)

The `print` container listens on port **8797** with endpoint path `/mcp`. Configure nginx to forward:

- `https://crearec.app/mcp/print` → `http://127.0.0.1:8797/mcp`

Create `/etc/nginx/snippets/grok-mcp-print.conf` and include it from `/etc/nginx/sites-available/default`:

```nginx
# /etc/nginx/snippets/grok-mcp-print.conf
# Print MCP (streamable-http transport) — Nikita home agents only

location = /mcp/print {
    proxy_pass http://127.0.0.1:8797/mcp;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

After merge, on the Debian host:

1. Ensure host CUPS + `HP_LaserJet_Tank_2504dw` work (`lpstat -p -d`).
2. Add `CUPS_SERVER`, `CUPS_PRINTER`, and spool paths to `/home/crearec/grok-mcp/.env`.
3. Create `/home/crearec/print-spool` and add the nginx snippet if using the public proxy.
4. Let CI deploy, or run `docker compose pull && docker compose up -d print`.

#### Findvid MCP

The `findvid` service drives Findvid VIP Telegram search (inline results → озвучка → quality) and **forwards** the final video/document message to CreaVideoDownloaderBot. It reuses the downloader’s GramJS user session and does **not** download multi‑GB files.

**Caveat:** Findvid VIP / rate-limits / UI button changes can break automation.

Add these variables to `.env` (never commit secrets):

```sh
# Prefer mounting the existing downloader settings.json
FINDVID_SETTINGS_HOST_DIR=/home/crearec/crea-video-downloader-bot/config
TELEGRAM_SETTINGS_PATH=/settings/settings.json
TELEGRAM_USER_ID=YOUR_TELEGRAM_USER_ID

# Or export the same GramJS fields instead of mounting settings:
# TELEGRAM_API_ID=...
# TELEGRAM_API_HASH=...
# TELEGRAM_SESSION=...
# DOWNLOADER_BOT_USERNAME=your_downloader_bot_without_at

FINDVID_BOT_USERNAME=fvidBot
# FINDVID_INLINE_BOT_USERNAME=fvid_try_bot
# FINDVID_IMAGE=ghcr.io/crearec/grok-mcp-findvid
```

The container exposes port **8800** (avoids colliding with crea-parks on **8796**). Health check:

```sh
curl -sS http://127.0.0.1:8800/health
```

**Tools:** `search`, `list_voiceovers`, `list_qualities`, `confirm_and_forward`.

#### Reverse proxy note (Findvid MCP)

The `findvid` container listens on port **8800** with endpoint path `/mcp`. Configure nginx to forward:

- `https://crearec.app/mcp/findvid` → `http://127.0.0.1:8800/mcp`

Create `/etc/nginx/snippets/grok-mcp-findvid.conf` and include it from `/etc/nginx/sites-available/default`:

```nginx
# /etc/nginx/snippets/grok-mcp-findvid.conf
# Findvid MCP (streamable-http transport) — Nikita agents

location = /mcp/findvid {
    proxy_pass http://127.0.0.1:8800/mcp;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

After merge, on the Debian host:

1. Point `FINDVID_SETTINGS_HOST_DIR` at the real downloader `config/` directory (or set API/session env vars).
2. Add the nginx snippet above and reload nginx.
3. Let CI deploy the new `findvid` service, or run `docker compose pull && docker compose up -d findvid`.


#### Telegram search MCP (CRE-32)

The `telegram` service exposes `telegram_search` and `telegram_get_photo` over the local tg-search API (`http://100.118.169.52:8787`, bearer token). Search stays text-only (no `ask` / LLM); photos are fetched on demand. GrokMCP containers on this host can already reach that Tailscale bind.

The bearer token must not be committed. Preferred location on the server is `/home/grok/tg-search/mcp-telegram.env` (readable by the `crearec` deploy user via ACL). Compose loads it as a second `env_file`. You may also set `TG_SEARCH_API_TOKEN` in `/home/crearec/grok-mcp/.env`.

The container exposes port **8798**. Health check:

```sh
curl -sS http://127.0.0.1:8798/health
```

**Tools:** `telegram_search` (query, optional `chat_ids`, `from`, `to`, `limit`; returns `has_photo` / `nearby[]`); `telegram_get_photo` (`chat_id`, `message_id` → MCP image content from tg-search JSON `data_base64`, with `cached` and structured `sync_in_progress` when nightly sync holds the session — see CreaRec/tg-search#10/#11). Deploy after tg-search `/photo` is live on the API container.

#### Media stack MCP

The `media` service talks to Sonarr (:8989), Radarr (:7878), Prowlarr (:9696), qBittorrent (:8080), and optionally Seerr/Jellyseerr (:5055) on the Tailscale debian host (`100.118.169.52` by default).

API keys and the qBittorrent password must not be committed. Preferred location on the server is `/home/grok/media-mcp/media.env` (readable by the `crearec` deploy user via ACL). Compose loads it as a second `env_file` with `required: false`, so deploy stays green before the file exists — the container starts and tools return config errors until secrets are present.

Example `/home/grok/media-mcp/media.env`:

```sh
SONARR_API_KEY=...
RADARR_API_KEY=...
PROWLARR_API_KEY=...
QBIT_USERNAME=...
QBIT_PASSWORD=...
# optional (SEERR_URL defaults to http://100.118.169.52:5055 when the key is set):
# SEERR_URL=http://100.118.169.52:5055
# SEERR_API_KEY=...
```

Upstream URLs and secrets come from `env_file` only (`.env` and/or `media.env`) — compose does not interpolate `SONARR_URL` / `RADARR_URL` / `PROWLARR_URL` / `QBIT_URL` / `SEERR_*` into `environment:`, so an empty host `.env` cannot blank them. Code defaults match Tailscale when unset. The container exposes port **8801**. Health check:

```sh
curl -sS http://127.0.0.1:8801/health
```

**Tools:** `media_lookup`, `media_library`, `release_search`, `arr_release_search`, `media_options`, `media_add`, `release_grab`, `queue_status`, `torrent_pause`, `torrent_resume`, `torrent_add`, `torrent_files`, `torrent_file_priority`, `torrent_set_category`, `torrent_recheck`, `manual_import`, `media_delete` (destructive; requires `confirm: true`).

#### Reverse proxy note (Telegram MCP)

The `telegram` container listens on port **8798** with endpoint path `/mcp`. Configure nginx to forward:

- `https://crearec.app/mcp/telegram` → `http://127.0.0.1:8798/mcp`

Create `/etc/nginx/snippets/grok-mcp-telegram.conf` and include it from `/etc/nginx/sites-available/default`:

```nginx
# /etc/nginx/snippets/grok-mcp-telegram.conf
# Telegram search MCP (streamable-http transport) — Nikita agents

location = /mcp/telegram/health {
    proxy_pass http://127.0.0.1:8798/health;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
}

location = /mcp/telegram/ {
    return 301 /mcp/telegram;
}

location = /mcp/telegram {
    proxy_pass http://127.0.0.1:8798/mcp;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

Note: as of 2026-10-20 the other GrokMCP nginx snippets are commented out in `sites-available/default`, so `https://crearec.app/mcp/*` currently 404s. Do not re-enable public MCP routes without an explicit security decision. Until then the tool is reachable on the host/Tailscale port 8798.

## Day-to-day operations

Deploy: merge to `main` (only changed images republish), or trigger manually via **Actions → CI/CD → Run workflow** on `main` to redeploy the existing image without code changes.

On the server (or via Portainer):

```sh
cd /home/crearec/grok-mcp
docker compose ps
docker compose logs -f apple-calendar
docker compose restart apple-calendar
```

### Synology indexer transformers cache

Folder rebuilds use a CPU `@xenova/transformers` embedder (`mixedbread-ai/mxbai-embed-large-v1`, ~337MB quantized). The image sets `TRANSFORMERS_CACHE=/app/.cache/transformers`; compose bind-mounts a host directory there so `docker compose up` recreates do not wipe the cache (a cold re-download mid-run can fail every dirty folder rebuild).

One-time on the Debian host (container `USER node` is uid 1000; `crearec` matches on debian-server):

```sh
mkdir -p /home/crearec/grok-mcp/cache/synology-indexer-transformers
chown crearec:crearec /home/crearec/grok-mcp/cache/synology-indexer-transformers
```

Optional override in `/home/crearec/grok-mcp/.env` (compose default is the path above):

```sh
SYNOLOGY_INDEXER_TRANSFORMERS_CACHE_HOST_PATH=/home/crearec/grok-mcp/cache/synology-indexer-transformers
```

Do **not** bake the model into the image — only persist the download cache.

### Synology indexer vision model (`VISION_MODEL` / `RUNPOD_IMAGE`)

Nightly GPU indexing pulls the Ollama vision model onto an ephemeral RunPod pod. The default is the official library tag **`qwen2.5vl:7b`** ([ollama.com/library/qwen2.5vl](https://ollama.com/library/qwen2.5vl)) — note **no hyphen** between `2.5` and `vl`. Hyphenated names like `qwen2.5-vl:7b` are not in the library and fail on pull. The library requires **Ollama ≥ 0.7.0**.

**`RUNPOD_IMAGE`:** Compose defaults to a **pinned** tag `ollama/ollama:0.34.2` (not floating `ollama/ollama` / `:latest`). RunPod Secure Cloud hosts often keep a stale cached `latest`; that shows up as an **immediate empty-body HTTP 404** on `POST /api/pull` within ~1s (while `GET /api/tags` still succeeds). That is the proxy/stale-image path — distinct from a registry missing-tag error, which arrives as NDJSON `{"error":"…file does not exist"}` on HTTP 200 after streaming starts. The indexer logs `GET /api/version` before each pull and retries once on transient 404/502/503/504.

**Migration (Debian `/home/crearec/grok-mcp/.env`):**

1. If `VISION_MODEL` is an old/hyphenated tag, set `VISION_MODEL=qwen2.5vl:7b` or delete the line.
2. If `RUNPOD_IMAGE=ollama/ollama` (unpinned), set `RUNPOD_IMAGE=ollama/ollama:0.34.2` or delete the line so compose’s pin applies. The indexer also rewrites bare `ollama/ollama` / `:latest` to `0.34.2` at runtime, but updating `.env` avoids confusion.
3. `docker compose up -d synology-indexer` (or wait for the next CI deploy).

Pulls use streaming `/api/pull` so RunPod’s HTTP proxy does not idle-timeout during the multi-GB download.

**Next nightly check:** Loki should show `runpod ollama version` with `ollama_version` ≥ `0.7.0`, then `runpod model pulled` for `qwen2.5vl:7b`. An empty-body 404 should appear at most once (retry), then succeed — or fail with a message that includes `ollama_version=` and the proxy hint.

### On-demand synology-indexer run

The indexer daemon sleeps until `INDEX_DAILY_AT` (default 21:00 America/Chicago). To kick one full index now without restarting the container or shifting the daily slot:

```sh
docker kill -s USR2 grok-mcp-synology-indexer
```

If a run is already in flight, the signal is ignored (logged) so GPU work never overlaps. After the manual run finishes, the daemon resumes waiting for the next `INDEX_DAILY_AT`.

### Synology indexer SMB 8.3 cleanup (CRE-16)

Every index run (including `SIGUSR2` / `RUN_ONCE`) starts with an idempotent pass that backfills `content_hash` in directories containing Windows 8.3 short names and deletes 8.3 `files` rows that SHA-256-match a same-directory long-name twin. See [servers/synology-indexer/README.md](../servers/synology-indexer/README.md).

One-off without a full index:

```sh
docker exec grok-mcp-synology-indexer node dist/index.js cleanup-83
```

## GitHub Actions secrets

| Secret | Purpose |
|--------|---------|
| `DEPLOY_SSH_KEY` | Private key for SSH deploy |
| `DEPLOY_HOST` | Tailscale IP or MagicDNS hostname of the server |
| `DEPLOY_USER` | SSH user |
| `TS_OAUTH_CLIENT_ID` | Tailscale OAuth client ID (Trust credentials) for ephemeral CI nodes |
| `TS_OAUTH_SECRET` | Tailscale OAuth client secret (Trust credentials) |

These are the **same secrets** used by CreaJarvis2. If already configured on your GitHub account, just add them to this repository.

Deploy joins the tailnet with `tag:ci` via [`tailscale/github-action`](https://github.com/tailscale/github-action), then SSHs to `DEPLOY_HOST`. Create the OAuth client under Tailscale **Settings → Trust credentials** (not legacy OAuth clients).

GHCR push and cleanup use the workflow `GITHUB_TOKEN` (`packages: write`). No extra registry secret is required for publish or for pruning old `sha-*` versions.

The deploy user needs Docker Compose without sudo.

## Adding more servers

This repo is a monorepo. To add a new MCP server:

1. Create `servers/your-server/` with Dockerfile, package.json, src/
2. Add path filters to `.github/workflows/ci-cd.yml`
3. Add service to `docker-compose.yml` with a different port
4. Update this doc and `.env.example`
