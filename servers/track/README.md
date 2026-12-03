# Track MCP

Package tracking MCP server (FedEx / UPS / USPS). Ships the MCP `track` tool, carrier auto-detect, unified response model, provider registry, OAuth token cache, short result cache, and retries. Live **USPS Tracking v3r2** provider is included (CRE-26). FedEx (CRE-24) and UPS (CRE-25) providers are follow-ups.

## Tools

### `track`

Track one or more packages.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `trackingNumbers` | string \| string[] | one of | Tracking number(s) |
| `trackingNumber` | string \| string[] | one of | Alias for `trackingNumbers` |
| `carrier` | `fedex` \| `ups` \| `usps` | no | Override auto-detect |

**Auto-detect rules**

- UPS: `1Z` + 16 alphanumeric
- FedEx: 12 / 15 / 20 / 22 digits
- USPS: 20–22 digit IMpb starting with `9` (commonly `92`–`95`), `420`+ZIP–prefixed barcodes, or S10 `XX123456789US`
- Ambiguous (e.g. 22 digits starting with `9`): try configured providers in order, or return candidate list

**Unified result fields:** `carrier`, `trackingNumber`, `status` (`pre_transit` \| `in_transit` \| `out_for_delivery` \| `delivered` \| `exception` \| `unknown`) + `statusRaw`, `service`, `lastLocation`, `estimatedDelivery` / `deliveredAt`, `signedBy`, `events[]` (ISO time with TZ, location, description, optional `code`).

## Environment

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `USPS_CLIENT_ID` | For USPS | — | USPS Consumer Key (Developer Portal / COP app credentials) |
| `USPS_CLIENT_SECRET` | For USPS | — | USPS Consumer Secret |
| `USPS_BASE_URL` | No | `https://apis.usps.com` | Override host (TEM: `https://apis-tem.usps.com`) |
| `TRACK_STUB_ENABLED` | No | off | Enable fixture/stub provider (tests / local smoke only) |
| `TRACK_RESULT_CACHE_TTL_MS` | No | `180000` | In-memory result cache TTL |
| `TRACK_HTTP_TIMEOUT_MS` | No | `15000` | Carrier HTTP timeout (OAuth + tracking) |
| `TRACK_MAX_RETRIES` | No | `2` | Retries for transient 429/5xx/timeouts |
| `PORT` | No | `8802` | HTTP listen port |
| `HOST` | No | `0.0.0.0` | HTTP bind address |

USPS activates automatically when both `USPS_CLIENT_ID` and `USPS_CLIENT_SECRET` are set. Otherwise the existing `no_provider` error is returned (unless `TRACK_STUB_ENABLED=1`). Carrier secrets are read from env only — never logged.

OpenTelemetry variables match other GrokMCP servers (`OTEL_EXPORTER_OTLP_ENDPOINT`, etc.).

### USPS notes

- OAuth: `POST {USPS_BASE_URL}/oauth2/v3/token` with JSON `{grant_type, client_id, client_secret}`; token cached (~8h) with refresh-before-expiry and one retry on HTTP 401.
- Tracking (default): `POST {USPS_BASE_URL}/tracking/v3r2/tracking` with JSON body `[{"trackingNumber":"..."}]` (Bearer). Response is an array of per-number results; per-item errors (e.g. code `150004`) map to `not_found`. New USPS apps only get Tracking **v3r2** scope — legacy `GET /tracking/v3/...` returns `invalid_oauth_scope`. Read-only.
- Keys: [USPS Getting Started](https://developers.usps.com/getting-started) → My Apps → Consumer Key / Secret. Spec/examples: [Tracking 3.2](https://developers.usps.com/trackingv3r2), [USPS/api-examples](https://github.com/USPS/api-examples).

## Development

```bash
cp .env.example .env
# optional local smoke:
# echo TRACK_STUB_ENABLED=1 >> .env
# or set USPS_CLIENT_ID / USPS_CLIENT_SECRET for live USPS
npm install
npm test
npm run build
npm run dev:http
curl -sS http://127.0.0.1:8802/health
```

## Out of scope (this package)

- FedEx / UPS live providers (CRE-24/25)
- docker-compose service, deploy jobs, bridge/connector (CRE-38)

## License

MIT
