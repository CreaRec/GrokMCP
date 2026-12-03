import { describe, it, expect, vi, beforeEach } from "vitest";
import { runDos83Maintenance } from "./dos83-cleanup.js";
import { planDos83DuplicateRemovals } from "./dos83.js";

function mockDb(rows: Array<{
  id: string;
  synoPath: string;
  bytes: bigint | null;
  contentHash: string | null;
}>) {
  const store = rows.map((r) => ({ ...r }));
  return {
    file: {
      findMany: vi.fn(async () => store.map((r) => ({ ...r }))),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: { contentHash: string } }) => {
        const row = store.find((r) => r.id === where.id);
        if (row && data.contentHash) row.contentHash = data.contentHash;
        return row;
      }),
      delete: vi.fn(async ({ where }: { where: { id: string } }) => {
        const idx = store.findIndex((r) => r.id === where.id);
        if (idx >= 0) store.splice(idx, 1);
        return { id: where.id };
      }),
    },
    _store: store,
  };
}

describe("runDos83Maintenance", () => {
  const dir = "/Documents/Archive/GN invite 2024";
  const hashFn = vi.fn(async (path: string) => {
    if (path.includes("Potwierdzenie")) return "hash-booking";
    if (path.includes("BKZZW3")) return "hash-booking";
    return "other";
  });

  beforeEach(() => {
    hashFn.mockClear();
  });

  it("backfills long-name content_hash then removes matched 8.3 row", async () => {
    const db = mockDb([
      {
        id: "short",
        synoPath: `${dir}/BKZZW3~2.PDF`,
        bytes: 175857n,
        contentHash: "hash-booking",
      },
      {
        id: "long",
        synoPath: `${dir}/Booking.com: Potwierdzenie.pdf`,
        bytes: 175857n,
        contentHash: null,
      },
    ]);

    const stats = await runDos83Maintenance(db as never, {
      hashFile: hashFn,
      absolutePathForSyno: (synoPath) => `/mnt${synoPath}`,
    });

    expect(stats.backfilled).toBe(1);
    expect(stats.removedDuplicates).toBe(1);
    expect(db._store.map((r) => r.id)).toEqual(["long"]);
    expect(db._store[0]!.contentHash).toBe("hash-booking");
  });

  it("is idempotent when duplicates are already gone", async () => {
    const db = mockDb([
      {
        id: "long",
        synoPath: `${dir}/Booking.com: Potwierdzenie.pdf`,
        bytes: 175857n,
        contentHash: "hash-booking",
      },
    ]);

    const first = await runDos83Maintenance(db as never, {
      hashFile: hashFn,
      absolutePathForSyno: (synoPath) => `/mnt${synoPath}`,
    });
    const second = await runDos83Maintenance(db as never, {
      hashFile: hashFn,
      absolutePathForSyno: (synoPath) => `/mnt${synoPath}`,
    });

    expect(first.removedDuplicates).toBe(0);
    expect(second.removedDuplicates).toBe(0);
    expect(planDos83DuplicateRemovals(db._store)).toEqual([]);
  });

  it("does not touch receipt.pdf when cleaning FSA Receipts twins", async () => {
    const fsa = "/Documents/USA/Taxes/2026/FSA Receipts";
    const db = mockDb([
      {
        id: "short",
        synoPath: `${fsa}/GT50G8~Y.PDF`,
        bytes: 377540n,
        contentHash: "hash-w",
      },
      {
        id: "long",
        synoPath: `${fsa}/Gmail - Fwd: Thank you for shopping at Walgreens..pdf`,
        bytes: 377540n,
        contentHash: "hash-w",
      },
      {
        id: "receipt",
        synoPath: `${fsa}/receipt.pdf`,
        bytes: 12n,
        contentHash: null,
      },
    ]);

    await runDos83Maintenance(db as never, {
      hashFile: async () => "hash-w",
      absolutePathForSyno: (synoPath) => `/mnt${synoPath}`,
    });

    expect(db._store.some((r) => r.id === "receipt")).toBe(true);
    expect(db._store.some((r) => r.id === "short")).toBe(false);
    expect(db._store.some((r) => r.id === "long")).toBe(true);
  });
});
