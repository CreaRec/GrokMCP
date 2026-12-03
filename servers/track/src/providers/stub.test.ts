import { describe, expect, it } from "vitest";
import { createStubProvider } from "./stub.js";

describe("stub provider", () => {
  it("is configured when forceEnabled", () => {
    const provider = createStubProvider({
      env: { NODE_ENV: "production" },
      forceEnabled: true,
    });
    expect(provider.isConfigured()).toBe(true);
  });

  it("tracks fixture UPS shipment and normalizes events", async () => {
    const provider = createStubProvider({ forceEnabled: true });
    const result = await provider.track("1Z999AA10123456784");
    expect(result.carrier).toBe("ups");
    expect(result.status).toBe("in_transit");
    expect(result.events.length).toBeGreaterThan(0);
    expect(result.events[0]?.time).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("tracks USPS S10 fixture", async () => {
    const provider = createStubProvider({ forceEnabled: true });
    const result = await provider.track("EJ123456789US");
    expect(result.carrier).toBe("usps");
    expect(result.status).toBe("pre_transit");
  });

  it("throws not_found for unknown numbers", async () => {
    const provider = createStubProvider({ forceEnabled: true });
    await expect(provider.track("1Z0000000000000000")).rejects.toMatchObject({
      code: "not_found",
    });
  });
});
