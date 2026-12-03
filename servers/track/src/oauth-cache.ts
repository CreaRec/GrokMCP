import { TrackError } from "./errors.js";

export interface OAuthTokenResponse {
  access_token: string;
  /** Lifetime in seconds. */
  expires_in: number;
  token_type?: string;
  refresh_token?: string;
  scope?: string;
}

export interface CachedToken {
  accessToken: string;
  /** Absolute expiry time (epoch ms). */
  expiresAt: number;
}

export interface OAuthTokenCacheOptions {
  /**
   * Refresh this many ms before expires_at.
   * Default: 60_000 (1 minute early refresh).
   */
  earlyRefreshMs?: number;
  /** Optional clock for tests. */
  now?: () => number;
}

type TokenFetcher = () => Promise<OAuthTokenResponse>;

/**
 * Per-provider OAuth access-token cache.
 * Honors expires_in with early refresh and supports refresh-on-401.
 * Never logs token values.
 */
export class OAuthTokenCache {
  private readonly earlyRefreshMs: number;
  private readonly now: () => number;
  private readonly tokens = new Map<string, CachedToken>();
  private readonly inflight = new Map<string, Promise<CachedToken>>();

  constructor(options: OAuthTokenCacheOptions = {}) {
    this.earlyRefreshMs = options.earlyRefreshMs ?? 60_000;
    this.now = options.now ?? (() => Date.now());
  }

  clear(providerId?: string): void {
    if (providerId) {
      this.tokens.delete(providerId);
      this.inflight.delete(providerId);
      return;
    }
    this.tokens.clear();
    this.inflight.clear();
  }

  peek(providerId: string): CachedToken | undefined {
    return this.tokens.get(providerId);
  }

  isFresh(providerId: string): boolean {
    const cached = this.tokens.get(providerId);
    if (!cached) return false;
    return cached.expiresAt - this.earlyRefreshMs > this.now();
  }

  /**
   * Return a cached token or fetch a new one. Concurrent callers share one fetch.
   */
  async getToken(providerId: string, fetchToken: TokenFetcher): Promise<string> {
    if (this.isFresh(providerId)) {
      return this.tokens.get(providerId)!.accessToken;
    }

    let pending = this.inflight.get(providerId);
    if (!pending) {
      pending = this.refresh(providerId, fetchToken);
      this.inflight.set(providerId, pending);
    }

    try {
      const token = await pending;
      return token.accessToken;
    } finally {
      this.inflight.delete(providerId);
    }
  }

  /**
   * Run an authenticated request; on HTTP 401, force-refresh once and retry.
   */
  async withAccessToken<T>(
    providerId: string,
    fetchToken: TokenFetcher,
    execute: (accessToken: string) => Promise<T>,
    isUnauthorized: (error: unknown) => boolean = defaultIsUnauthorized,
  ): Promise<T> {
    const token = await this.getToken(providerId, fetchToken);
    try {
      return await execute(token);
    } catch (err) {
      if (!isUnauthorized(err)) throw err;
      this.clear(providerId);
      const refreshed = await this.getToken(providerId, fetchToken);
      return execute(refreshed);
    }
  }

  private async refresh(
    providerId: string,
    fetchToken: TokenFetcher,
  ): Promise<CachedToken> {
    const response = await fetchToken();
    if (!response.access_token || typeof response.access_token !== "string") {
      throw new TrackError("auth", `OAuth token response for ${providerId} missing access_token`, {
        carrier: providerId,
        retryable: false,
      });
    }
    const expiresIn = Number(response.expires_in);
    if (!Number.isFinite(expiresIn) || expiresIn <= 0) {
      throw new TrackError(
        "auth",
        `OAuth token response for ${providerId} has invalid expires_in`,
        { carrier: providerId, retryable: false },
      );
    }

    const cached: CachedToken = {
      accessToken: response.access_token,
      expiresAt: this.now() + expiresIn * 1000,
    };
    this.tokens.set(providerId, cached);
    return cached;
  }
}

function defaultIsUnauthorized(error: unknown): boolean {
  if (error instanceof TrackError) {
    return error.code === "auth" || error.status === 401;
  }
  if (error && typeof error === "object" && "status" in error) {
    return (error as { status?: number }).status === 401;
  }
  if (error instanceof Error) {
    return /\b401\b|unauthorized/i.test(error.message);
  }
  return false;
}

/** Shared cache instance for process lifetime (one entry per provider id). */
export const sharedOAuthTokenCache = new OAuthTokenCache();
