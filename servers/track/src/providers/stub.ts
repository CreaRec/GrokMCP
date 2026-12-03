import { detectCarriers, normalizeTrackingNumber } from "../detect.js";
import { TrackError } from "../errors.js";
import { stubShipments } from "../fixtures/stub-shipments.js";
import type { TrackProvider } from "../provider.js";
import type { Carrier, TrackingEvent, TrackingResult, TrackingStatus } from "../types.js";

const STATUSES = new Set<TrackingStatus>([
  "pre_transit",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "exception",
  "unknown",
]);

function envFlag(env: NodeJS.ProcessEnv, name: string): boolean {
  const raw = env[name]?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

function asStatus(value: unknown): TrackingStatus {
  if (typeof value === "string" && STATUSES.has(value as TrackingStatus)) {
    return value as TrackingStatus;
  }
  return "unknown";
}

function asEvents(value: unknown): TrackingEvent[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    const row = item as Record<string, unknown>;
    const event: TrackingEvent = {
      time: String(row.time ?? ""),
      description: String(row.description ?? ""),
    };
    if (typeof row.location === "string" && row.location) {
      event.location = row.location;
    }
    if (typeof row.code === "string" && row.code) {
      event.code = row.code;
    }
    return event;
  });
}

function asOptionalString(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value;
  return undefined;
}

/**
 * Fixture-backed provider for unit tests and local smoke (`TRACK_STUB_ENABLED`).
 * Not for production use with real shipments.
 */
export function createStubProvider(options: {
  env?: NodeJS.ProcessEnv;
  data?: Record<string, TrackingResult | Record<string, unknown>>;
  /** When true, isConfigured() always returns true (registry includeStub path). */
  forceEnabled?: boolean;
} = {}): TrackProvider {
  const env = options.env ?? process.env;
  const data = options.data ?? stubShipments;
  const forceEnabled = options.forceEnabled ?? false;

  return {
    id: "stub",

    isConfigured() {
      if (forceEnabled) return true;
      return envFlag(env, "TRACK_STUB_ENABLED") || env.NODE_ENV === "test";
    },

    detect(trackingNumber: string) {
      const normalized = normalizeTrackingNumber(trackingNumber);
      if (data[normalized]) return true;
      return detectCarriers(normalized).length > 0;
    },

    async track(trackingNumber: string) {
      const normalized = normalizeTrackingNumber(trackingNumber);
      const raw = data[normalized];
      if (!raw) {
        throw new TrackError(
          "not_found",
          `Stub provider has no fixture for tracking number ${normalized}`,
          { trackingNumber: normalized, carrier: "stub", retryable: false },
        );
      }
      return this.normalize(raw, normalized);
    },

    normalize(raw: unknown, trackingNumber: string): TrackingResult {
      if (!raw || typeof raw !== "object") {
        throw new TrackError("upstream", "Stub normalize expected an object payload", {
          trackingNumber,
          carrier: "stub",
        });
      }
      const row = raw as Record<string, unknown>;
      const carrier = (asOptionalString(row.carrier) ??
        detectCarriers(trackingNumber)[0] ??
        "fedex") as Carrier;

      const result: TrackingResult = {
        carrier,
        trackingNumber: asOptionalString(row.trackingNumber) ?? trackingNumber,
        status: asStatus(row.status),
        events: asEvents(row.events),
      };

      const statusRaw = asOptionalString(row.statusRaw);
      if (statusRaw) result.statusRaw = statusRaw;
      const service = asOptionalString(row.service);
      if (service) result.service = service;
      const lastLocation = asOptionalString(row.lastLocation);
      if (lastLocation) result.lastLocation = lastLocation;
      const estimatedDelivery = asOptionalString(row.estimatedDelivery);
      if (estimatedDelivery) result.estimatedDelivery = estimatedDelivery;
      const deliveredAt = asOptionalString(row.deliveredAt);
      if (deliveredAt) result.deliveredAt = deliveredAt;
      const signedBy = asOptionalString(row.signedBy);
      if (signedBy) result.signedBy = signedBy;

      return result;
    },
  };
}
