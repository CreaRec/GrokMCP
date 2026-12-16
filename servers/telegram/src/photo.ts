import { getConfig, type TelegramSearchConfig } from "./config.js";

/**
 * tg-search photo contract (CreaRec/tg-search#10 + #11):
 *
 *   GET|POST {TG_SEARCH_API_URL}/photo?chat_id=<id>&message_id=<id>
 *   Authorization: Bearer <token>
 *
 * Success 200 JSON:
 *   { chat_id, message_id, mime_type, size, data_base64, cached? }
 *
 * Errors JSON `{ error, message, retry_after? }` (+ Retry-After header for waits):
 *   bad_request | not_photo | unauthorized | forbidden | not_found |
 *   too_large | flood_wait | telegram_error | session_unavailable |
 *   sync_in_progress (HTTP 503 while nightly tg-sync holds the session)
 */

export const PHOTO_PATH = "/photo";
/** Match tg-search MAX_PHOTO_BYTES (secondary guard on decoded payload). */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export type PhotoErrorCode =
  | "bad_request"
  | "not_photo"
  | "forbidden"
  | "not_found"
  | "too_large"
  | "flood_wait"
  | "telegram_error"
  | "session_unavailable"
  | "sync_in_progress"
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
  /** True when tg-search served the photo from disk cache (CRE-42). */
  cached?: boolean;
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

interface UpstreamPhotoSuccess {
  chat_id?: string | number;
  message_id?: number;
  mime_type?: string;
  size?: number;
  data_base64?: string;
  cached?: boolean;
}

interface UpstreamPhotoError {
  error?: string;
  message?: string;
  retry_after?: number;
}

export function normalizeMessageId(raw: number | string): number {
  const n = typeof raw === "number" ? raw : Number.parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) {
    throw new PhotoApiError("bad_request", "message_id must be a positive integer");
  }
  return n;
}

export function normalizeChatId(raw: string | number): string {
  const id = String(raw).trim();
  if (!id) throw new PhotoApiError("bad_request", "chat_id is required");
  return id;
}

function parseJsonBody(text: string): UpstreamPhotoSuccess & UpstreamPhotoError {
  if (!text) return {};
  try {
    return JSON.parse(text) as UpstreamPhotoSuccess & UpstreamPhotoError;
  } catch {
    return {};
  }
}

const KNOWN_CODES = new Set<PhotoErrorCode>([
  "bad_request",
  "not_photo",
  "forbidden",
  "not_found",
  "too_large",
  "flood_wait",
  "telegram_error",
  "session_unavailable",
  "sync_in_progress",
  "unauthorized",
]);

export function mapErrorCode(raw: string | undefined, status: number): PhotoErrorCode {
  const code = (raw ?? "").trim().toLowerCase().replace(/\s+/g, "_");
  if (KNOWN_CODES.has(code as PhotoErrorCode)) return code as PhotoErrorCode;

  // Legacy / alternate spellings from earlier drafts
  if (code === "not_a_photo") return "not_photo";
  if (code === "not_allowed") return "forbidden";

  if (status === 400) return "bad_request";
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 413) return "too_large";
  if (status === 429) return "flood_wait";
  if (status === 502) return "telegram_error";
  // Plain 503 without a known body code stays session_unavailable — never
  // invent sync_in_progress from status alone (that requires the explicit code).
  if (status === 503) return "session_unavailable";
  return "unknown";
}

/** Prefer JSON retry_after; fall back to the Retry-After response header (seconds). */
export function resolveRetryAfter(
  bodyRetryAfter: unknown,
  response: { headers: { get(name: string): string | null } },
): number | undefined {
  if (typeof bodyRetryAfter === "number" && Number.isFinite(bodyRetryAfter)) {
    return Math.max(0, Math.trunc(bodyRetryAfter));
  }
  const header = response.headers.get("retry-after") ?? response.headers.get("Retry-After");
  if (header) {
    const n = Number.parseInt(header.trim(), 10);
    if (Number.isFinite(n) && n >= 0) return Math.trunc(n);
  }
  return undefined;
}

export function errorMessageFor(
  code: PhotoErrorCode,
  retryAfter?: number,
  apiMessage?: string,
): string {
  // Distinct assistant-facing copy for sync lock (do not reuse session/Telegram wording).
  if (code === "sync_in_progress") {
    return typeof retryAfter === "number"
      ? `Telegram sync is running right now; retry this photo in about ${retryAfter} seconds (photos already in cache are still available).`
      : "Telegram sync is running right now; retry this photo after sync finishes (photos already in cache are still available).";
  }

  if (apiMessage && apiMessage.trim() && code !== "unknown") {
    // Prefer tg-search's human message when present; still specialize flood_wait.
    if (code === "flood_wait" && typeof retryAfter === "number" && retryAfter > 0) {
      return `${apiMessage.trim()} (retry after ${retryAfter} seconds)`;
    }
    return apiMessage.trim();
  }

  switch (code) {
    case "bad_request":
      return "Invalid photo request (bad chat_id or message_id)";
    case "not_found":
      return "Photo not found for this chat_id/message_id";
    case "not_photo":
      return "Message is not a photo";
    case "forbidden":
      return "Photo download not allowed for this chat";
    case "too_large":
      return "Photo exceeds size limit";
    case "flood_wait":
      return typeof retryAfter === "number" && retryAfter > 0
        ? `Telegram flood wait; retry after ${retryAfter} seconds`
        : "Telegram flood wait; retry later";
    case "telegram_error":
      return "Telegram failed to download the photo";
    case "session_unavailable":
      return "Telegram session unavailable";
    case "unauthorized":
      return "tg-search API unauthorized";
    case "invalid_response":
      return "tg-search photo API returned an invalid response";
    case "timeout":
      return "tg-search photo API timed out";
    default:
      return apiMessage?.trim() || "tg-search photo API error";
  }
}

/**
 * MCP tool error payload for PhotoApiError.
 * sync_in_progress uses a structured shape so the assistant can retry distinctly.
 */
export function photoToolErrorPayload(err: PhotoApiError): Record<string, unknown> {
  if (err.code === "sync_in_progress") {
    const payload: Record<string, unknown> = {
      ok: false,
      error: "sync_in_progress",
      message: err.message,
    };
    if (typeof err.retryAfter === "number") {
      payload.retry_after = err.retryAfter;
    }
    return payload;
  }
  return { ok: false, error: err.message };
}

/** Success metadata text block for telegram_get_photo (no image bytes). */
export function photoSuccessMetadata(photo: PhotoResult): Record<string, unknown> {
  const meta: Record<string, unknown> = {
    ok: true,
    chat_id: photo.chat_id,
    message_id: photo.message_id,
    mime_type: photo.mimeType,
    bytes: photo.byteLength,
  };
  if (typeof photo.cached === "boolean") {
    meta.cached = photo.cached;
  }
  return meta;
}

function isImageMime(mime: string): boolean {
  return mime.split(";")[0].trim().toLowerCase().startsWith("image/");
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
        Accept: "application/json",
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

  const text = await response.text();
  const parsed = parseJsonBody(text);

  if (!response.ok) {
    const code = mapErrorCode(
      typeof parsed.error === "string" ? parsed.error : undefined,
      response.status,
    );
    const retryAfter = resolveRetryAfter(parsed.retry_after, response);
    const apiMessage =
      typeof parsed.message === "string" && parsed.message
        ? parsed.message
        : typeof parsed.error === "string" && parsed.error && code === "unknown"
          ? `tg-search photo API error: ${parsed.error}`
          : undefined;
    throw new PhotoApiError(code, errorMessageFor(code, retryAfter, apiMessage), retryAfter);
  }

  const dataBase64 = typeof parsed.data_base64 === "string" ? parsed.data_base64.trim() : "";
  const mimeType =
    typeof parsed.mime_type === "string" && parsed.mime_type.trim()
      ? parsed.mime_type.trim().toLowerCase()
      : "";

  if (!dataBase64 || !mimeType || !isImageMime(mimeType)) {
    throw new PhotoApiError(
      "invalid_response",
      errorMessageFor("invalid_response", undefined, "tg-search photo API did not return image data"),
    );
  }

  let buffer: Buffer;
  try {
    buffer = Buffer.from(dataBase64, "base64");
  } catch {
    throw new PhotoApiError("invalid_response", "tg-search photo API returned invalid base64");
  }

  if (buffer.byteLength === 0) {
    throw new PhotoApiError("invalid_response", "tg-search photo API returned an empty image");
  }
  if (buffer.byteLength > MAX_PHOTO_BYTES) {
    throw new PhotoApiError("too_large", `Photo exceeds size limit (${MAX_PHOTO_BYTES} bytes)`);
  }

  const reportedSize =
    typeof parsed.size === "number" && Number.isFinite(parsed.size) ? Math.trunc(parsed.size) : undefined;
  const byteLength = reportedSize && reportedSize > 0 ? reportedSize : buffer.byteLength;

  return {
    chat_id: parsed.chat_id !== undefined ? String(parsed.chat_id) : chat_id,
    message_id:
      typeof parsed.message_id === "number" && Number.isFinite(parsed.message_id)
        ? Math.trunc(parsed.message_id)
        : message_id,
    mimeType: mimeType.split(";")[0].trim(),
    data: dataBase64,
    byteLength,
    ...(typeof parsed.cached === "boolean" ? { cached: parsed.cached } : {}),
  };
}
