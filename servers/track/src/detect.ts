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
/** IMpb / Confirmation: 20–22 digits starting 92–95 (common USPS ranges). */
const USPS_IMPB_RE = /^9[2-5]\d{18,20}$/;
/** Any 20–22 digit string starting with 9 (broader USPS, may also be FedEx). */
const USPS_DIGIT_RE = /^9\d{19,21}$/;

/**
 * Strip a USPS UCC/EAN Application Identifier routing prefix:
 * `420` + ZIP5 (or ZIP+4) prepended to an IMpb tracking number.
 * Returns the inner tracking number when recognized; otherwise the input.
 */
export function stripUspsRoutingPrefix(trackingNumber: string): string {
  const n = normalizeTrackingNumber(trackingNumber);
  if (!n.startsWith("420") || !DIGITS_RE.test(n)) return n;

  const zip5Rest = n.slice(8); // 420 + ZIP5
  if (USPS_DIGIT_RE.test(zip5Rest)) return zip5Rest;

  const zip9Rest = n.slice(12); // 420 + ZIP+4 (9 digits)
  if (USPS_DIGIT_RE.test(zip9Rest)) return zip9Rest;

  return n;
}

/**
 * Detect candidate carriers from tracking-number format.
 *
 * Rules:
 * - UPS: `1Z` + 16 alphanumeric (18 chars total)
 * - FedEx: 12 / 15 / 20 / 22 digits
 * - USPS: 20–22 digits starting with `9` (esp. IMpb 92–95),
 *   `420`+ZIP–prefixed barcodes, or S10 international `XX123456789US`
 *
 * Ambiguous 20–22 digit numbers starting with `9` yield both usps and fedex
 * (usps first). Callers may try candidates in order or return the list.
 */
export function detectCarriers(trackingNumber: string): Carrier[] {
  const n = stripUspsRoutingPrefix(normalizeTrackingNumber(trackingNumber));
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
    const uspsDigits = USPS_DIGIT_RE.test(n) || USPS_IMPB_RE.test(n);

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
