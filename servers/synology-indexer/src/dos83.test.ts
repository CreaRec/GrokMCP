import { describe, it, expect, vi } from "vitest";
import {
  isDos83ShortBasename,
  findLongNameSizeTwins,
  matchLongNameTwinByHash,
  planDos83DuplicateRemovals,
  planContentHashBackfill,
  parentSynoDir,
  longPathsKeptByMatched83,
  contentHashesEqual,
} from "./dos83.js";
import { shouldCreateFileShare, createFileShare } from "./share.js";
import { shouldMarkDirty, fileNeedsVision } from "./dirty.js";

describe("isDos83ShortBasename", () => {
  it("detects CRE-16 / #27 CIFS short names", () => {
    expect(isDos83ShortBasename("BKZZW3~2.PDF")).toBe(true);
    expect(isDos83ShortBasename("BY3IVZ~I.PDF")).toBe(true);
    expect(isDos83ShortBasename("GT50G8~Y.PDF")).toBe(true);
    expect(isDos83ShortBasename("/Documents/Archive/GN invite 2024/BKZZW3~2.PDF")).toBe(
      true,
    );
    expect(isDos83ShortBasename("ABCDEF~1")).toBe(true);
    expect(isDos83ShortBasename("song12~1.mp3")).toBe(true);
  });

  it("does not match normal long names (including those with ~ outside 8.3 shape)", () => {
    expect(isDos83ShortBasename("receipt.pdf")).toBe(false);
    expect(isDos83ShortBasename("Booking.com: Potwierdzenie.pdf")).toBe(false);
    expect(
      isDos83ShortBasename("Gmail - Fwd: Thank you for shopping at Walgreens..pdf"),
    ).toBe(false);
    // Generation segment longer than 6 → not 8.3
    expect(isDos83ShortBasename("my~document.pdf")).toBe(false);
    // Stem before ~ longer than 8
    expect(isDos83ShortBasename("LONGNAME1~1.PDF")).toBe(false);
  });
});

describe("findLongNameSizeTwins + matchLongNameTwinByHash", () => {
  const dir = "/Documents/Archive/GN invite 2024";
  const short = `${dir}/BKZZW3~2.PDF`;
  const long = `${dir}/Booking.com: Potwierdzenie.pdf`;
  const other = `${dir}/notes.txt`;
  const otherDir = `/Documents/other/BKZZW3~2.PDF`;

  it("finds same-dir long-name siblings with equal size", () => {
    const twins = findLongNameSizeTwins(short, 175857n, [
      { synoPath: short, bytes: 175857n },
      { synoPath: long, bytes: 175857n },
      { synoPath: other, bytes: 10n },
      { synoPath: `${dir}/BY3IVZ~I.PDF`, bytes: 175857n },
      { synoPath: otherDir, bytes: 175857n },
    ]);
    expect(twins.map((t) => t.synoPath)).toEqual([long]);
  });

  it("confirms twin with matching SHA-256 and rejects size-only collisions", async () => {
    const resolveHash = vi.fn(async (c: { synoPath: string }) => {
      if (c.synoPath === long) return "abc123";
      return "different";
    });

    const matched = await matchLongNameTwinByHash(
      "ABC123",
      [
        { synoPath: long, bytes: 175857n, contentHash: null },
        {
          synoPath: `${dir}/other-same-size.pdf`,
          bytes: 175857n,
          contentHash: null,
        },
      ],
      resolveHash,
    );
    expect(matched?.long.synoPath).toBe(long);
    expect(matched?.contentHash).toBe("abc123");
    expect(contentHashesEqual("ABC123", "abc123")).toBe(true);

    const noMatch = await matchLongNameTwinByHash(
      "abc123",
      [{ synoPath: long, bytes: 175857n, contentHash: "zzzz" }],
      async () => null,
    );
    expect(noMatch).toBeNull();
  });
});

describe("soft-delete guard for matched 8.3", () => {
  it("keeps the long-name path as seen (not a deletion of the long name)", () => {
    const long = "/Documents/Archive/GN invite 2024/Booking.com: Potwierdzenie.pdf";
    expect(longPathsKeptByMatched83(long)).toEqual([long]);
    expect(parentSynoDir(long)).toBe("/Documents/Archive/GN invite 2024");
  });
});

describe("Sharing.create guard for 8.3", () => {
  it("shouldCreateFileShare is false for 8.3 basenames", () => {
    expect(shouldCreateFileShare("/Documents/Archive/GN invite 2024/BKZZW3~2.PDF")).toBe(
      false,
    );
    expect(shouldCreateFileShare("/Documents/USA/Taxes/2026/FSA Receipts/receipt.pdf")).toBe(
      true,
    );
  });

  it("never calls Sharing.create for 8.3 names", async () => {
    const sharingCreate = vi.fn(async () => "https://nas.example/sharing/x");
    const url = await createFileShare({
      synoPath: "/Documents/Archive/GN invite 2024/GT50G8~Y.PDF",
      dsmHost: "https://nas.example:5001",
      dsmShareUser: "user",
      dsmSharePassword: "secret",
      sharingCreate,
    });
    expect(url).toBeNull();
    expect(sharingCreate).not.toHaveBeenCalled();
  });

  it("calls Sharing.create for long names when wired", async () => {
    const sharingCreate = vi.fn(async () => "https://nas.example/sharing/y");
    const url = await createFileShare({
      synoPath: "/Documents/Archive/GN invite 2024/Booking.com: Potwierdzenie.pdf",
      dsmHost: "https://nas.example:5001",
      dsmShareUser: "user",
      dsmSharePassword: "secret",
      sharingCreate,
    });
    expect(url).toBe("https://nas.example/sharing/y");
    expect(sharingCreate).toHaveBeenCalledTimes(1);
  });
});

describe("missing-embedding rule never re-dirties 8.3", () => {
  it("keeps known twins and any 8.3 on skipped_83", () => {
    const incomplete = {
      id: "short-id",
      contentHash: "same-hash",
      hasEmbedding: false,
      description: null,
    };
    for (const name of ["BKZZW3~2.PDF", "BY3IVZ~I.PDF", "GT50G8~Y.PDF"] as const) {
      const result = shouldMarkDirty(incomplete, "same-hash", name);
      expect(result.dirty).toBe(false);
      expect(result.reason).toBe("skipped_83");
      expect(fileNeedsVision(true, name)).toBe(false);
    }
  });

  it("still marks receipt.pdf dirty when incomplete", () => {
    const result = shouldMarkDirty(
      {
        id: "receipt-id",
        contentHash: "receipt-hash",
        hasEmbedding: false,
        description: null,
      },
      "receipt-hash",
      "receipt.pdf",
    );
    expect(result.dirty).toBe(true);
    expect(result.reason).toBe("incomplete");
  });
});

describe("planDos83DuplicateRemovals idempotency", () => {
  const dir = "/Documents/USA/Taxes/2026/FSA Receipts";
  const rows = [
    {
      id: "short-1",
      synoPath: `${dir}/GT50G8~Y.PDF`,
      bytes: 377540n,
      contentHash: "hash-walgreens",
    },
    {
      id: "long-1",
      synoPath: `${dir}/Gmail - Fwd: Thank you for shopping at Walgreens..pdf`,
      bytes: 377540n,
      contentHash: "hash-walgreens",
    },
    {
      id: "receipt",
      synoPath: `${dir}/receipt.pdf`,
      bytes: 100n,
      contentHash: "hash-receipt",
    },
    {
      id: "short-orphan",
      synoPath: `${dir}/ORPHAN~1.PDF`,
      bytes: 50n,
      contentHash: "hash-orphan",
    },
  ];

  it("removes only hash-matched 8.3 twins", () => {
    const plan = planDos83DuplicateRemovals(rows);
    expect(plan).toEqual([
      {
        shortId: "short-1",
        shortSynoPath: `${dir}/GT50G8~Y.PDF`,
        longId: "long-1",
        longSynoPath: `${dir}/Gmail - Fwd: Thank you for shopping at Walgreens..pdf`,
      },
    ]);
  });

  it("is idempotent when the short row is already gone", () => {
    const withoutShort = rows.filter((r) => r.id !== "short-1");
    expect(planDos83DuplicateRemovals(withoutShort)).toEqual([]);
  });

  it("does not remove 8.3 when long twin lacks content_hash", () => {
    const pending = [
      {
        id: "short-1",
        synoPath: `${dir}/GT50G8~Y.PDF`,
        bytes: 377540n,
        contentHash: "hash-walgreens",
      },
      {
        id: "long-1",
        synoPath: `${dir}/Gmail - Fwd: Thank you for shopping at Walgreens..pdf`,
        bytes: 377540n,
        contentHash: null,
      },
    ];
    expect(planDos83DuplicateRemovals(pending)).toEqual([]);
  });
});

describe("planContentHashBackfill", () => {
  it("targets null-hash rows in directories that contain 8.3 names", () => {
    const dir = "/Documents/Archive/GN invite 2024";
    const ids = planContentHashBackfill(
      [
        {
          id: "long-null",
          synoPath: `${dir}/Booking.com: Potwierdzenie.pdf`,
          contentHash: null,
        },
        {
          id: "short",
          synoPath: `${dir}/BKZZW3~2.PDF`,
          contentHash: "already",
        },
        {
          id: "elsewhere",
          synoPath: "/Documents/other/file.pdf",
          contentHash: null,
        },
      ],
      { onlyDirsWith83: true },
    );
    expect(ids).toEqual(["long-null"]);
  });

  it("can backfill all missing hashes when onlyDirsWith83 is false", () => {
    const ids = planContentHashBackfill(
      [
        { id: "a", synoPath: "/Documents/a.pdf", contentHash: null },
        { id: "b", synoPath: "/Documents/b.pdf", contentHash: "x" },
      ],
      { onlyDirsWith83: false },
    );
    expect(ids).toEqual(["a"]);
  });
});
