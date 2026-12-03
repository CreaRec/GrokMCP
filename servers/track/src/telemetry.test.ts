import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const otel = vi.hoisted(() => {
  const logger = { emit: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const mcp = {
    recordToolCall: vi.fn(),
    recordError: vi.fn(),
    setUp: vi.fn(),
  };

  return {
    logger,
    mcp,
    initTelemetry: vi.fn(() => ({
      kind: "mcp" as const,
      serviceName: "track",
      serviceNamespace: "mcp",
      mcp,
      logger,
      shutdown: vi.fn().mockResolvedValue(undefined),
    })),
  };
});

vi.mock("@crearec/otel", () => ({
  initTelemetry: otel.initTelemetry,
}));

describe("telemetry", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://localhost:4318");
    otel.mcp.recordToolCall.mockClear();
    otel.mcp.recordError.mockClear();
    otel.mcp.setUp.mockClear();
    otel.logger.emit.mockClear();
    otel.initTelemetry.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("starts MCP telemetry with contract defaults", async () => {
    const { startTelemetry, shutdownTelemetry } = await import("./telemetry.js");
    const tel = startTelemetry();
    expect(tel).not.toBeNull();
    expect(otel.initTelemetry).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "mcp",
        serviceName: "track",
        serviceNamespace: "mcp",
        endpoint: "http://localhost:4318",
      }),
    );
    await shutdownTelemetry();
  });

  it("classifies TrackError codes", async () => {
    const { TrackError } = await import("./errors.js");
    const { classifyError } = await import("./telemetry.js");
    expect(classifyError(new TrackError("rate_limit", "slow", { status: 429 }))).toBe(
      "rate_limit",
    );
    expect(classifyError(new TrackError("not_found", "missing"))).toBe("not_found");
    expect(classifyError(new TrackError("timeout", "timed out"))).toBe("timeout");
  });
});
