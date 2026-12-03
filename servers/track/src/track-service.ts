import { detectCarriers, normalizeTrackingNumber } from "./detect.js";
import {
  TrackError,
  isTrackError,
  toTrackError,
  trackErrorToPayload,
} from "./errors.js";
import type { ProviderRegistry } from "./registry.js";
import { ResultCache } from "./result-cache.js";
import { withRetries } from "./retry.js";
import type { Carrier, TrackingResult } from "./types.js";
import { isCarrier } from "./types.js";

export interface TrackServiceOptions {
  registry: ProviderRegistry;
  cache?: ResultCache;
  maxRetries?: number;
  /** When true and multiple format candidates remain unresolved, return them. */
  returnCandidatesOnAmbiguity?: boolean;
}

export interface TrackNumberSuccess {
  ok: true;
  trackingNumber: string;
  data: TrackingResult;
  cached?: boolean;
}

export interface TrackNumberFailure {
  ok: false;
  trackingNumber: string;
  error: Record<string, unknown>;
}

export type TrackNumberOutcome = TrackNumberSuccess | TrackNumberFailure;

export interface TrackServiceResult {
  results: TrackNumberOutcome[];
}

export class TrackService {
  private readonly registry: ProviderRegistry;
  private readonly cache: ResultCache;
  private readonly maxRetries: number;
  private readonly returnCandidatesOnAmbiguity: boolean;

  constructor(options: TrackServiceOptions) {
    this.registry = options.registry;
    this.cache = options.cache ?? new ResultCache();
    this.maxRetries = options.maxRetries ?? 2;
    this.returnCandidatesOnAmbiguity = options.returnCandidatesOnAmbiguity ?? true;
  }

  async trackMany(
    trackingNumbers: string[],
    carrier?: Carrier,
  ): Promise<TrackServiceResult> {
    const results: TrackNumberOutcome[] = [];
    for (const raw of trackingNumbers) {
      results.push(await this.trackOne(raw, carrier));
    }
    return { results };
  }

  async trackOne(rawNumber: string, carrier?: Carrier): Promise<TrackNumberOutcome> {
    const trackingNumber = normalizeTrackingNumber(rawNumber);
    if (!trackingNumber) {
      return {
        ok: false,
        trackingNumber: rawNumber,
        error: trackErrorToPayload(
          new TrackError("invalid_input", "Tracking number must not be empty", {
            retryable: false,
          }),
        ),
      };
    }

    try {
      const data = await this.resolve(trackingNumber, carrier);
      return { ok: true, trackingNumber, data };
    } catch (err) {
      const trackErr = isTrackError(err) ? err : toTrackError(err);
      return {
        ok: false,
        trackingNumber,
        error: trackErrorToPayload(trackErr),
      };
    }
  }

  private async resolve(
    trackingNumber: string,
    carrierHint?: Carrier,
  ): Promise<TrackingResult & { cached?: boolean }> {
    const formatCandidates = carrierHint
      ? [carrierHint]
      : detectCarriers(trackingNumber);

    if (formatCandidates.length === 0 && !carrierHint) {
      // Stub may still know the number even if format is unknown.
      const stub = this.registry.get("stub");
      if (stub?.isConfigured() && stub.detect(trackingNumber)) {
        return this.trackWithProvider(stub, trackingNumber);
      }
      throw new TrackError(
        "invalid_input",
        `Unrecognized tracking number format: ${trackingNumber}`,
        { trackingNumber, retryable: false },
      );
    }

    const providers = this.registry.candidatesFor(
      trackingNumber,
      carrierHint,
    );

    // Prefer real carrier providers matching format order; stub last.
    const ordered = orderProviders(providers, formatCandidates);

    if (ordered.length === 0) {
      if (this.returnCandidatesOnAmbiguity && formatCandidates.length > 1) {
        throw new TrackError(
          "ambiguous",
          `Tracking number matches multiple carriers (${formatCandidates.join(", ")}), but none are configured`,
          {
            trackingNumber,
            candidates: formatCandidates,
            retryable: false,
          },
        );
      }
      throw new TrackError(
        "no_provider",
        carrierHint
          ? `No configured provider for carrier ${carrierHint}`
          : `No configured provider for tracking number ${trackingNumber} (detected: ${formatCandidates.join(", ") || "none"})`,
        {
          trackingNumber,
          carrier: carrierHint,
          candidates: formatCandidates,
          retryable: false,
        },
      );
    }

    // Single unambiguous provider path (or explicit carrier).
    if (ordered.length === 1 || carrierHint) {
      const provider = ordered[0]!;
      const cached = this.cache.get(String(provider.id), trackingNumber);
      if (cached) {
        return { ...cached };
      }
      return this.trackWithProvider(provider, trackingNumber);
    }

    // Ambiguous: try candidates in order; skip not_found; return first hit.
    const tried: string[] = [];
    let lastNotFound: TrackError | undefined;

    for (const provider of ordered) {
      tried.push(String(provider.id));
      const cached = this.cache.get(String(provider.id), trackingNumber);
      if (cached) {
        return { ...cached };
      }
      try {
        return await this.trackWithProvider(provider, trackingNumber);
      } catch (err) {
        const trackErr = isTrackError(err) ? err : toTrackError(err);
        if (trackErr.code === "not_found") {
          lastNotFound = trackErr;
          continue;
        }
        throw trackErr;
      }
    }

    if (this.returnCandidatesOnAmbiguity) {
      throw new TrackError(
        "ambiguous",
        `Could not resolve carrier for ${trackingNumber}. Candidates tried: ${tried.join(", ")}`,
        {
          trackingNumber,
          candidates: formatCandidates,
          retryable: false,
          cause: lastNotFound,
        },
      );
    }

    throw (
      lastNotFound ??
      new TrackError("not_found", `Tracking number not found: ${trackingNumber}`, {
        trackingNumber,
      })
    );
  }

  private async trackWithProvider(
    provider: { id: string; track: (n: string) => Promise<TrackingResult> },
    trackingNumber: string,
  ): Promise<TrackingResult> {
    const result = await withRetries(
      () => provider.track(trackingNumber),
      { maxRetries: this.maxRetries },
    );
    this.cache.set(String(provider.id), trackingNumber, result);
    return result;
  }
}

function orderProviders(
  providers: Array<{ id: string; detect: (n: string) => boolean }>,
  formatCandidates: Carrier[],
): Array<{ id: string; track: (n: string) => Promise<TrackingResult>; detect: (n: string) => boolean }> {
  const list = [...providers] as Array<{
    id: string;
    track: (n: string) => Promise<TrackingResult>;
    detect: (n: string) => boolean;
  }>;

  list.sort((a, b) => {
    const ai = providerRank(a.id, formatCandidates);
    const bi = providerRank(b.id, formatCandidates);
    return ai - bi;
  });
  return list;
}

function providerRank(id: string, formatCandidates: Carrier[]): number {
  if (id === "stub") return 1000;
  const idx = formatCandidates.indexOf(id as Carrier);
  return idx === -1 ? 500 : idx;
}

export function parseCarrierArg(value: unknown): Carrier | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") {
    throw new TrackError("invalid_input", "carrier must be a string", {
      retryable: false,
    });
  }
  const normalized = value.trim().toLowerCase();
  if (!isCarrier(normalized)) {
    throw new TrackError(
      "invalid_input",
      `carrier must be one of fedex|ups|usps (got ${value})`,
      { retryable: false },
    );
  }
  return normalized;
}
