import { describe, expect, it } from "vitest";
import { createRegistry } from "./registry.js";

describe("createRegistry", () => {
  it("includes stub only when requested or enabled via env", () => {
    const empty = createRegistry({
      includeStub: false,
      env: { NODE_ENV: "production" },
    });
    expect(empty.enabled()).toHaveLength(0);
    // USPS is registered but not enabled without credentials.
    expect(empty.get("usps")?.isConfigured()).toBe(false);

    const withStub = createRegistry({
      includeStub: true,
      env: { NODE_ENV: "production" },
    });
    expect(withStub.enabled().map((p) => p.id)).toEqual(["stub"]);
  });

  it("auto-enables stub when TRACK_STUB_ENABLED=1", () => {
    const registry = createRegistry({
      env: { NODE_ENV: "production", TRACK_STUB_ENABLED: "1" },
    });
    expect(registry.get("stub")?.isConfigured()).toBe(true);
  });

  it("enables usps when USPS_CLIENT_ID and USPS_CLIENT_SECRET are set", () => {
    const registry = createRegistry({
      includeStub: false,
      env: {
        NODE_ENV: "production",
        USPS_CLIENT_ID: "consumer-key",
        USPS_CLIENT_SECRET: "consumer-secret",
      },
    });
    expect(registry.enabled().map((p) => p.id)).toEqual(["usps"]);
    expect(registry.candidatesFor("EJ123456789US").map((p) => p.id)).toEqual(["usps"]);
  });
});
