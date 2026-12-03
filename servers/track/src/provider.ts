import type { Carrier, TrackingResult } from "./types.js";

/**
 * Carrier tracking provider contract.
 * Real FedEx/UPS/USPS implementations land in CRE-24/25/26.
 */
export interface TrackProvider {
  /** Stable id used in registry keys and cache namespaces. */
  readonly id: Carrier | "stub";

  /** True when env credentials (or stub enable flag) are present. */
  isConfigured(): boolean;

  /** Whether this provider claims the tracking number by format. */
  detect(trackingNumber: string): boolean;

  /** Fetch tracking details from the carrier API (or stub fixtures). */
  track(trackingNumber: string): Promise<TrackingResult>;

  /** Map a raw carrier payload into the unified TrackingResult model. */
  normalize(raw: unknown, trackingNumber: string): TrackingResult;
}
