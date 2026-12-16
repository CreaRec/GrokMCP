import { describe, expect, it, vi } from "vitest";
import {
  PhotoApiError,
  PHOTO_PATH,
  errorMessageFor,
  normalizeChatId,
  normalizeMessageId,
  telegramGetPhoto,
} from "./photo.js";

const config = {
  apiUrl: "http://api.example:8787",
  token: "test-token",
  timeoutMs: 5_000,
};

/** Minimal 1x1 PNG */
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

describe("normalize helpers", () => {
  it("normalizes chat_id and message_id", () => {
    expect(normalizeChatId(-100123)).toBe("-100123");
    expect(normalizeMessageId("42")).toBe(42);
    expect(() => normalizeMessageId(0)).toThrow(/positive integer/);
    expect(() => normalizeChatId("  ")).toThrow(/chat_id is required/);
  });
});

describe("errorMessageFor", () => {
  it("maps known codes to clear messages", () => {
    expect(errorMessageFor("not_found")).toMatch(/not found/i);
    expect(errorMessageFor("not_a_photo")).toMatch(/not a photo/i);
    expect(errorMessageFor("not_allowed")).toMatch(/not allowed/i);
    expect(errorMessageFor("flood_wait", 12)).toMatch(/12 seconds/);
    expect(errorMessageFor("session_unavailable")).toMatch(/session unavailable/i);
    expect(errorMessageFor("unauthorized")).toMatch(/unauthorized/i);
  });
});

describe("telegramGetPhoto", () => {
  it("GETs /photo with bearer auth and returns base64 image content", async () => {
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe(`http://api.example:8787${PHOTO_PATH}?chat_id=-1001&message_id=9`);
      expect(init.method).toBe("GET");
      expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
      return new Response(PNG_BYTES, {
        status: 200,
        headers: { "content-type": "image/png" },
      });
    }) as unknown as typeof fetch;

    const result = await telegramGetPhoto(
      { chat_id: -1001, message_id: 9 },
      { config, fetchImpl },
    );
    expect(result.chat_id).toBe("-1001");
    expect(result.message_id).toBe(9);
    expect(result.mimeType).toBe("image/png");
    expect(result.byteLength).toBe(PNG_BYTES.byteLength);
    expect(Buffer.from(result.data, "base64").equals(PNG_BYTES)).toBe(true);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("maps JSON error codes to PhotoApiError", async () => {
    const cases: Array<{ status: number; body: object; code: string; match: RegExp }> = [
      { status: 404, body: { error: "not_found" }, code: "not_found", match: /not found/i },
      { status: 400, body: { error: "not_a_photo" }, code: "not_a_photo", match: /not a photo/i },
      { status: 403, body: { error: "not_allowed" }, code: "not_allowed", match: /not allowed/i },
      {
        status: 429,
        body: { error: "flood_wait", retry_after: 7 },
        code: "flood_wait",
        match: /7 seconds/,
      },
      {
        status: 503,
        body: { error: "session_unavailable" },
        code: "session_unavailable",
        match: /session unavailable/i,
      },
      { status: 401, body: { error: "unauthorized" }, code: "unauthorized", match: /unauthorized/i },
    ];

    for (const c of cases) {
      const fetchImpl = vi.fn(
        async () =>
          new Response(JSON.stringify(c.body), {
            status: c.status,
            headers: { "content-type": "application/json" },
          }),
      ) as unknown as typeof fetch;

      await expect(telegramGetPhoto({ chat_id: "1", message_id: 2 }, { config, fetchImpl })).rejects.toMatchObject({
        name: "PhotoApiError",
        code: c.code,
        message: expect.stringMatching(c.match),
      });
    }
  });

  it("maps HTTP status when body has no error code", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("{}", { status: 404, headers: { "content-type": "application/json" } }),
    ) as unknown as typeof fetch;

    await expect(telegramGetPhoto({ chat_id: "1", message_id: 2 }, { config, fetchImpl })).rejects.toBeInstanceOf(
      PhotoApiError,
    );
    await expect(telegramGetPhoto({ chat_id: "1", message_id: 2 }, { config, fetchImpl })).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("rejects non-image success responses", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    ) as unknown as typeof fetch;

    await expect(telegramGetPhoto({ chat_id: "1", message_id: 2 }, { config, fetchImpl })).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
});
