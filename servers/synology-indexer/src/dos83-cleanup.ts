import type { PrismaClient } from "@prisma/client";
import {
  isDos83ShortBasename,
  parentSynoDir,
  planContentHashBackfill,
  planDos83DuplicateRemovals,
  synoBasename,
} from "./dos83.js";
import { hashFile } from "./hasher.js";
import { logInfo, logErrorWithCause } from "./telemetry.js";

export interface Dos83MaintenanceStats {
  backfilled: number;
  removedDuplicates: number;
  errors: number;
}

export interface Dos83MaintenanceDeps {
  hashFile?: (absolutePath: string) => Promise<string>;
  absolutePathForSyno: (synoPath: string) => string;
  /** When true, backfill every null content_hash (still idempotent). Default: dirs with 8.3 only. */
  backfillAllMissingHashes?: boolean;
}

/**
 * Idempotent maintenance (CRE-16):
 * 1. Backfill content_hash for long-name rows missing it (dirs that contain 8.3 names,
 *    or all null hashes when backfillAllMissingHashes is set).
 * 2. Delete files rows whose basename is 8.3 and that hash-match a same-dir long twin
 *    (embeddings live on the files row — deleting the row removes the duplicate hit).
 *
 * Safe to re-run; no document contents or secrets are logged.
 */
export async function runDos83Maintenance(
  db: PrismaClient,
  deps: Dos83MaintenanceDeps,
): Promise<Dos83MaintenanceStats> {
  const stats: Dos83MaintenanceStats = {
    backfilled: 0,
    removedDuplicates: 0,
    errors: 0,
  };
  const hashFn = deps.hashFile ?? hashFile;

  const rows = await db.file.findMany({
    where: { deletedAt: null },
    select: {
      id: true,
      synoPath: true,
      bytes: true,
      contentHash: true,
    },
  });

  const backfillIds = planContentHashBackfill(
    rows.map((r) => ({
      id: r.id,
      synoPath: r.synoPath,
      contentHash: r.contentHash,
    })),
    { onlyDirsWith83: !deps.backfillAllMissingHashes },
  );

  const rowById = new Map(rows.map((r) => [r.id, r]));

  for (const id of backfillIds) {
    const row = rowById.get(id);
    if (!row) continue;
    try {
      const absolutePath = deps.absolutePathForSyno(row.synoPath);
      const hash = await hashFn(absolutePath);
      await db.file.update({
        where: { id: row.id },
        data: { contentHash: hash },
      });
      row.contentHash = hash;
      stats.backfilled++;
    } catch (err) {
      logErrorWithCause("content_hash backfill failed", err, {
        syno_path: row.synoPath,
      });
      stats.errors++;
    }
  }

  if (stats.backfilled > 0) {
    logInfo("content_hash backfill complete", { backfilled: stats.backfilled });
  }

  // Refresh hashes after backfill for removal planning.
  const refreshed = rows.map((r) => ({
    id: r.id,
    synoPath: r.synoPath,
    bytes: r.bytes,
    contentHash: r.contentHash,
  }));

  // Also hash any 8.3 rows still missing content_hash so they can match.
  for (const row of refreshed) {
    if (!isDos83ShortBasename(synoBasename(row.synoPath))) continue;
    if (row.contentHash) continue;
    try {
      const absolutePath = deps.absolutePathForSyno(row.synoPath);
      const hash = await hashFn(absolutePath);
      await db.file.update({
        where: { id: row.id },
        data: { contentHash: hash },
      });
      row.contentHash = hash;
      stats.backfilled++;
    } catch (err) {
      logErrorWithCause("8.3 content_hash backfill failed", err, {
        syno_path: row.synoPath,
      });
      stats.errors++;
    }
  }

  const removals = planDos83DuplicateRemovals(refreshed);
  for (const removal of removals) {
    try {
      await db.file.delete({ where: { id: removal.shortId } });
      stats.removedDuplicates++;
      logInfo("removed 8.3 duplicate file row", {
        syno_path: removal.shortSynoPath,
        twin_syno_path: removal.longSynoPath,
      });
    } catch (err) {
      logErrorWithCause("8.3 duplicate removal failed", err, {
        syno_path: removal.shortSynoPath,
      });
      stats.errors++;
    }
  }

  if (removals.length === 0) {
    logInfo("8.3 duplicate cleanup: nothing to remove");
  } else {
    logInfo("8.3 duplicate cleanup complete", {
      removed: stats.removedDuplicates,
    });
  }

  return stats;
}

/** Directories (syno parent paths) that contain at least one walked 8.3 basename. */
export function dirsContaining83FromWalk(
  files: Array<{ synoPath: string }>,
): Set<string> {
  const dirs = new Set<string>();
  for (const file of files) {
    if (isDos83ShortBasename(synoBasename(file.synoPath))) {
      dirs.add(parentSynoDir(file.synoPath));
    }
  }
  return dirs;
}
