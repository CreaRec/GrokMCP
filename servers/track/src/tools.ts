import { z } from "zod";
import { getConfig } from "./config.js";
import { TrackError, trackErrorToPayload } from "./errors.js";
import { createRegistry } from "./registry.js";
import { ResultCache } from "./result-cache.js";
import { parseCarrierArg, TrackService } from "./track-service.js";

const trackingNumberSchema = z.union([
  z.string().min(1),
  z.array(z.string().min(1)).min(1),
]);

export const trackArgsSchema = z
  .object({
    trackingNumbers: trackingNumberSchema.optional(),
    trackingNumber: trackingNumberSchema.optional(),
    carrier: z.enum(["fedex", "ups", "usps"]).optional(),
  })
  .strict()
  .refine(
    (value) => value.trackingNumbers !== undefined || value.trackingNumber !== undefined,
    { message: "Provide trackingNumbers (or trackingNumber)" },
  );

export type TrackArgs = z.infer<typeof trackArgsSchema>;

function normalizeNumbers(args: TrackArgs): string[] {
  const raw = args.trackingNumbers ?? args.trackingNumber;
  if (raw === undefined) return [];
  return Array.isArray(raw) ? raw : [raw];
}

let sharedService: TrackService | undefined;

export function getTrackService(): TrackService {
  if (!sharedService) {
    const config = getConfig();
    // Registry enables stub when TRACK_STUB_ENABLED or NODE_ENV=test.
    const registry = createRegistry();
    sharedService = new TrackService({
      registry,
      cache: new ResultCache({ ttlMs: config.resultCacheTtlMs }),
      maxRetries: config.maxRetries,
    });
  }
  return sharedService;
}

/** Test helper to inject a service instance. */
export function setTrackServiceForTests(service: TrackService | undefined): void {
  sharedService = service;
}

export async function runTrackTool(
  args: TrackArgs,
  service: TrackService = getTrackService(),
): Promise<{ ok: boolean; data?: unknown; error?: unknown }> {
  try {
    const carrier = parseCarrierArg(args.carrier);
    const numbers = normalizeNumbers(args);
    if (numbers.length === 0) {
      throw new TrackError("invalid_input", "At least one tracking number is required", {
        retryable: false,
      });
    }
    // Top-level ok reflects request acceptance; per-number outcomes carry detail.
    const data = await service.trackMany(numbers, carrier);
    return { ok: true, data };
  } catch (err) {
    if (err instanceof TrackError) {
      return { ok: false, error: trackErrorToPayload(err) };
    }
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}
