# synology-indexer

Daily daemon that walks the CIFS Documents mount, hashes files, describes dirty ones with vision/Docling, and embeds into the Synology pgvector database used by `servers/synology`.

## SMB 8.3 short-name dedupe (CRE-16)

CIFS sometimes exposes Windows 8.3 names (`NAME~N.EXT`, e.g. `BKZZW3~2.PDF`) next to the real long filename. File Station `Sharing.create` does not resolve 8.3 paths, so a separate `files` row would get `share_url = null` and become a useless search hit.

### Behaviour

1. **Detect** 8.3 basenames with a case-insensitive regex (`stem≤8` + `~` + generation + optional ≤3-char ext).
2. **Match** same-directory long-name siblings by **size**, then confirm with **SHA-256** (`content_hash`).
3. **Matched twin:** do not create/keep an 8.3 `files` row; never call `Sharing.create`; treat the long-name path as still present for soft-delete (`last_seen_at` on the long row).
4. **Unmatched 8.3 (safe option):** upsert a row with `dirty=false` (`skipped_83`) so the missing-embedding rule never re-queues vision, and **skip** `Sharing.create`. MCP search already ignores null `share_url`. Prefer remounting/fixing CIFS so the long name appears.
5. **`receipt.pdf`** and other non-8.3 incomplete files stay eligible for dirty/vision as before.

### Cleanup / backfill after deploy

Runs **automatically at the start of every index run** (scheduled, `RUN_ONCE=1`, or `SIGUSR2`):

1. Backfill `content_hash` for rows in directories that contain an 8.3 basename (idempotent).
2. Delete 8.3 `files` rows that hash-match a same-dir long-name twin (embeddings live on the row).

One-off without a full index:

```sh
docker exec grok-mcp-synology-indexer node dist/index.js cleanup-83
```

Optional: set `BACKFILL_ALL_CONTENT_HASHES=1` for that command to hash every null `content_hash` (not only dirs with 8.3 names).

No file contents or DSM passwords are logged.

## Commands

| Mode | How |
|------|-----|
| Daemon (default) | `node dist/index.js` — sleep until `INDEX_DAILY_AT`, then index |
| Single index | `RUN_ONCE=1 node dist/index.js` |
| Manual kick | `docker kill -s USR2 grok-mcp-synology-indexer` |
| 8.3 cleanup only | `node dist/index.js cleanup-83` |

## Development

```sh
cd servers/synology-indexer
npm ci
npm test
npm run build
```

Tests are offline (no NAS / DSM network).
