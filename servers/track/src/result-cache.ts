import type { TrackingResult } from "./types.js";

export interface ResultCacheOptions {
  /** Default TTL in milliseconds. Default: 180_000 (3 minutes). */
  ttlMs?: number;
  now?: () => number;
}

interface CacheEntry {
  value: TrackingResult;
  expiresAt: number;
}

/**
 * Short in-memory tracking result cache to reduce carrier API quota burn.
 */
export class ResultCache {
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly store = new Map<string, CacheEntry>();

  constructor(options: ResultCacheOptions = {}) {
    this.ttlMs = options.ttlMs ?? 180_000;
    this.now = options.now ?? (() => Date.now());
  }

  static key(carrier: string, trackingNumber: string): string {
    return `${carrier}:${trackingNumber.toUpperCase()}`;
  }

  get(carrier: string, trackingNumber: string): TrackingResult | undefined {
    const key = ResultCache.key(carrier, trackingNumber);
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(
    carrier: string,
    trackingNumber: string,
    value: TrackingResult,
    ttlMs?: number,
  ): void {
    const key = ResultCache.key(carrier, trackingNumber);
    this.store.set(key, {
      value,
      expiresAt: this.now() + (ttlMs ?? this.ttlMs),
    });
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}
