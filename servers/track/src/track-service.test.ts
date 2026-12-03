import { describe, expect, it, vi } from "vitest";
import { TrackError } from "./errors.js";
import type { TrackProvider } from "./provider.js";
import { createRegistry } from "./registry.js";
import { ResultCache } from "./result-cache.js";
import { TrackService } from "./track-service.js";
import type { TrackingResult } from "./types.js";

function fakeProvider(
  id: "fedex" | "ups" | "usps",
  trackImpl: (n: string) => Promise<TrackingResult>,
): TrackProvider {
  return {
    id,
    isConfigured: () => true,
    detect: () => true,
    track: trackImpl,
    normalize: (raw) => raw as TrackingResult,
  };
}

describe("TrackService", () => {
  it("tracks a UPS fixture via stub registry", async () => {
    const service = new TrackService({
      registry: createRegistry({ includeStub: true }),
    });
    const outcome = await service.trackOne("1Z999AA10123456784");
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.data.carrier).toBe("ups");
      expect(outcome.data.status).toBe("in_transit");
    }
  });

  it("returns per-number errors for unknown fixtures", async () => {
    const service = new TrackService({
      registry: createRegistry({ includeStub: true }),
    });
    const outcome = await service.trackOne("1Z0000000000000000");
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.code).toBe("not_found");
    }
  });

  it("uses result cache to avoid repeat provider calls", async () => {
    const track = vi.fn(async (n: string): Promise<TrackingResult> => ({
      carrier: "ups",
      trackingNumber: n,
      status: "in_transit",
      events: [],
    }));
    const registry = createRegistry({
      includeStub: false,
      providers: [fakeProvider("ups", track)],
    });
    const cache = new ResultCache({ ttlMs: 60_000 });
    const service = new TrackService({ registry, cache });

    await service.trackOne("1Z999AA10123456784", "ups");
    await service.trackOne("1Z999AA10123456784", "ups");
    expect(track).toHaveBeenCalledTimes(1);
  });

  it("tries ambiguous candidates in order and returns first success", async () => {
    const usps = fakeProvider("usps", async () => {
      throw new TrackError("not_found", "usps miss", { carrier: "usps" });
    });
    const fedex = fakeProvider("fedex", async (n) => ({
      carrier: "fedex",
      trackingNumber: n,
      status: "in_transit",
      events: [],
    }));
    const service = new TrackService({
      registry: createRegistry({ includeStub: false, providers: [usps, fedex] }),
    });

    const outcome = await service.trackOne("9400111899223344556677");
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.data.carrier).toBe("fedex");
    }
  });

  it("returns candidate list when no providers configured for ambiguous number", async () => {
    const service = new TrackService({
      registry: createRegistry({ includeStub: false, providers: [] }),
    });
    const outcome = await service.trackOne("9400111899223344556677");
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.code).toBe("ambiguous");
      expect(outcome.error.candidates).toEqual(["usps", "fedex"]);
    }
  });

  it("tracks multiple numbers in one call", async () => {
    const service = new TrackService({
      registry: createRegistry({ includeStub: true }),
    });
    const result = await service.trackMany([
      "1Z999AA10123456784",
      "794612345678",
    ]);
    expect(result.results).toHaveLength(2);
    expect(result.results.every((r) => r.ok)).toBe(true);
  });
});
