import type { PrismaClient } from "@prisma/client";
import {
  findLongNameSizeTwins,
  isDos83ShortBasename,
  matchLongNameTwinByHash,
  parentSynoDir,
  synoBasename,
  type TwinCandidate,
} from "./dos83.js";
import { hashFile } from "./hasher.js";
import { logInfo, logErrorWithCause } from "./telemetry.js";

export interface WalkFileLike {
  absolutePath: string;
  synoPath: string;
  bytes: bigint;
}

export interface Dos83ResolveResult {
  /** True when a same-dir long-name twin matched by size + SHA-256. */
  matched: boolean;
  shortHash: string;
  longSynoPath?: string;
  longId?: string;
  contentHash?: string;
}

/**
 * Resolve an 8.3 walked file against same-directory long-name twins (walk + DB).
 * On match: touch the long-name row (last_seen_at + content_hash), delete any 8.3 row.
 * Caller must skip creating/updating an 8.3 files row when matched=true.
 */
export async function resolveWalkedDos83File(options: {
  file: WalkFileLike;
  walkSiblings: WalkFileLike[];
  db: PrismaClient;
  now: Date;
  hashFile?: (absolutePath: string) => Promise<string>;
  absolutePathForSyno: (synoPath: string) => string;
}): Promise<Dos83ResolveResult> {
  const hashFn = options.hashFile ?? hashFile;
  const { file, db, now } = options;

  const shortHash = await hashFn(file.absolutePath);

  const walkTwins = findLongNameSizeTwins(
    file.synoPath,
    file.bytes,
    options.walkSiblings.map((s) => ({
      synoPath: s.synoPath,
      bytes: s.bytes,
      absolutePath: s.absolutePath,
    })),
  );

  const parent = parentSynoDir(file.synoPath);
  const dbRows = await db.file.findMany({
    where: {
      deletedAt: null,
      bytes: file.bytes,
      synoPath: { startsWith: `${parent}/` },
    },
    select: {
      id: true,
      synoPath: true,
      bytes: true,
      contentHash: true,
    },
  });

  const dbTwins: TwinCandidate[] = [];
  for (const row of dbRows) {
    if (row.synoPath === file.synoPath) continue;
    if (parentSynoDir(row.synoPath) !== parent) continue;
    if (isDos83ShortBasename(synoBasename(row.synoPath))) continue;
    if (row.bytes == null) continue;
    dbTwins.push({
      id: row.id,
      synoPath: row.synoPath,
      bytes: row.bytes,
      contentHash: row.contentHash,
      absolutePath: options.absolutePathForSyno(row.synoPath),
    });
  }

  // Prefer walked twins (fresh paths), then DB-only long names (CIFS showed only 8.3).
  const seenPaths = new Set<string>();
  const candidates: TwinCandidate[] = [];
  for (const c of [...walkTwins, ...dbTwins]) {
    if (seenPaths.has(c.synoPath)) continue;
    seenPaths.add(c.synoPath);
    candidates.push(c);
  }

  const match = await matchLongNameTwinByHash(shortHash, candidates, async (candidate) => {
    if (!candidate.absolutePath) return null;
    try {
      return await hashFn(candidate.absolutePath);
    } catch (err) {
      logErrorWithCause("twin hash failed", err, { syno_path: candidate.synoPath });
      return null;
    }
  });

  if (!match) {
    return { matched: false, shortHash };
  }

  const long = match.long;
  try {
    if (long.id) {
      await db.file.update({
        where: { id: long.id },
        data: {
          lastSeenAt: now,
          contentHash: match.contentHash,
          deletedAt: null,
        },
      });
    } else {
      // Walked twin not yet upserted this run — still record path for soft-delete guard
      // via caller; hash backfill happens when the long name is processed.
      await db.file.updateMany({
        where: { synoPath: long.synoPath, deletedAt: null },
        data: {
          lastSeenAt: now,
          contentHash: match.contentHash,
        },
      });
    }

    const deleted = await db.file.deleteMany({
      where: { synoPath: file.synoPath },
    });
    if (deleted.count > 0) {
      logInfo("dropped 8.3 row after twin match", {
        syno_path: file.synoPath,
        twin_syno_path: long.synoPath,
      });
    } else {
      logInfo("skipped 8.3 upsert; long-name twin matched", {
        syno_path: file.synoPath,
        twin_syno_path: long.synoPath,
      });
    }
  } catch (err) {
    logErrorWithCause("8.3 twin resolve persist failed", err, {
      syno_path: file.synoPath,
    });
  }

  return {
    matched: true,
    shortHash,
    longSynoPath: long.synoPath,
    longId: long.id,
    contentHash: match.contentHash,
  };
}

/** Group walked files by parent syno directory for twin lookup. */
export function groupWalkFilesByParentDir<T extends { synoPath: string }>(
  files: T[],
): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const file of files) {
    const parent = parentSynoDir(file.synoPath);
    const list = map.get(parent);
    if (list) list.push(file);
    else map.set(parent, [file]);
  }
  return map;
}
