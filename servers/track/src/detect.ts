import type { Carrier } from "./types.js";

/**
 * Normalize a tracking number for detection: strip spaces/hyphens, uppercase.
 */
export function normalizeTrackingNumber(raw: string): string {
  return raw.replace(/[\s-]+/g, "").toUpperCase();
}

const UPS_RE = /^1Z[0-9A-Z]{16}$/;
const S10_RE = /^[A-Z]{2}\d{9}[A-Z]{2}$/;
const DIGITS_RE = /^\d+$/;

/**
 * Detect candidate carriers from tracking-number format.
 *
 * Rules:
 * - UPS: `1Z` + 16 alphanumeric (18 chars total)
 * - FedEx: 12 / 15 / 20 / 22 digits
 * - USPS: 20–22 digits starting with `9`, or S10 international `XX123456789US`
 *
 * Ambiguous 20–22 digit numbers starting with `9` yield both usps and fedex
 * (usps first). Callers may try candidates in order or return the list.
 */
export function detectCarriers(trackingNumber: string): Carrier[] {
  const n = normalizeTrackingNumber(trackingNumber);
  if (!n) return [];

  if (UPS_RE.test(n)) {
    return ["ups"];
  }

  // S10 / UPU: country code at end; USPS when destination/origin is US.
  if (S10_RE.test(n) && (n.endsWith("US") || n.startsWith("US"))) {
    return ["usps"];
  }
  // Other S10 codes are still typically USPS-handled international mail when
  // tracked via USPS API in this product; keep as usps candidate.
  if (S10_RE.test(n)) {
    return ["usps"];
  }

  if (DIGITS_RE.test(n)) {
    const len = n.length;
    const fedexLengths = len === 12 || len === 15 || len === 20 || len === 22;
    const uspsDigits = (len === 20 || len === 21 || len === 22) && n.startsWith("9");

    if (uspsDigits && fedexLengths) {
      return ["usps", "fedex"];
    }
    if (uspsDigits) {
      return ["usps"];
    }
    if (fedexLengths) {
      return ["fedex"];
    }
  }

  return [];
}

/** Prefer a single carrier when unambiguous; otherwise null. */
export function detectCarrier(trackingNumber: string): Carrier | null {
  const carriers = detectCarriers(trackingNumber);
  return carriers.length === 1 ? carriers[0]! : null;
}
