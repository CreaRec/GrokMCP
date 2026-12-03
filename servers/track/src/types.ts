/** Supported carriers for tracking lookups. */
export type Carrier = "fedex" | "ups" | "usps";

/** Normalized shipment status shared across carriers. */
export type TrackingStatus =
  | "pre_transit"
  | "in_transit"
  | "out_for_delivery"
  | "delivered"
  | "exception"
  | "unknown";

export interface TrackingEvent {
  /** ISO-8601 timestamp with timezone offset or Z. */
  time: string;
  location?: string;
  description: string;
  /** Carrier event / scan code when available (e.g. USPS eventCode). */
  code?: string;
}

/** Unified tracking response returned by every provider after normalize(). */
export interface TrackingResult {
  carrier: Carrier;
  trackingNumber: string;
  status: TrackingStatus;
  /** Original carrier status text when available. */
  statusRaw?: string;
  service?: string;
  lastLocation?: string;
  /** ISO-8601 estimated delivery when known. */
  estimatedDelivery?: string;
  /** ISO-8601 actual delivery when known. */
  deliveredAt?: string;
  signedBy?: string;
  events: TrackingEvent[];
}

export const CARRIERS: readonly Carrier[] = ["ups", "fedex", "usps"] as const;

export function isCarrier(value: string): value is Carrier {
  return (CARRIERS as readonly string[]).includes(value);
}
