const DEFAULT_HOST = "http://100.118.169.52";

export interface MediaConfig {
  sonarrUrl: string;
  sonarrApiKey: string;
  radarrUrl: string;
  radarrApiKey: string;
  prowlarrUrl: string;
  prowlarrApiKey: string;
  qbitUrl: string;
  qbitUsername: string;
  qbitPassword: string;
  seerrUrl: string | null;
  seerrApiKey: string | null;
  timeoutMs: number;
}

function trimOrEmpty(value: string | undefined): string {
  return value?.trim() ?? "";
}

function normalizeUrl(value: string, fallback: string): string {
  const raw = value.trim() || fallback;
  return raw.replace(/\/+$/, "");
}

export function getConfig(env: NodeJS.ProcessEnv = process.env): MediaConfig {
  const timeoutRaw = env.MEDIA_HTTP_TIMEOUT_MS?.trim();
  const timeoutMs = timeoutRaw ? Number.parseInt(timeoutRaw, 10) : 30_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error("MEDIA_HTTP_TIMEOUT_MS must be a positive integer");
  }

  const seerrApiKey = trimOrEmpty(env.SEERR_API_KEY);
  // Same Tailscale default host as other upstreams; Seerr stays optional (gated on API key).
  const seerrUrl = seerrApiKey
    ? normalizeUrl(trimOrEmpty(env.SEERR_URL), `${DEFAULT_HOST}:5055`)
    : null;

  return {
    sonarrUrl: normalizeUrl(trimOrEmpty(env.SONARR_URL), `${DEFAULT_HOST}:8989`),
    sonarrApiKey: trimOrEmpty(env.SONARR_API_KEY),
    radarrUrl: normalizeUrl(trimOrEmpty(env.RADARR_URL), `${DEFAULT_HOST}:7878`),
    radarrApiKey: trimOrEmpty(env.RADARR_API_KEY),
    prowlarrUrl: normalizeUrl(trimOrEmpty(env.PROWLARR_URL), `${DEFAULT_HOST}:9696`),
    prowlarrApiKey: trimOrEmpty(env.PROWLARR_API_KEY),
    qbitUrl: normalizeUrl(trimOrEmpty(env.QBIT_URL), `${DEFAULT_HOST}:8080`),
    qbitUsername: trimOrEmpty(env.QBIT_USERNAME),
    qbitPassword: trimOrEmpty(env.QBIT_PASSWORD),
    seerrUrl,
    seerrApiKey: seerrApiKey || null,
    timeoutMs,
  };
}

export function requireSonarr(config: MediaConfig): void {
  if (!config.sonarrApiKey) throw new Error("SONARR_API_KEY is not set");
}

export function requireRadarr(config: MediaConfig): void {
  if (!config.radarrApiKey) throw new Error("RADARR_API_KEY is not set");
}

export function requireProwlarr(config: MediaConfig): void {
  if (!config.prowlarrApiKey) throw new Error("PROWLARR_API_KEY is not set");
}

export function requireQbit(config: MediaConfig): void {
  if (!config.qbitUsername) throw new Error("QBIT_USERNAME is not set");
  if (!config.qbitPassword) throw new Error("QBIT_PASSWORD is not set");
}

export function hasSeerr(config: MediaConfig): boolean {
  return Boolean(config.seerrUrl && config.seerrApiKey);
}
