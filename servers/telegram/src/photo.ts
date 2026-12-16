import { getConfig, type TelegramSearchConfig } from "./config.js";

/**
 * Assumed tg-search photo contract (not yet on main; align before deploy):
 *
 *   GET {TG_SEARCH_API_URL}/photo?chat_id=<id>&message_id=<id>
 *   Authorization: Bearer <token>
 *
 * Success: 200 with Content-Type image/* and raw image bytes.
 * Errors (JSON `{ "error": "<code>", "retry_after"?: number }`):
 *   not_found | not_a_photo | not_allowed | flood_wait | session_unavailable | unauthorized
 *
 * Path and field names are assumed; see PR description.
 */

export const PHOTO_PATH = "/photo";
export const MAX_PHOTO_BYTES = 20 * 1024 * 1024;

export type PhotoErrorCode =
  | "not_found"
  | "not_a_photo"
  | "not_allowed"
  | "flood_wait"
  | "session_unavailable"
  | "unauthorized"
  | "invalid_response"
  | "timeout"
  | "unknown";

export interface GetPhotoArgs {
  chat_id: string | number;
  message_id: number | string;
}

export interface PhotoResult {
  chat_id: string;
  message_id: number;
  mimeType: string;
  /** Base64-encoded image bytes (no data: URL prefix). */
  data: string;
  byteLength: number;
}

export class PhotoApiError extends Error {
  readonly code: PhotoErrorCode;
  readonly retryAfter?: number;

  constructor(code: PhotoErrorCode, message: string, retryAfter?: number) {
    super(message);
    this.name = "PhotoApiError";
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export function normalizeMessageId(raw: number | string): number {
  const n = typeof raw === "number" ? raw : Number.parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) {
    throw new PhotoApiError("unknown", "message_id must be a positive integer");
  }
  return n;
}

export function normalizeChatId(raw: string | number): string {
  const id = String(raw).trim();
  if (!id) throw new PhotoApiError("unknown", "chat_id is required");
  return id;
}

function parseErrorBody(text: string): { error?: string; retry_after?: number } {
  if (!text) return {};
  try {
    return JSON.parse(text) as { error?: string; retry_after?: number };
  } catch {
    return {};
  }
}

function mapErrorCode(raw: string | undefined, status: number): PhotoErrorCode {
  const code = (raw ?? "").trim().toLowerCase().replace(/\s+/g, "_");
  if (
    code === "not_found" ||
    code === "not_a_photo" ||
    code === "not_allowed" ||
    code === "flood_wait" ||
    code === "session_unavailable" ||
    code === "unauthorized"
  ) {
    return code;
  }
  if (status === 401) return "unauthorized";
  if (status === 403) return "not_allowed";
  if (status === 404) return "not_found";
  if (status === 429) return "flood_wait";
  if (status === 503) return "session_unavailable";
  if (status === 400 && /not.?a.?photo|not_photo|not photo/i.test(raw ?? "")) return "not_a_photo";
  return "unknown";
}

export function errorMessageFor(code: PhotoErrorCode, retryAfter?: number, fallback?: string): string {
  switch (code) {
    case "not_found":
      return "Photo not found for this chat_id/message_id";
    case "not_a_photo":
      return "Message is not a photo";
    case "not_allowed":
      return "Photo download not allowed for this chat";
    case "flood_wait":
      return typeof retryAfter === "number" && retryAfter > 0
        ? `Telegram flood wait; retry after ${retryAfter} seconds`
        : "Telegram flood wait; retry later";
    case "session_unavailable":
      return "Telegram session unavailable";
    case "unauthorized":
      return "tg-search API unauthorized";
    case "invalid_response":
      return fallback || "tg-search photo API returned an invalid response";
    case "timeout":
      return fallback || "tg-search photo API timed out";
    default:
      return fallback || "tg-search photo API error";
  }
}

function isImageMime(mime: string | null): mime is string {
  if (!mime) return false;
  const base = mime.split(";")[0].trim().toLowerCase();
  return base.startsWith("image/");
}

export async function telegramGetPhoto(
  args: GetPhotoArgs,
  options: { config?: TelegramSearchConfig; fetchImpl?: typeof fetch } = {},
): Promise<PhotoResult> {
  const chat_id = normalizeChatId(args.chat_id);
  const message_id = normalizeMessageId(args.message_id);
  const config = options.config ?? getConfig();
  const fetchImpl = options.fetchImpl ?? fetch;

  const url = new URL(`${config.apiUrl}${PHOTO_PATH}`);
  url.searchParams.set("chat_id", chat_id);
  url.searchParams.set("message_id", String(message_id));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  let response: Response;
  try {
    response = await fetchImpl(url.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${config.token}`,
        Accept: "image/*, application/json",
      },
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new PhotoApiError(
        "timeout",
        errorMessageFor("timeout", undefined, `tg-search photo API timed out after ${config.timeoutMs}ms`),
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

  const contentType = response.headers.get("content-type");

  if (!response.ok) {
    const text = await response.text();
    const parsed = parseErrorBody(text);
    const code = mapErrorCode(
      typeof parsed.error === "string" ? parsed.error : undefined,
      response.status,
    );
    const retryAfter =
      typeof parsed.retry_after === "number" && Number.isFinite(parsed.retry_after)
        ? Math.max(0, Math.trunc(parsed.retry_after))
        : undefined;
    const fallback =
      typeof parsed.error === "string" && parsed.error && code === "unknown"
        ? `tg-search photo API error: ${parsed.error}`
        : `tg-search photo API error: HTTP ${response.status}`;
    throw new PhotoApiError(code, errorMessageFor(code, retryAfter, fallback), retryAfter);
  }

  if (!isImageMime(contentType)) {
    // Successful status but JSON/error body — treat as invalid for vision.
    const text = await response.text();
    const parsed = parseErrorBody(text);
    if (typeof parsed.error === "string" && parsed.error) {
      const code = mapErrorCode(parsed.error, response.status);
      throw new PhotoApiError(code, errorMessageFor(code, undefined, parsed.error));
    }
    throw new PhotoApiError(
      "invalid_response",
      errorMessageFor("invalid_response", undefined, "tg-search photo API did not return an image"),
    );
  }

  const mimeType = contentType.split(";")[0].trim().toLowerCase();
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength === 0) {
    throw new PhotoApiError("invalid_response", "tg-search photo API returned an empty image");
  }
  if (buffer.byteLength > MAX_PHOTO_BYTES) {
    throw new PhotoApiError(
      "invalid_response",
      `Photo exceeds size limit (${MAX_PHOTO_BYTES} bytes)`,
    );
  }

  return {
    chat_id,
    message_id,
    mimeType,
    data: buffer.toString("base64"),
    byteLength: buffer.byteLength,
  };
}
