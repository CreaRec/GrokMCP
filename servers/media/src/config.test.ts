import { afterEach, describe, expect, it } from "vitest";
import { getConfig, hasSeerr, requireQbit, requireSonarr } from "./config.js";

const KEYS = [
  "SONARR_URL",
  "SONARR_API_KEY",
  "RADARR_URL",
  "RADARR_API_KEY",
  "PROWLARR_URL",
  "PROWLARR_API_KEY",
  "QBIT_URL",
  "QBIT_USERNAME",
  "QBIT_PASSWORD",
  "SEERR_URL",
  "SEERR_API_KEY",
  "MEDIA_HTTP_TIMEOUT_MS",
] as const;

describe("getConfig", () => {
  const prev: Record<string, string | undefined> = {};

  afterEach(() => {
    for (const key of KEYS) {
      if (prev[key] === undefined) delete process.env[key];
      else process.env[key] = prev[key];
    }
  });

  function isolate() {
    for (const key of KEYS) {
      prev[key] = process.env[key];
      delete process.env[key];
    }
  }

  it("defaults URLs to the Tailscale debian host and empty secrets", () => {
    isolate();
    const cfg = getConfig({});
    expect(cfg.sonarrUrl).toBe("http://100.118.169.52:8989");
    expect(cfg.radarrUrl).toBe("http://100.118.169.52:7878");
    expect(cfg.prowlarrUrl).toBe("http://100.118.169.52:9696");
    expect(cfg.qbitUrl).toBe("http://100.118.169.52:8080");
    expect(cfg.timeoutMs).toBe(30_000);
    expect(cfg.sonarrApiKey).toBe("");
    expect(cfg.seerrUrl).toBeNull();
    expect(hasSeerr(cfg)).toBe(false);
  });

  it("strips trailing slashes and validates timeout", () => {
    isolate();
    const cfg = getConfig({
      SONARR_URL: "http://example:8989/",
      MEDIA_HTTP_TIMEOUT_MS: "5000",
      SONARR_API_KEY: "k",
    });
    expect(cfg.sonarrUrl).toBe("http://example:8989");
    expect(cfg.timeoutMs).toBe(5000);
    expect(() => getConfig({ MEDIA_HTTP_TIMEOUT_MS: "0" })).toThrow(/MEDIA_HTTP_TIMEOUT_MS/);
  });

  it("require helpers and optional Seerr", () => {
    isolate();
    const cfg = getConfig({ SEERR_URL: "http://example:5055/", SEERR_API_KEY: "s" });
    expect(hasSeerr(cfg)).toBe(true);
    expect(cfg.seerrUrl).toBe("http://example:5055");
    expect(() => requireSonarr(cfg)).toThrow(/SONARR_API_KEY/);
    expect(() => requireQbit(cfg)).toThrow(/QBIT_USERNAME/);
  });

  it("defaults SEERR_URL when SEERR_API_KEY is set without SEERR_URL", () => {
    isolate();
    const cfg = getConfig({ SEERR_API_KEY: "s" });
    expect(hasSeerr(cfg)).toBe(true);
    expect(cfg.seerrUrl).toBe("http://100.118.169.52:5055");
    expect(cfg.seerrApiKey).toBe("s");
  });

  it("ignores SEERR_URL alone without SEERR_API_KEY", () => {
    isolate();
    const cfg = getConfig({ SEERR_URL: "http://example:5055/" });
    expect(cfg.seerrUrl).toBeNull();
    expect(hasSeerr(cfg)).toBe(false);
  });
});
