import { describe, expect, it, vi } from "vitest";
import { TrackError } from "./errors.js";
import { OAuthTokenCache } from "./oauth-cache.js";

describe("OAuthTokenCache", () => {
  it("caches tokens and honors expires_in with early refresh", async () => {
    let now = 1_000_000;
    const cache = new OAuthTokenCache({
      earlyRefreshMs: 60_000,
      now: () => now,
    });

    const fetchToken = vi.fn(async () => ({
      access_token: "tok-1",
      expires_in: 120,
    }));

    await expect(cache.getToken("fedex", fetchToken)).resolves.toBe("tok-1");
    await expect(cache.getToken("fedex", fetchToken)).resolves.toBe("tok-1");
    expect(fetchToken).toHaveBeenCalledTimes(1);

    // Still fresh (expires at 1_000_000 + 120_000 = 1_120_000; early at 1_060_000)
    now = 1_050_000;
    await expect(cache.getToken("fedex", fetchToken)).resolves.toBe("tok-1");
    expect(fetchToken).toHaveBeenCalledTimes(1);

    // Inside early-refresh window
    now = 1_061_000;
    fetchToken.mockResolvedValueOnce({ access_token: "tok-2", expires_in: 120 });
    await expect(cache.getToken("fedex", fetchToken)).resolves.toBe("tok-2");
    expect(fetchToken).toHaveBeenCalledTimes(2);
  });

  it("dedupes concurrent refreshes", async () => {
    const cache = new OAuthTokenCache({ earlyRefreshMs: 0 });
    let resolveFetch!: (value: { access_token: string; expires_in: number }) => void;
    const fetchToken = vi.fn(
      () =>
        new Promise<{ access_token: string; expires_in: number }>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const p1 = cache.getToken("ups", fetchToken);
    const p2 = cache.getToken("ups", fetchToken);
    expect(fetchToken).toHaveBeenCalledTimes(1);
    resolveFetch({ access_token: "shared", expires_in: 3600 });
    await expect(Promise.all([p1, p2])).resolves.toEqual(["shared", "shared"]);
  });

  it("refreshes on 401 and retries once", async () => {
    const cache = new OAuthTokenCache({ earlyRefreshMs: 0 });
    const fetchToken = vi
      .fn()
      .mockResolvedValueOnce({ access_token: "stale", expires_in: 3600 })
      .mockResolvedValueOnce({ access_token: "fresh", expires_in: 3600 });

    const execute = vi
      .fn()
      .mockRejectedValueOnce(new TrackError("auth", "unauthorized", { status: 401 }))
      .mockResolvedValueOnce({ ok: true });

    const result = await cache.withAccessToken("usps", fetchToken, execute);
    expect(result).toEqual({ ok: true });
    expect(fetchToken).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenCalledWith("stale");
    expect(execute).toHaveBeenCalledWith("fresh");
  });

  it("never requires logging secrets (tokens stay in memory only)", async () => {
    const cache = new OAuthTokenCache();
    await cache.getToken("fedex", async () => ({
      access_token: "super-secret-token",
      expires_in: 60,
    }));
    const peeked = cache.peek("fedex");
    expect(peeked?.accessToken).toBe("super-secret-token");
    // Sanity: JSON serialization of errors must not include the token
    const err = new TrackError("auth", "token refresh failed", { carrier: "fedex" });
    expect(JSON.stringify(err)).not.toContain("super-secret-token");
  });
});
