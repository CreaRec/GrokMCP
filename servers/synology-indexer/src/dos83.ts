/**
 * Windows 8.3 short-name (CIFS) detection and twin matching (CRE-16 / #27).
 *
 * CIFS mounts sometimes expose NAME~N.EXT alongside the real long name.
 * File Station Sharing.create does not resolve 8.3 paths, so those rows
 * must not become separate search hits when a long-name twin exists.
 */

/** Case-insensitive 8.3 basename: stem ≤8 before ~, generation 1–6, optional ≤3-char ext. */
const DOS83_BASENAME_RE = /^[^~]{1,8}~[0-9A-Z]{1,6}(\.[^.]{1,3})?$/i;

/**
 * Detect Windows 8.3 short basenames (CIFS duplicates of long names).
 * Examples: BKZZW3~2.PDF, BY3IVZ~I.PDF, GT50G8~Y.PDF, ABCDEF~1.
 * Does not match normal long names like receipt.pdf or Booking.com: ….pdf.
 * Avoids most long names that merely contain `~` (generation segment capped at 6).
 */
export function isDos83ShortBasename(name: string): boolean {
  const base = name.includes("/") ? name.slice(name.lastIndexOf("/") + 1) : name;
  return DOS83_BASENAME_RE.test(base);
}

export function synoBasename(synoPath: string): string {
  const idx = synoPath.lastIndexOf("/");
  return idx >= 0 ? synoPath.slice(idx + 1) : synoPath;
}

/** Parent directory of a syno_path (`/Documents/a/b.pdf` → `/Documents/a`). */
export function parentSynoDir(synoPath: string): string {
  const idx = synoPath.lastIndexOf("/");
  if (idx <= 0) return "/";
  return synoPath.slice(0, idx);
}

export interface TwinCandidate {
  synoPath: string;
  bytes: bigint;
  contentHash?: string | null;
  /** Present for walked files; used to compute SHA-256 when contentHash is missing. */
  absolutePath?: string;
  id?: string;
}

/**
 * Same-directory long-name siblings with equal byte size (excludes other 8.3 names).
 */
export function findLongNameSizeTwins(
  shortSynoPath: string,
  shortBytes: bigint,
  siblings: TwinCandidate[],
): TwinCandidate[] {
  const parent = parentSynoDir(shortSynoPath);
  return siblings.filter((s) => {
    if (s.synoPath === shortSynoPath) return false;
    if (parentSynoDir(s.synoPath) !== parent) return false;
    if (isDos83ShortBasename(synoBasename(s.synoPath))) return false;
    return s.bytes === shortBytes;
  });
}

export function contentHashesEqual(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

export interface TwinMatchResult {
  long: TwinCandidate;
  contentHash: string;
}

/**
 * Among size twins, pick the first whose SHA-256 matches `shortHash`.
 * `resolveHash` is called for candidates missing contentHash (backfill path).
 */
export async function matchLongNameTwinByHash(
  shortHash: string,
  sizeTwins: TwinCandidate[],
  resolveHash: (candidate: TwinCandidate) => Promise<string | null>,
): Promise<TwinMatchResult | null> {
  for (const candidate of sizeTwins) {
    let hash = candidate.contentHash ?? null;
    if (!hash) {
      hash = await resolveHash(candidate);
    }
    if (hash && contentHashesEqual(shortHash, hash)) {
      return { long: { ...candidate, contentHash: hash }, contentHash: hash };
    }
  }
  return null;
}

/**
 * Soft-delete guard: seeing a matched 8.3 twin must keep the long-name row alive.
 * Returns syno_paths that should receive last_seen_at (and never be treated as deleted).
 */
export function longPathsKeptByMatched83(longSynoPath: string): string[] {
  return [longSynoPath];
}

/**
 * Plan which DB file rows are 8.3 duplicates of a hash-matched long twin in the same directory.
 * Idempotent: only 8.3 rows with a proven long twin are listed for removal.
 */
export function planDos83DuplicateRemovals(
  rows: Array<{
    id: string;
    synoPath: string;
    bytes: bigint | null;
    contentHash: string | null;
  }>,
): Array<{ shortId: string; shortSynoPath: string; longId: string; longSynoPath: string }> {
  const byParent = new Map<string, typeof rows>();
  for (const row of rows) {
    const parent = parentSynoDir(row.synoPath);
    const list = byParent.get(parent);
    if (list) list.push(row);
    else byParent.set(parent, [row]);
  }

  const removals: Array<{
    shortId: string;
    shortSynoPath: string;
    longId: string;
    longSynoPath: string;
  }> = [];

  for (const siblings of byParent.values()) {
    const shorts = siblings.filter((r) => isDos83ShortBasename(synoBasename(r.synoPath)));
    const longs = siblings.filter((r) => !isDos83ShortBasename(synoBasename(r.synoPath)));

    for (const short of shorts) {
      if (short.bytes == null || !short.contentHash) continue;
      const twin = longs.find(
        (long) =>
          long.bytes === short.bytes &&
          long.contentHash != null &&
          contentHashesEqual(short.contentHash!, long.contentHash),
      );
      if (twin) {
        removals.push({
          shortId: short.id,
          shortSynoPath: short.synoPath,
          longId: twin.id,
          longSynoPath: twin.synoPath,
        });
      }
    }
  }

  return removals;
}

/**
 * Rows that should get content_hash backfilled: null hash, preferably in dirs that
 * contain an 8.3 name. When `onlyDirsWith83` is false, all null-hash rows are planned.
 */
export function planContentHashBackfill(
  rows: Array<{ id: string; synoPath: string; contentHash: string | null }>,
  options: { onlyDirsWith83?: boolean } = {},
): string[] {
  const onlyDirsWith83 = options.onlyDirsWith83 !== false;
  const dirsWith83 = new Set<string>();
  for (const row of rows) {
    if (isDos83ShortBasename(synoBasename(row.synoPath))) {
      dirsWith83.add(parentSynoDir(row.synoPath));
    }
  }

  const ids: string[] = [];
  for (const row of rows) {
    if (row.contentHash) continue;
    if (onlyDirsWith83 && !dirsWith83.has(parentSynoDir(row.synoPath))) continue;
    ids.push(row.id);
  }
  return ids;
}
