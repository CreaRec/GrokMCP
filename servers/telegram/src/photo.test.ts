import { describe, expect, it, vi } from "vitest";
import {
  PhotoApiError,
  PHOTO_PATH,
  errorMessageFor,
  mapErrorCode,
  normalizeChatId,
  normalizeMessageId,
  photoSuccessMetadata,
  photoToolErrorPayload,
  resolveRetryAfter,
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
const PNG_B64 = PNG_BYTES.toString("base64");

describe("normalize helpers", () => {
  it("normalizes chat_id and message_id", () => {
    expect(normalizeChatId(-100123)).toBe("-100123");
    expect(normalizeMessageId("42")).toBe(42);
    expect(() => normalizeMessageId(0)).toThrow(/positive integer/);
    expect(() => normalizeChatId("  ")).toThrow(/chat_id is required/);
  });
});

describe("mapErrorCode", () => {
  it("maps tg-search codes and HTTP status fallbacks", () => {
    expect(mapErrorCode("not_photo", 400)).toBe("not_photo");
    expect(mapErrorCode("bad_request", 400)).toBe("bad_request");
    expect(mapErrorCode("forbidden", 403)).toBe("forbidden");
    expect(mapErrorCode("too_large", 413)).toBe("too_large");
    expect(mapErrorCode("telegram_error", 502)).toBe("telegram_error");
    expect(mapErrorCode("flood_wait", 429)).toBe("flood_wait");
    expect(mapErrorCode("sync_in_progress", 503)).toBe("sync_in_progress");
    expect(mapErrorCode(undefined, 413)).toBe("too_large");
    expect(mapErrorCode(undefined, 502)).toBe("telegram_error");
    // Plain 503 without body code must stay session_unavailable (not sync).
    expect(mapErrorCode(undefined, 503)).toBe("session_unavailable");
    expect(mapErrorCode("session_unavailable", 503)).toBe("session_unavailable");
    expect(mapErrorCode("not_a_photo", 400)).toBe("not_photo");
  });
});

describe("resolveRetryAfter", () => {
  it("prefers body retry_after over Retry-After header", () => {
    const response = new Response(null, { headers: { "Retry-After": "99" } });
    expect(resolveRetryAfter(12, response)).toBe(12);
  });

  it("falls back to Retry-After header when body has no retry_after", () => {
    const response = new Response(null, { headers: { "Retry-After": "45" } });
    expect(resolveRetryAfter(undefined, response)).toBe(45);
  });
});

describe("errorMessageFor", () => {
  it("prefers API message and maps known codes", () => {
    expect(errorMessageFor("not_found")).toMatch(/not found/i);
    expect(errorMessageFor("not_photo", undefined, "message media is video, not photo")).toBe(
      "message media is video, not photo",
    );
    expect(errorMessageFor("flood_wait", 12)).toMatch(/12 seconds/);
    expect(errorMessageFor("session_unavailable")).toMatch(/session unavailable/i);
    expect(errorMessageFor("forbidden")).toMatch(/not allowed/i);
    expect(errorMessageFor("too_large")).toMatch(/size limit/i);
    expect(errorMessageFor("telegram_error")).toMatch(/Telegram failed/i);
  });

  it("uses distinct sync_in_progress copy (not session/Telegram wording)", () => {
    const msg = errorMessageFor("sync_in_progress", 30, "tg-sync is using the Telegram session");
    expect(msg).toBe(
      "Telegram sync is running right now; retry this photo in about 30 seconds (photos already in cache are still available).",
    );
    expect(msg).not.toMatch(/session unavailable|telegram_error|Telegram failed/i);
  });
});

describe("photoToolErrorPayload / photoSuccessMetadata", () => {
  it("shapes sync_in_progress as a structured tool error", () => {
    const err = new PhotoApiError(
      "sync_in_progress",
      errorMessageFor("sync_in_progress", 20),
      20,
    );
    expect(photoToolErrorPayload(err)).toEqual({
      ok: false,
      error: "sync_in_progress",
      retry_after: 20,
      message:
        "Telegram sync is running right now; retry this photo in about 20 seconds (photos already in cache are still available).",
    });
  });

  it("keeps other PhotoApiError codes as message-only tool errors", () => {
    const err = new PhotoApiError("not_found", "Photo not found for this chat_id/message_id");
    expect(photoToolErrorPayload(err)).toEqual({
      ok: false,
      error: "Photo not found for this chat_id/message_id",
    });
  });

  it("passes cached through success metadata when present", () => {
    expect(
      photoSuccessMetadata({
        chat_id: "1",
        message_id: 2,
        mimeType: "image/png",
        data: PNG_B64,
        byteLength: PNG_BYTES.byteLength,
        cached: true,
      }),
    ).toEqual({
      ok: true,
      chat_id: "1",
      message_id: 2,
      mime_type: "image/png",
      bytes: PNG_BYTES.byteLength,
      cached: true,
    });
    expect(
      photoSuccessMetadata({
        chat_id: "1",
        message_id: 2,
        mimeType: "image/png",
        data: PNG_B64,
        byteLength: PNG_BYTES.byteLength,
      }),
    ).not.toHaveProperty("cached");
  });
});

describe("telegramGetPhoto", () => {
  it("GETs /photo and decodes JSON data_base64 into image content", async () => {
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe(`http://api.example:8787${PHOTO_PATH}?chat_id=-1001&message_id=9`);
      expect(init.method).toBe("GET");
      expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
      expect((init.headers as Record<string, string>).Accept).toBe("application/json");
      return new Response(
        JSON.stringify({
          chat_id: "-1001",
          message_id: 9,
          mime_type: "image/png",
          size: PNG_BYTES.byteLength,
          data_base64: PNG_B64,
        }),
        { status: 200, headers: { "content-type": "application/json; charset=utf-8" } },
      );
    }) as unknown as typeof fetch;

    const result = await telegramGetPhoto(
      { chat_id: -1001, message_id: 9 },
      { config, fetchImpl },
    );
    expect(result.chat_id).toBe("-1001");
    expect(result.message_id).toBe(9);
    expect(result.mimeType).toBe("image/png");
    expect(result.byteLength).toBe(PNG_BYTES.byteLength);
    expect(result.cached).toBeUndefined();
    expect(Buffer.from(result.data, "base64").equals(PNG_BYTES)).toBe(true);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("passes cached true|false through from success JSON", async () => {
    for (const cached of [true, false]) {
      const fetchImpl = vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              chat_id: "1",
              message_id: 2,
              mime_type: "image/png",
              size: PNG_BYTES.byteLength,
              data_base64: PNG_B64,
              cached,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      ) as unknown as typeof fetch;

      const result = await telegramGetPhoto({ chat_id: "1", message_id: 2 }, { config, fetchImpl });
      expect(result.cached).toBe(cached);
      expect(photoSuccessMetadata(result).cached).toBe(cached);
    }
  });

  it("maps JSON error codes to PhotoApiError", async () => {
    const cases: Array<{ status: number; body: object; code: string; match: RegExp }> = [
      {
        status: 400,
        body: { error: "bad_request", message: "chat_id is required" },
        code: "bad_request",
        match: /chat_id is required/,
      },
      {
        status: 400,
        body: { error: "not_photo", message: "message has no photo" },
        code: "not_photo",
        match: /no photo/,
      },
      {
        status: 403,
        body: { error: "forbidden", message: "chat is denied" },
        code: "forbidden",
        match: /denied/,
      },
      {
        status: 404,
        body: { error: "not_found", message: "message not found" },
        code: "not_found",
        match: /not found/,
      },
      {
        status: 413,
        body: { error: "too_large", message: "photo exceeds limit" },
        code: "too_large",
        match: /exceeds/,
      },
      {
        status: 429,
        body: { error: "flood_wait", message: "Telegram rate limit (FLOOD_WAIT)", retry_after: 7 },
        code: "flood_wait",
        match: /7 seconds/,
      },
      {
        status: 502,
        body: { error: "telegram_error", message: "failed to download photo from Telegram" },
        code: "telegram_error",
        match: /failed to download/,
      },
      {
        status: 503,
        body: { error: "session_unavailable", message: "Telegram session is not configured" },
        code: "session_unavailable",
        match: /not configured/,
      },
      {
        status: 401,
        body: { error: "unauthorized" },
        code: "unauthorized",
        match: /unauthorized/i,
      },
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

  it("maps sync_in_progress from body retry_after (not session_unavailable)", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: "sync_in_progress",
            message: "tg-sync is using the Telegram session; retry after sync finishes",
            retry_after: 60,
          }),
          {
            status: 503,
            headers: { "content-type": "application/json", "Retry-After": "60" },
          },
        ),
    ) as unknown as typeof fetch;

    await expect(telegramGetPhoto({ chat_id: "1", message_id: 2 }, { config, fetchImpl })).rejects.toMatchObject({
      name: "PhotoApiError",
      code: "sync_in_progress",
      retryAfter: 60,
      message: expect.stringMatching(/sync is running right now.*60 seconds/i),
    });

    try {
      await telegramGetPhoto({ chat_id: "1", message_id: 2 }, { config, fetchImpl });
    } catch (err) {
      expect(err).toBeInstanceOf(PhotoApiError);
      const payload = photoToolErrorPayload(err as PhotoApiError);
      expect(payload).toEqual({
        ok: false,
        error: "sync_in_progress",
        retry_after: 60,
        message:
          "Telegram sync is running right now; retry this photo in about 60 seconds (photos already in cache are still available).",
      });
      expect(payload.error).not.toBe("session_unavailable");
      expect(payload.error).not.toBe("telegram_error");
      expect(String(payload.error)).not.toMatch(/session unavailable|Telegram failed/i);
    }
  });

  it("maps sync_in_progress with Retry-After header only (no body retry_after)", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: "sync_in_progress",
            message: "tg-sync is using the Telegram session; retry after sync finishes",
          }),
          {
            status: 503,
            headers: { "content-type": "application/json", "Retry-After": "25" },
          },
        ),
    ) as unknown as typeof fetch;

    await expect(telegramGetPhoto({ chat_id: "1", message_id: 2 }, { config, fetchImpl })).rejects.toMatchObject({
      name: "PhotoApiError",
      code: "sync_in_progress",
      retryAfter: 25,
      message: expect.stringMatching(/about 25 seconds/),
    });
  });

  it("rejects success JSON without data_base64", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ chat_id: "1", message_id: 2, mime_type: "image/png" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    ) as unknown as typeof fetch;

    await expect(telegramGetPhoto({ chat_id: "1", message_id: 2 }, { config, fetchImpl })).rejects.toMatchObject({
      code: "invalid_response",
    });
  });

  it("rejects empty decoded image", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            chat_id: "1",
            message_id: 2,
            mime_type: "image/jpeg",
            size: 0,
            data_base64: "",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    ) as unknown as typeof fetch;

    await expect(telegramGetPhoto({ chat_id: "1", message_id: 2 }, { config, fetchImpl })).rejects.toBeInstanceOf(
      PhotoApiError,
    );
  });
});
