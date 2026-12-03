import { describe, expect, it } from "vitest";
import { createRegistry } from "./registry.js";

describe("createRegistry", () => {
  it("includes stub only when requested or enabled via env", () => {
    const empty = createRegistry({
      includeStub: false,
      env: { NODE_ENV: "production" },
    });
    expect(empty.enabled()).toHaveLength(0);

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
});
