export interface TrackConfig {
  resultCacheTtlMs: number;
  httpTimeoutMs: number;
  maxRetries: number;
  stubEnabled: boolean;
  port: number;
  host: string;
}

function readEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name];
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function envFlag(env: NodeJS.ProcessEnv, name: string): boolean {
  const raw = readEnv(env, name)?.toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

function positiveInt(
  raw: string | undefined,
  fallback: number,
  name: string,
): number {
  if (raw === undefined) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

/**
 * Read track server config from env.
 * Carrier API secrets are owned by provider modules (CRE-24/25/26) and
 * must never be logged by callers.
 */
export function getConfig(env: NodeJS.ProcessEnv = process.env): TrackConfig {
  return {
    resultCacheTtlMs: positiveInt(
      readEnv(env, "TRACK_RESULT_CACHE_TTL_MS"),
      180_000,
      "TRACK_RESULT_CACHE_TTL_MS",
    ),
    httpTimeoutMs: positiveInt(
      readEnv(env, "TRACK_HTTP_TIMEOUT_MS"),
      15_000,
      "TRACK_HTTP_TIMEOUT_MS",
    ),
    maxRetries: positiveInt(readEnv(env, "TRACK_MAX_RETRIES"), 2, "TRACK_MAX_RETRIES"),
    stubEnabled: envFlag(env, "TRACK_STUB_ENABLED"),
    port: positiveInt(readEnv(env, "PORT"), 8802, "PORT"),
    host: readEnv(env, "HOST") ?? "0.0.0.0",
  };
}
