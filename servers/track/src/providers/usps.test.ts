import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { TrackError } from "../errors.js";
import { OAuthTokenCache } from "../oauth-cache.js";
import { createRegistry } from "../registry.js";
import {
  createUspsProvider,
  mapUspsStatus,
  unwrapUspsTrackingResponse,
  type UspsTrackingDetail,
} from "./usps.js";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "../fixtures");

function loadFixture<T>(name: string): T {
  return JSON.parse(readFileSync(join(fixturesDir, name), "utf8")) as T;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("mapUspsStatus", () => {
  it("maps delivered / out for delivery / pre-shipment / alert", () => {
    expect(mapUspsStatus("Delivered, In/At Mailbox", "Delivered")).toBe("delivered");
    expect(mapUspsStatus("Out for Delivery", "Out for Delivery")).toBe("out_for_delivery");
    expect(mapUspsStatus("Shipping Label Created, USPS Awaiting Item", "Pre-Shipment")).toBe(
      "pre_transit",
    );
    expect(mapUspsStatus("Delivery Exception", "Alert")).toBe("exception");
  });

  it("maps accepted / in possession to in_transit", () => {
    expect(mapUspsStatus("USPS in possession of item", "Accepted")).toBe("in_transit");
    expect(mapUspsStatus("Arrived at USPS Regional Facility", "In Transit")).toBe("in_transit");
  });
});

describe("unwrapUspsTrackingResponse", () => {
  it("picks the matching item from a v3r2 array", () => {
    const body = loadFixture<UspsTrackingDetail[]>("usps-tracking-v3r2-in-transit.json");
    const item = unwrapUspsTrackingResponse(body, "9400111899223397910390");
    expect(item.trackingNumber).toBe("9400111899223397910390");
    expect(item.statusCategory).toBe("Accepted");
  });
});

describe("createUspsProvider", () => {
  const env = {
    USPS_CLIENT_ID: "test-client-id",
    USPS_CLIENT_SECRET: "test-client-secret",
    TRACK_HTTP_TIMEOUT_MS: "5000",
  };

  it("is configured only when both client id and secret are set", () => {
    expect(createUspsProvider({ env: {} }).isConfigured()).toBe(false);
    expect(
      createUspsProvider({ env: { USPS_CLIENT_ID: "only-id" } }).isConfigured(),
    ).toBe(false);
    expect(createUspsProvider({ env }).isConfigured()).toBe(true);
  });

  it("detects USPS IMpb, S10, and 420+ZIP barcodes", () => {
    const provider = createUspsProvider({ env });
    expect(provider.detect("9400111899223397910390")).toBe(true);
    expect(provider.detect("EJ123456789US")).toBe(true);
    expect(provider.detect("420524049400111899223397910390")).toBe(true);
    expect(provider.detect("1Z999AA10123456784")).toBe(false);
  });

  it("normalizes v3r2 array fixture into the unified shipment model", () => {
    const provider = createUspsProvider({ env });
    const raw = loadFixture("usps-tracking-v3r2-in-transit.json");
    const result = provider.normalize(raw, "9400111899223397910390");

    expect(result).toMatchObject({
      carrier: "usps",
      trackingNumber: "9400111899223397910390",
      status: "in_transit",
      statusRaw: "USPS in possession of item",
      service: "Priority Mail®",
      lastLocation: "RICHMOND, VA 23227",
      estimatedDelivery: "2023-08-05T00:00:00Z",
    });
    expect(result.events).toHaveLength(2);
    expect(result.events[0]).toEqual({
      time: "2023-08-02T11:31:00Z",
      location: "RICHMOND, VA 23227",
      description: "USPS in possession of item",
      code: "03",
    });
  });

  it("maps delivered v3r2 fixture with signedBy and event codes", () => {
    const provider = createUspsProvider({ env });
    const raw = loadFixture("usps-tracking-v3r2-delivered.json");
    const result = provider.normalize(raw, "9400111899223344556677");

    expect(result.status).toBe("delivered");
    expect(result.deliveredAt).toBe("2026-12-01T20:22:00Z");
    expect(result.signedBy).toBe("J DOE");
    expect(result.events.map((e) => e.code)).toEqual(["01", "OF", "07"]);
  });

  it("tracks via OAuth + v3r2 POST using recorded fixtures (no network)", async () => {
    const oauth = loadFixture("usps-oauth-token.json");
    const detail = loadFixture("usps-tracking-v3r2-in-transit.json");
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/oauth2/v3/token")) {
        expect(init?.method).toBe("POST");
        const body = JSON.parse(String(init?.body));
        expect(body).toEqual({
          grant_type: "client_credentials",
          client_id: "test-client-id",
          client_secret: "test-client-secret",
        });
        return jsonResponse(oauth);
      }
      expect(url).toBe("https://apis.usps.com/tracking/v3r2/tracking");
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual([
        { trackingNumber: "9400111899223397910390" },
      ]);
      expect(init?.headers && (init.headers as Record<string, string>).Authorization).toBe(
        "Bearer test-usps-access-token",
      );
      return jsonResponse(detail);
    });

    const provider = createUspsProvider({
      env,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      oauthCache: new OAuthTokenCache({ earlyRefreshMs: 0 }),
    });

    const result = await provider.track("9400 1118 9922 3397 9103 90");
    expect(result.carrier).toBe("usps");
    expect(result.status).toBe("in_transit");
    expect(result.service).toBe("Priority Mail®");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("strips 420+ZIP routing prefix before calling the API", async () => {
    const oauth = loadFixture("usps-oauth-token.json");
    const detail = loadFixture("usps-tracking-v3r2-in-transit.json");
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/oauth2/v3/token")) return jsonResponse(oauth);
      expect(url).toBe("https://apis.usps.com/tracking/v3r2/tracking");
      expect(JSON.parse(String(init?.body))).toEqual([
        { trackingNumber: "9400111899223397910390" },
      ]);
      return jsonResponse(detail);
    });

    const provider = createUspsProvider({
      env,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      oauthCache: new OAuthTokenCache({ earlyRefreshMs: 0 }),
    });

    await provider.track("420524049400111899223397910390");
  });

  it("uses USPS_BASE_URL for TEM hosts", async () => {
    const oauth = loadFixture("usps-oauth-token.json");
    const detail = loadFixture("usps-tracking-v3r2-in-transit.json");
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      expect(url.startsWith("https://apis-tem.usps.com/")).toBe(true);
      if (url.includes("/oauth2/v3/token")) return jsonResponse(oauth);
      expect(url).toBe("https://apis-tem.usps.com/tracking/v3r2/tracking");
      return jsonResponse(detail);
    });

    const provider = createUspsProvider({
      env: { ...env, USPS_BASE_URL: "https://apis-tem.usps.com/" },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      oauthCache: new OAuthTokenCache({ earlyRefreshMs: 0 }),
    });

    await provider.track("9400111899223397910390");
  });

  it("maps per-item error code 150004 to not_found", async () => {
    const oauth = loadFixture("usps-oauth-token.json");
    const notFound = loadFixture("usps-tracking-v3r2-not-found.json");
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/oauth2/v3/token")) return jsonResponse(oauth);
      return jsonResponse(notFound, 207);
    });

    const provider = createUspsProvider({
      env,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      oauthCache: new OAuthTokenCache({ earlyRefreshMs: 0 }),
    });

    await expect(provider.track("9400111899223397910390")).rejects.toMatchObject({
      code: "not_found",
      carrier: "usps",
      status: 404,
    });
  });

  it("maps HTTP 404 envelope to not_found", async () => {
    const oauth = loadFixture("usps-oauth-token.json");
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/oauth2/v3/token")) return jsonResponse(oauth);
      return jsonResponse(
        {
          error: {
            code: "150004",
            message: "Tracking information not found",
          },
        },
        404,
      );
    });

    const provider = createUspsProvider({
      env,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      oauthCache: new OAuthTokenCache({ earlyRefreshMs: 0 }),
    });

    await expect(provider.track("9400111899223397910390")).rejects.toMatchObject({
      code: "not_found",
      status: 404,
    });
  });

  it("maps 429 to rate_limit (retryable) and 503 to upstream", async () => {
    const oauth = loadFixture("usps-oauth-token.json");
    const fetch429 = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/oauth2/v3/token")) return jsonResponse(oauth);
      return jsonResponse({ message: "Too Many Requests" }, 429);
    });
    const provider429 = createUspsProvider({
      env,
      fetchImpl: fetch429 as unknown as typeof fetch,
      oauthCache: new OAuthTokenCache({ earlyRefreshMs: 0 }),
    });
    await expect(provider429.track("9400111899223397910390")).rejects.toMatchObject({
      code: "rate_limit",
      retryable: true,
      status: 429,
    });

    const fetch503 = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/oauth2/v3/token")) return jsonResponse(oauth);
      return jsonResponse({ message: "Unavailable" }, 503);
    });
    const provider503 = createUspsProvider({
      env,
      fetchImpl: fetch503 as unknown as typeof fetch,
      oauthCache: new OAuthTokenCache({ earlyRefreshMs: 0 }),
    });
    await expect(provider503.track("9400111899223397910390")).rejects.toMatchObject({
      code: "upstream",
      retryable: true,
      status: 503,
    });
  });

  it("refreshes OAuth token once on 401 via the shared cache helper", async () => {
    const oauth = loadFixture<Record<string, unknown>>("usps-oauth-token.json");
    const detail = loadFixture("usps-tracking-v3r2-in-transit.json");
    let trackingCalls = 0;
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/oauth2/v3/token")) {
        return jsonResponse({ ...oauth, access_token: `tok-${fetchImpl.mock.calls.length}` });
      }
      trackingCalls += 1;
      if (trackingCalls === 1) {
        return jsonResponse({ message: "Unauthorized" }, 401);
      }
      return jsonResponse(detail);
    });

    const provider = createUspsProvider({
      env,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      oauthCache: new OAuthTokenCache({ earlyRefreshMs: 0 }),
    });

    const result = await provider.track("9400111899223397910390");
    expect(result.status).toBe("in_transit");
    expect(trackingCalls).toBe(2);
  });

  it("never includes secrets in thrown error messages", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ message: "bad auth" }, 401));
    const provider = createUspsProvider({
      env,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      oauthCache: new OAuthTokenCache({ earlyRefreshMs: 0 }),
    });

    try {
      await provider.track("9400111899223397910390");
      expect.unreachable("expected auth error");
    } catch (err) {
      expect(err).toBeInstanceOf(TrackError);
      const serialized = JSON.stringify(err);
      expect(serialized).not.toContain("test-client-secret");
      expect(serialized).not.toContain("test-usps-access-token");
      expect(String(err)).not.toContain("test-client-secret");
    }
  });
});

describe("registry + USPS", () => {
  it("registers usps and enables it only when credentials exist", () => {
    const empty = createRegistry({
      includeStub: false,
      env: { NODE_ENV: "production" },
    });
    expect(empty.get("usps")).toBeDefined();
    expect(empty.enabled()).toHaveLength(0);

    const withUsps = createRegistry({
      includeStub: false,
      env: {
        NODE_ENV: "production",
        USPS_CLIENT_ID: "id",
        USPS_CLIENT_SECRET: "secret",
      },
    });
    expect(withUsps.enabled().map((p) => p.id)).toEqual(["usps"]);
  });
});
