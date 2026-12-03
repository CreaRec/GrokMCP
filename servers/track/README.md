# Track MCP

Shared core for package tracking (FedEx / UPS / USPS) as a Model Context Protocol server. This package ships the MCP `track` tool, carrier auto-detect, unified response model, provider registry, OAuth token cache helpers, short result cache, and retries. Real carrier providers are added in CRE-24 (FedEx), CRE-25 (UPS), and CRE-26 (USPS).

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
- USPS: 20–22 digits starting with `9`, or S10 `XX123456789US`
- Ambiguous (e.g. 22 digits starting with `9`): try configured providers in order, or return candidate list

**Unified result fields:** `carrier`, `trackingNumber`, `status` (`pre_transit` \| `in_transit` \| `out_for_delivery` \| `delivered` \| `exception` \| `unknown`) + `statusRaw`, `service`, `lastLocation`, `estimatedDelivery` / `deliveredAt`, `signedBy`, `events[]` (ISO time with TZ, location, description).

## Environment

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `TRACK_STUB_ENABLED` | No | off | Enable fixture/stub provider (tests / local smoke only) |
| `TRACK_RESULT_CACHE_TTL_MS` | No | `180000` | In-memory result cache TTL |
| `TRACK_HTTP_TIMEOUT_MS` | No | `15000` | Carrier HTTP timeout (for future providers) |
| `TRACK_MAX_RETRIES` | No | `2` | Retries for transient 429/5xx/timeouts |
| `PORT` | No | `8802` | HTTP listen port |
| `HOST` | No | `0.0.0.0` | HTTP bind address |

Carrier API secrets belong to provider modules (CRE-24/25/26) and are read from env only — never logged.

OpenTelemetry variables match other GrokMCP servers (`OTEL_EXPORTER_OTLP_ENDPOINT`, etc.).

## Development

```bash
cp .env.example .env
# optional local smoke:
# echo TRACK_STUB_ENABLED=1 >> .env
npm install
npm test
npm run build
npm run dev:http
curl -sS http://127.0.0.1:8802/health
```

## Out of scope (this ticket)

- FedEx / UPS / USPS live providers (CRE-24/25/26)
- docker-compose service, deploy jobs, bridge/connector (CRE-38)

## License

MIT
