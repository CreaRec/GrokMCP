import { describe, expect, it, vi } from "vitest";
import { TrackError } from "./errors.js";
import { withRetries } from "./retry.js";

describe("withRetries", () => {
  it("retries rate limits with backoff then succeeds", async () => {
    const sleep = vi.fn(async () => undefined);
    const operation = vi
      .fn()
      .mockRejectedValueOnce(new TrackError("rate_limit", "slow down", { status: 429 }))
      .mockResolvedValueOnce("ok");

    await expect(
      withRetries(operation, {
        maxRetries: 2,
        initialDelayMs: 10,
        sleep,
      }),
    ).resolves.toBe("ok");

    expect(operation).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(10);
  });

  it("does not retry not_found", async () => {
    const sleep = vi.fn(async () => undefined);
    const operation = vi.fn().mockRejectedValue(
      new TrackError("not_found", "missing", { retryable: false }),
    );

    await expect(
      withRetries(operation, { maxRetries: 3, sleep }),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(operation).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });
});
