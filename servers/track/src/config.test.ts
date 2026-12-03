import { afterEach, describe, expect, it } from "vitest";
import { getConfig } from "./config.js";

describe("getConfig", () => {
  afterEach(() => {
    // no stubs left hanging — we pass env explicitly
  });

  it("returns defaults", () => {
    const config = getConfig({});
    expect(config.resultCacheTtlMs).toBe(180_000);
    expect(config.httpTimeoutMs).toBe(15_000);
    expect(config.maxRetries).toBe(2);
    expect(config.port).toBe(8802);
    expect(config.stubEnabled).toBe(false);
  });

  it("parses overrides", () => {
    const config = getConfig({
      TRACK_RESULT_CACHE_TTL_MS: "60000",
      TRACK_STUB_ENABLED: "1",
      PORT: "8802",
    });
    expect(config.resultCacheTtlMs).toBe(60_000);
    expect(config.stubEnabled).toBe(true);
  });

  it("rejects invalid integers", () => {
    expect(() => getConfig({ TRACK_MAX_RETRIES: "0" })).toThrow(/TRACK_MAX_RETRIES/);
  });
});
