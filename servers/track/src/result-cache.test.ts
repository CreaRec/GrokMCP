import { describe, expect, it } from "vitest";
import { ResultCache } from "./result-cache.js";
import type { TrackingResult } from "./types.js";

const sample: TrackingResult = {
  carrier: "ups",
  trackingNumber: "1Z999AA10123456784",
  status: "in_transit",
  events: [],
};

describe("ResultCache", () => {
  it("returns cached values within TTL and expires afterward", () => {
    let now = 1000;
    const cache = new ResultCache({ ttlMs: 500, now: () => now });
    cache.set("ups", sample.trackingNumber, sample);
    expect(cache.get("ups", sample.trackingNumber)).toEqual(sample);

    now = 1499;
    expect(cache.get("ups", sample.trackingNumber)).toEqual(sample);

    now = 1501;
    expect(cache.get("ups", sample.trackingNumber)).toBeUndefined();
  });

  it("keys are case-insensitive on tracking number", () => {
    const cache = new ResultCache({ ttlMs: 10_000 });
    cache.set("ups", "1z999aa10123456784", sample);
    expect(cache.get("ups", "1Z999AA10123456784")).toEqual(sample);
  });
});
