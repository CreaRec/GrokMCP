import { basename } from "node:path";
import { isDos83ShortBasename } from "./dos83.js";
import { logInfo } from "./telemetry.js";

/**
 * File Station Sharing.create must never run for Windows 8.3 short names —
 * DSM does not resolve NAME~N.EXT paths, so share_url would stay null.
 */
export function shouldCreateFileShare(synoPath: string): boolean {
  return !isDos83ShortBasename(basename(synoPath));
}

export interface CreateFileShareOptions {
  synoPath: string;
  dsmHost: string | null;
  dsmShareUser: string | null;
  dsmSharePassword: string | null;
  /**
   * Optional injectable Sharing.create implementation (tests / future DSM client).
   * Never invoked for 8.3 short names.
   */
  sharingCreate?: (synoPath: string) => Promise<string>;
}

/**
 * Create a File Station share link for an indexed path.
 *
 * Safe option for unmatched 8.3 names: callers may still upsert a files row
 * (dirty=false / skipped_83), but this function always returns null for 8.3
 * and never calls Sharing.create.
 *
 * Without DSM credentials (or when no sharingCreate is wired), returns null.
 * Passwords are never logged.
 */
export async function createFileShare(
  options: CreateFileShareOptions,
): Promise<string | null> {
  if (!shouldCreateFileShare(options.synoPath)) {
    logInfo("skipping Sharing.create for 8.3 short name", {
      syno_path: options.synoPath,
    });
    return null;
  }

  if (!options.dsmHost || !options.dsmShareUser || !options.dsmSharePassword) {
    return null;
  }

  if (!options.sharingCreate) {
    // Credentials are reserved for a future DSM client; avoid silent API calls here.
    return null;
  }

  return options.sharingCreate(options.synoPath);
}
