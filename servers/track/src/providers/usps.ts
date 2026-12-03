import { getConfig } from "../config.js";
import { detectCarriers, normalizeTrackingNumber, stripUspsRoutingPrefix } from "../detect.js";
import { TrackError } from "../errors.js";
import {
  sharedOAuthTokenCache,
  type OAuthTokenCache,
  type OAuthTokenResponse,
} from "../oauth-cache.js";
import type { TrackProvider } from "../provider.js";
import type { TrackingEvent, TrackingResult, TrackingStatus } from "../types.js";

const DEFAULT_BASE_URL = "https://apis.usps.com";
const OAUTH_PATH = "/oauth2/v3/token";
const TRACKING_PATH = "/tracking/v3/tracking";

export interface UspsProviderOptions {
  env?: NodeJS.ProcessEnv;
  oauthCache?: OAuthTokenCache;
  /** Injectable fetch for tests (recorded fixtures; no network). */
  fetchImpl?: typeof fetch;
  httpTimeoutMs?: number;
}

interface UspsCredentials {
  clientId: string;
  clientSecret: string;
  baseUrl: string;
}

interface UspsTrackingEvent {
  eventType?: string | null;
  eventTimestamp?: string | null;
  eventCountry?: string | null;
  eventCity?: string | null;
  eventState?: string | null;
  eventZIP?: string | null;
  firm?: string | null;
  name?: string | null;
  authorizedAgent?: string | null;
  eventCode?: string | null;
  additionalProp?: unknown;
  eventDescription?: string | null;
}

/** DETAIL expand payload from USPS Tracking API v3 (api-examples schema). */
export interface UspsTrackingDetail {
  trackingNumber?: string;
  status?: string;
  statusCategory?: string;
  statusSummary?: string;
  mailClass?: string;
  mailType?: string;
  services?: string | string[];
  serviceTypeCode?: string;
  originCity?: string;
  originState?: string;
  originZIP?: string;
  destinationCity?: string;
  destinationState?: string;
  destinationZIP?: string;
  expectedDeliveryDate?: string | null;
  anticipatedDeliveryDate?: string | null;
  predictedDeliveryDate?: string | null;
  deliveryDate?: string | null;
  deliveredDate?: string | null;
  trackingEvents?: UspsTrackingEvent[];
  error?: unknown;
  // Allow additional upstream fields without failing normalize().
  [key: string]: unknown;
}

function readEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name];
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function readCredentials(env: NodeJS.ProcessEnv): UspsCredentials | undefined {
  const clientId = readEnv(env, "USPS_CLIENT_ID");
  const clientSecret = readEnv(env, "USPS_CLIENT_SECRET");
  if (!clientId || !clientSecret) return undefined;
  const baseUrl = (readEnv(env, "USPS_BASE_URL") ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  return { clientId, clientSecret, baseUrl };
}

function stripHtml(value: string): string {
  return value.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
}

function asOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function formatLocation(parts: {
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  country?: string | null;
}): string | undefined {
  const city = asOptionalString(parts.city ?? undefined);
  const state = asOptionalString(parts.state ?? undefined);
  const zip = asOptionalString(parts.zip ?? undefined);
  const country = asOptionalString(parts.country ?? undefined);
  const locality = [city, state].filter(Boolean).join(", ");
  const withZip = [locality, zip].filter(Boolean).join(" ");
  const full = [withZip, country && country.toUpperCase() !== "US" ? country : undefined]
    .filter(Boolean)
    .join(", ");
  return full || undefined;
}

/**
 * Normalize USPS free-form status / statusCategory into the shared enum.
 */
export function mapUspsStatus(
  status?: string | null,
  statusCategory?: string | null,
): TrackingStatus {
  const category = (statusCategory ?? "").trim().toLowerCase();
  const text = (status ?? "").trim().toLowerCase();
  const blob = `${category} ${text}`.trim();

  if (!blob) return "unknown";

  if (
    /\bdelivered\b/.test(blob) &&
    !/\bdelivery attempted\b|\bnotice left\b|\bundeliverable\b/.test(blob)
  ) {
    return "delivered";
  }
  if (/\bout for delivery\b/.test(blob)) return "out_for_delivery";
  if (
    /\bpre-?shipment\b|\blabel created\b|\bawaiting item\b|\bshipping label\b|\belectronic shipping info received\b/.test(
      blob,
    )
  ) {
    return "pre_transit";
  }
  if (
    /\balert\b|\bexception\b|\breturn to sender\b|\bundeliverable\b|\brefused\b|\bdamage\b|\bseized\b|\bdead mail\b|\bdelivery attempted\b|\bnotice left\b|\bno access\b/.test(
      blob,
    )
  ) {
    return "exception";
  }
  if (
    /\bin transit\b|\baccepted\b|\barrived\b|\bdeparted\b|\bpossession\b|\bforwarded\b|\bprocessed\b|\bdistribution\b|\ben route\b|\bavailable for pickup\b|\bheld\b/.test(
      blob,
    )
  ) {
    return "in_transit";
  }

  return "unknown";
}

function toIsoTimestamp(raw: string | null | undefined): string | undefined {
  const value = asOptionalString(raw ?? undefined);
  if (!value) return undefined;

  // Date-only YYYY-MM-DD → midnight UTC
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return `${value}T00:00:00Z`;
  }

  // Keep valid ISO-8601 strings as-is when they already include a timezone.
  if (
    /^\d{4}-\d{2}-\d{2}T/.test(value) &&
    (value.endsWith("Z") || /[+-]\d{2}:?\d{2}$/.test(value))
  ) {
    return value;
  }

  const parsed = Date.parse(value);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString();
  }
  return value;
}

function mapEvent(raw: UspsTrackingEvent): TrackingEvent {
  const description =
    asOptionalString(raw.eventType ?? undefined) ??
    asOptionalString(raw.eventDescription ?? undefined) ??
    "";
  const event: TrackingEvent = {
    time: toIsoTimestamp(raw.eventTimestamp) ?? "",
    description,
  };
  const location = formatLocation({
    city: raw.eventCity,
    state: raw.eventState,
    zip: raw.eventZIP,
    country: raw.eventCountry,
  });
  if (location) event.location = location;
  const code = asOptionalString(raw.eventCode ?? undefined);
  if (code) event.code = code;
  return event;
}

function pickExpectedDelivery(raw: UspsTrackingDetail): string | undefined {
  return (
    toIsoTimestamp(raw.expectedDeliveryDate) ??
    toIsoTimestamp(raw.anticipatedDeliveryDate) ??
    toIsoTimestamp(raw.predictedDeliveryDate)
  );
}

function pickDeliveredAt(
  status: TrackingStatus,
  events: TrackingEvent[],
  raw: UspsTrackingDetail,
): string | undefined {
  const fromField =
    toIsoTimestamp(raw.deliveryDate) ?? toIsoTimestamp(raw.deliveredDate);
  if (fromField) return fromField;
  if (status !== "delivered") return undefined;
  const deliveredEvent = events.find((e) => /\bdelivered\b/i.test(e.description));
  return deliveredEvent?.time || events[0]?.time || undefined;
}

function extractErrorMessage(body: unknown, fallback: string): string {
  if (!body || typeof body !== "object") return fallback;
  const row = body as Record<string, unknown>;
  if (typeof row.message === "string" && row.message.trim()) return row.message.trim();
  if (typeof row.error === "string" && row.error.trim()) return row.error.trim();
  if (row.error && typeof row.error === "object") {
    const nested = row.error as Record<string, unknown>;
    if (typeof nested.message === "string" && nested.message.trim()) {
      return nested.message.trim();
    }
  }
  if (typeof row.errorDescription === "string" && row.errorDescription.trim()) {
    return row.errorDescription.trim();
  }
  if (Array.isArray(row.errors) && row.errors[0] && typeof row.errors[0] === "object") {
    const first = row.errors[0] as Record<string, unknown>;
    if (typeof first.message === "string" && first.message.trim()) return first.message.trim();
  }
  return fallback;
}

function mapHttpError(
  status: number,
  body: unknown,
  trackingNumber: string,
): TrackError {
  const message = extractErrorMessage(body, `USPS tracking HTTP ${status}`);
  if (status === 401 || status === 403) {
    return new TrackError("auth", message, {
      status,
      carrier: "usps",
      trackingNumber,
      retryable: false,
    });
  }
  if (status === 404) {
    return new TrackError("not_found", message || `Tracking number not found: ${trackingNumber}`, {
      status,
      carrier: "usps",
      trackingNumber,
      retryable: false,
    });
  }
  if (status === 400) {
    const lower = message.toLowerCase();
    if (/not found|no record|invalid tracking|does not exist|unavailable/i.test(lower)) {
      return new TrackError("not_found", message, {
        status,
        carrier: "usps",
        trackingNumber,
        retryable: false,
      });
    }
    return new TrackError("invalid_input", message, {
      status,
      carrier: "usps",
      trackingNumber,
      retryable: false,
    });
  }
  if (status === 429) {
    return new TrackError("rate_limit", message, {
      status,
      carrier: "usps",
      trackingNumber,
      retryable: true,
    });
  }
  if (status >= 500) {
    return new TrackError("upstream", message, {
      status,
      carrier: "usps",
      trackingNumber,
      retryable: true,
    });
  }
  return new TrackError("upstream", message, {
    status,
    carrier: "usps",
    trackingNumber,
    retryable: false,
  });
}

async function readJsonBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { message: text.slice(0, 500) };
  }
}

/**
 * Live USPS Tracking API v3 provider (OAuth client_credentials).
 * Enabled when USPS_CLIENT_ID and USPS_CLIENT_SECRET are set.
 * Never logs tokens or secrets.
 */
export function createUspsProvider(options: UspsProviderOptions = {}): TrackProvider {
  const env = options.env ?? process.env;
  const oauthCache = options.oauthCache ?? sharedOAuthTokenCache;
  const fetchImpl = options.fetchImpl ?? fetch;
  const httpTimeoutMs = options.httpTimeoutMs ?? getConfig(env).httpTimeoutMs;

  async function fetchToken(creds: UspsCredentials): Promise<OAuthTokenResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), httpTimeoutMs);
    try {
      const response = await fetchImpl(`${creds.baseUrl}${OAUTH_PATH}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          grant_type: "client_credentials",
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
        }),
        signal: controller.signal,
      });
      const body = await readJsonBody(response);
      if (!response.ok) {
        throw mapHttpError(response.status, body, "");
      }
      if (!body || typeof body !== "object") {
        throw new TrackError("auth", "USPS OAuth response was empty", {
          carrier: "usps",
          retryable: false,
        });
      }
      const row = body as Record<string, unknown>;
      const accessToken = asOptionalString(row.access_token);
      if (!accessToken) {
        throw new TrackError("auth", "USPS OAuth response missing access_token", {
          carrier: "usps",
          retryable: false,
        });
      }
      const expiresIn = Number(row.expires_in);
      return {
        access_token: accessToken,
        expires_in: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 28_800,
        token_type: asOptionalString(row.token_type),
        scope: asOptionalString(row.scope),
      };
    } catch (err) {
      if (err instanceof TrackError) throw err;
      if (err instanceof Error && (/aborted|timeout|TimeoutError/i.test(err.name) || /aborted|timeout/i.test(err.message))) {
        throw new TrackError("timeout", "USPS OAuth request timed out", {
          carrier: "usps",
          retryable: true,
          cause: err,
        });
      }
      throw new TrackError(
        "auth",
        err instanceof Error ? err.message : "USPS OAuth request failed",
        { carrier: "usps", retryable: false, cause: err },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchTracking(
    creds: UspsCredentials,
    accessToken: string,
    trackingNumber: string,
  ): Promise<UspsTrackingDetail> {
    const url = `${creds.baseUrl}${TRACKING_PATH}/${encodeURIComponent(trackingNumber)}?expand=DETAIL`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), httpTimeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
        },
        signal: controller.signal,
      });
      const body = await readJsonBody(response);
      if (!response.ok) {
        throw mapHttpError(response.status, body, trackingNumber);
      }
      if (!body || typeof body !== "object") {
        throw new TrackError("upstream", "USPS tracking response was empty", {
          carrier: "usps",
          trackingNumber,
          retryable: true,
        });
      }
      return body as UspsTrackingDetail;
    } catch (err) {
      if (err instanceof TrackError) throw err;
      if (err instanceof Error && (/aborted|timeout|TimeoutError/i.test(err.name) || /aborted|timeout/i.test(err.message))) {
        throw new TrackError("timeout", "USPS tracking request timed out", {
          carrier: "usps",
          trackingNumber,
          retryable: true,
          cause: err,
        });
      }
      throw new TrackError(
        "upstream",
        err instanceof Error ? err.message : "USPS tracking request failed",
        { carrier: "usps", trackingNumber, retryable: true, cause: err },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    id: "usps",

    isConfigured() {
      return readCredentials(env) !== undefined;
    },

    detect(trackingNumber: string) {
      return detectCarriers(trackingNumber).includes("usps");
    },

    async track(trackingNumber: string) {
      const creds = readCredentials(env);
      if (!creds) {
        throw new TrackError(
          "config",
          "USPS provider is not configured (set USPS_CLIENT_ID and USPS_CLIENT_SECRET)",
          { carrier: "usps", retryable: false },
        );
      }

      const normalized = stripUspsRoutingPrefix(normalizeTrackingNumber(trackingNumber));
      const raw = await oauthCache.withAccessToken(
        "usps",
        () => fetchToken(creds),
        (accessToken) => fetchTracking(creds, accessToken, normalized),
      );
      return this.normalize(raw, normalized);
    },

    normalize(raw: unknown, trackingNumber: string): TrackingResult {
      if (!raw || typeof raw !== "object") {
        throw new TrackError("upstream", "USPS normalize expected an object payload", {
          trackingNumber,
          carrier: "usps",
        });
      }
      const detail = raw as UspsTrackingDetail;

      // Some error bodies still return HTTP 200 with an error envelope.
      if (detail.error && !detail.trackingNumber && !detail.status && !detail.trackingEvents) {
        throw mapHttpError(404, detail, trackingNumber);
      }

      const events = Array.isArray(detail.trackingEvents)
        ? detail.trackingEvents.map(mapEvent)
        : [];

      const statusRaw =
        asOptionalString(detail.status) ??
        asOptionalString(detail.statusSummary) ??
        asOptionalString(detail.statusCategory);
      const status = mapUspsStatus(detail.status, detail.statusCategory);

      const mailClass = asOptionalString(detail.mailClass);
      const service = mailClass ? stripHtml(mailClass) : undefined;

      const lastLocation =
        (events[0]?.location ? events[0].location : undefined) ??
        formatLocation({
          city: detail.originCity,
          state: detail.originState,
          zip: detail.originZIP,
        });

      const result: TrackingResult = {
        carrier: "usps",
        trackingNumber:
          asOptionalString(detail.trackingNumber) ??
          stripUspsRoutingPrefix(normalizeTrackingNumber(trackingNumber)),
        status,
        events,
      };

      if (statusRaw) result.statusRaw = statusRaw;
      if (service) result.service = service;
      if (lastLocation) result.lastLocation = lastLocation;

      const estimatedDelivery = pickExpectedDelivery(detail);
      if (estimatedDelivery) result.estimatedDelivery = estimatedDelivery;

      const deliveredAt = pickDeliveredAt(status, events, detail);
      if (deliveredAt) result.deliveredAt = deliveredAt;

      const deliveredRaw = detail.trackingEvents?.find((e) =>
        /\bdelivered\b/i.test(String(e.eventType ?? "")),
      );
      const signedBy =
        asOptionalString(deliveredRaw?.name ?? undefined) ??
        asOptionalString(detail.trackingEvents?.[0]?.name ?? undefined);
      if (signedBy) result.signedBy = signedBy;

      return result;
    },
  };
}
