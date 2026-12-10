import { classifyFileRoute } from "./file-route.js";
import { isDos83ShortBasename } from "./dos83.js";

export { isDos83ShortBasename } from "./dos83.js";

export interface ExistingFileRow {
  id: string;
  contentHash: string | null;
  hasEmbedding: boolean;
  description: string | null;
  /** Persisted always-skip marker; cleared when route becomes supported. */
  notSupported?: boolean;
}

export interface DirtyDecision {
  dirty: boolean;
  reason:
    | "new"
    | "hash_missing"
    | "hash_changed"
    | "incomplete"
    | "skipped_83"
    | "not_supported"
    | "clean";
}

/** Vision result is complete only when both embedding and description exist. */
export function hasCompleteVisionResult(row: ExistingFileRow): boolean {
  return Boolean(row.hasEmbedding && row.description);
}

/** True when classifyFileRoute would always skip this basename (mp3/wav/unknown binary/…). */
export function isNotSupportedRoute(fileBasename: string): boolean {
  return classifyFileRoute(fileBasename) === "skip";
}

export function shouldMarkDirty(
  existingRow: ExistingFileRow | null,
  newHash: string,
  fileBasename?: string,
): DirtyDecision {
  // CRE-16 / #27: never re-dirty 8.3 names (matched twins are dropped; unmatched
  // stay dirty=false so the missing-embedding rule cannot queue them for vision).
  if (fileBasename !== undefined && isDos83ShortBasename(fileBasename)) {
    return { dirty: false, reason: "skipped_83" };
  }

  // Always-skip types: never dirty for incomplete vision; persist as notSupported in the run.
  if (fileBasename !== undefined && isNotSupportedRoute(fileBasename)) {
    return { dirty: false, reason: "not_supported" };
  }

  if (!existingRow) {
    return { dirty: true, reason: "new" };
  }

  if (!existingRow.contentHash) {
    if (hasCompleteVisionResult(existingRow)) {
      return { dirty: false, reason: "clean" };
    }
    return { dirty: true, reason: "hash_missing" };
  }

  if (existingRow.contentHash !== newHash) {
    return { dirty: true, reason: "hash_changed" };
  }

  // Same bytes as last hash, but vision never finished (e.g. RunPod start failed
  // after dirty was set). Keep dirty so the next run retries embedding.
  if (!hasCompleteVisionResult(existingRow)) {
    return { dirty: true, reason: "incomplete" };
  }

  return { dirty: false, reason: "clean" };
}

export function shouldRebuildFolder(dirtyChildIds: Set<string>, childFileIds: string[]): boolean {
  for (const childId of childFileIds) {
    if (dirtyChildIds.has(childId)) {
      return true;
    }
  }
  return false;
}

export function getParentFolderPaths(synoPath: string): string[] {
  const parts = synoPath.split("/").filter(Boolean);
  const parents: string[] = [];

  for (let i = 1; i < parts.length; i++) {
    parents.push("/" + parts.slice(0, i).join("/"));
  }

  return parents;
}

/** Direct parent folder for a file syno_path (the folder whose child list changes). */
export function getDirectParentFolderPath(synoPath: string): string | null {
  const parents = getParentFolderPaths(synoPath);
  return parents.length > 0 ? parents[parents.length - 1]! : null;
}

/** True when a dirty file should go through vision/GPU (8.3 names and always-skip are excluded). */
export function fileNeedsVision(fileDirty: boolean, fileBasename: string): boolean {
  return fileDirty && !isDos83ShortBasename(fileBasename) && !isNotSupportedRoute(fileBasename);
}

export interface AbortCheckResult {
  shouldAbort: boolean;
  reason: "zero_seen" | "less_than_half" | "ok";
}

export function shouldAbortSoftDelete(
  seenFileCount: number,
  previousNonDeletedCount: number,
): AbortCheckResult {
  if (seenFileCount === 0) {
    return { shouldAbort: true, reason: "zero_seen" };
  }

  if (previousNonDeletedCount > 0) {
    const halfPreviousCount = Math.floor(previousNonDeletedCount / 2);
    if (seenFileCount < halfPreviousCount) {
      return { shouldAbort: true, reason: "less_than_half" };
    }
  }

  return { shouldAbort: false, reason: "ok" };
}

/**
 * True when a non-deleted row should be soft-deleted after a full successful scan.
 * NULL last_seen_at is legacy (pre-column) and must count as stale — SQL `NULL < x` is not true.
 */
export function isStaleForSoftDelete(
  lastSeenAt: Date | null,
  runStart: Date,
): boolean {
  return lastSeenAt === null || lastSeenAt < runStart;
}

export function isEligibleForHardDelete(deletedAt: Date | null, now: Date): boolean {
  if (!deletedAt) return false;
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
  return now.getTime() - deletedAt.getTime() >= thirtyDaysMs;
}

export function shouldUndelete(
  existing: ExistingFileRow & { deletedAt: Date | null },
  newHash: string,
  fileBasename?: string,
): { undelete: boolean; dirty: boolean; reason: string } {
  if (!existing.deletedAt) {
    const decision = shouldMarkDirty(existing, newHash, fileBasename);
    return { undelete: false, dirty: decision.dirty, reason: decision.reason };
  }

  const decision = shouldMarkDirty(existing, newHash, fileBasename);
  return { undelete: true, dirty: decision.dirty, reason: `undeleted_${decision.reason}` };
}
