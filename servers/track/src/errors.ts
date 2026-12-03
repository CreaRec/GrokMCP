export type TrackErrorCode =
  | "not_found"
  | "rate_limit"
  | "timeout"
  | "auth"
  | "config"
  | "ambiguous"
  | "no_provider"
  | "invalid_input"
  | "upstream"
  | "unknown";

export class TrackError extends Error {
  readonly code: TrackErrorCode;
  readonly retryable: boolean;
  readonly status?: number;
  readonly carrier?: string;
  readonly trackingNumber?: string;
  readonly candidates?: string[];

  constructor(
    code: TrackErrorCode,
    message: string,
    options: {
      retryable?: boolean;
      status?: number;
      carrier?: string;
      trackingNumber?: string;
      candidates?: string[];
      cause?: unknown;
    } = {},
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "TrackError";
    this.code = code;
    this.retryable =
      options.retryable ??
      (code === "rate_limit" || code === "timeout" || code === "upstream");
    this.status = options.status;
    this.carrier = options.carrier;
    this.trackingNumber = options.trackingNumber;
    this.candidates = options.candidates;
  }
}

export function isTrackError(err: unknown): err is TrackError {
  if (err instanceof TrackError) return true;
  // Survive vitest module reloads where instanceof can fail across copies.
  return (
    err instanceof Error &&
    err.name === "TrackError" &&
    "code" in err &&
    typeof (err as { code?: unknown }).code === "string"
  );
}

/** Agent-facing JSON payload (never includes secrets). */
export function trackErrorToPayload(err: TrackError): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    code: err.code,
    message: err.message,
  };
  if (err.carrier) payload.carrier = err.carrier;
  if (err.trackingNumber) payload.trackingNumber = err.trackingNumber;
  if (err.candidates) payload.candidates = err.candidates;
  if (err.status !== undefined) payload.status = err.status;
  if (err.retryable) payload.retryable = true;
  return payload;
}

export function toTrackError(err: unknown): TrackError {
  if (err instanceof TrackError) return err;
  if (err && typeof err === "object" && "name" in err && err.name === "TimeoutError") {
    return new TrackError("timeout", err instanceof Error ? err.message : "Request timed out", {
      retryable: true,
      cause: err,
    });
  }
  if (err instanceof Error) {
    if (/ETIMEDOUT|ESOCKETTIMEDOUT|aborted|timeout/i.test(err.message)) {
      return new TrackError("timeout", err.message, { retryable: true, cause: err });
    }
    return new TrackError("unknown", err.message, { cause: err });
  }
  return new TrackError("unknown", String(err));
}
