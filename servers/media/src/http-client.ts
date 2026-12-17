export type FetchFn = typeof fetch;

export class HttpError extends Error {
  readonly status: number;
  readonly bodyText: string;

  constructor(service: string, status: number, statusText: string, bodyText: string) {
    const snippet = bodyText.replace(/\s+/g, " ").trim().slice(0, 200);
    super(
      `${service} returned HTTP ${status} ${statusText}${snippet ? `: ${snippet}` : ""}`,
    );
    this.name = "HttpError";
    this.status = status;
    this.bodyText = bodyText;
  }
}

export interface JsonRequestOptions {
  service: string;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  /** String body, or FormData (do not set Content-Type — fetch adds the multipart boundary). */
  body?: string | FormData;
  timeoutMs: number;
  fetchImpl?: FetchFn;
  /** When true, return raw text instead of parsing JSON. */
  raw?: boolean;
}

export interface JsonResponse {
  status: number;
  headers: Headers;
  body: unknown;
  text: string;
}

export async function requestJson(options: JsonRequestOptions): Promise<JsonResponse> {
  const {
    service,
    url,
    method = "GET",
    headers = {},
    body,
    timeoutMs,
    fetchImpl = fetch,
    raw = false,
  } = options;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method,
      headers,
      body,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      const timeout = new Error(`${service} timed out after ${timeoutMs}ms`);
      timeout.name = "TimeoutError";
      throw timeout;
    }
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`${service} unreachable at ${url}: ${message}`);
  } finally {
    clearTimeout(timer);
  }

  const text = await response.text();

  if (!response.ok) {
    throw new HttpError(service, response.status, response.statusText, text);
  }

  if (raw || text.length === 0) {
    return { status: response.status, headers: response.headers, body: text, text };
  }

  try {
    return {
      status: response.status,
      headers: response.headers,
      body: JSON.parse(text) as unknown,
      text,
    };
  } catch {
    throw new Error(`${service} returned invalid JSON from ${url}`);
  }
}

export function bytesToGb(bytes: number | null | undefined): number | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return null;
  return Math.round((bytes / 1e9) * 1000) / 1000;
}

export function shortOverview(text: string | null | undefined, max = 220): string | null {
  if (!text) return null;
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (cleaned.length <= max) return cleaned;
  return `${cleaned.slice(0, max - 1).trimEnd()}…`;
}

export function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}
