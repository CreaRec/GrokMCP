import type { MediaConfig } from "./config.js";
import {
  asArray,
  asRecord,
  bytesToGb,
  HttpError,
  requestJson,
  shortOverview,
  type FetchFn,
} from "./http-client.js";

export type { FetchFn };

function apiKeyHeaders(apiKey: string): Record<string, string> {
  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    "X-Api-Key": apiKey,
  };
}

// --- Sonarr / Radarr shared helpers ---

export interface LookupItem {
  kind: "series" | "movie";
  title: string;
  year: number | null;
  tvdbId: number | null;
  tmdbId: number | null;
  imdbId: string | null;
  overview: string | null;
  seasonsCount: number | null;
  inLibrary: boolean;
  id: number | null;
  monitored: boolean | null;
}

export interface LibraryItem {
  kind: "series" | "movie";
  id: number;
  title: string;
  year: number | null;
  monitored: boolean;
  tvdbId: number | null;
  tmdbId: number | null;
  imdbId: string | null;
  hasFile: boolean | null;
  episodeFileCount: number | null;
  episodeCount: number | null;
  sizeOnDiskGb: number | null;
  status: string | null;
}

export interface ArrRelease {
  guid: string;
  indexerId: number | null;
  indexer: string | null;
  title: string;
  sizeGb: number | null;
  seeders: number | null;
  leechers: number | null;
  quality: string | null;
  rejections: string[];
  publishDate: string | null;
  infoUrl: string | null;
}

export interface QueueItem {
  source: "sonarr" | "radarr";
  id: number;
  title: string;
  status: string | null;
  trackedDownloadState: string | null;
  progress: number | null;
  timeleft: string | null;
  errorMessage: string | null;
  downloadId: string | null;
}

export interface ManualImportCandidate {
  source: "sonarr" | "radarr";
  path: string;
  name: string | null;
  sizeGb: number | null;
  quality: string | null;
  seriesId: number | null;
  movieId: number | null;
  seasonNumber: number | null;
  episodes: number[];
  rejections: string[];
  downloadId: string | null;
  folderName: string | null;
  raw: Record<string, unknown>;
}

function mapSeriesLookup(raw: Record<string, unknown>, libraryIds: Set<number>): LookupItem {
  const tvdbId = typeof raw.tvdbId === "number" ? raw.tvdbId : null;
  const id = typeof raw.id === "number" ? raw.id : null;
  const seasons = asArray<Record<string, unknown>>(raw.seasons);
  const inLibrary = id !== null && libraryIds.has(id);
  return {
    kind: "series",
    title: typeof raw.title === "string" ? raw.title : "",
    year: typeof raw.year === "number" ? raw.year : null,
    tvdbId,
    tmdbId: typeof raw.tmdbId === "number" ? raw.tmdbId : null,
    imdbId: typeof raw.imdbId === "string" ? raw.imdbId : null,
    overview: shortOverview(typeof raw.overview === "string" ? raw.overview : null),
    seasonsCount: seasons.length || null,
    inLibrary,
    id: inLibrary ? id : null,
    monitored: inLibrary && typeof raw.monitored === "boolean" ? raw.monitored : null,
  };
}

function mapMovieLookup(raw: Record<string, unknown>, libraryIds: Set<number>): LookupItem {
  const id = typeof raw.id === "number" ? raw.id : null;
  const inLibrary = id !== null && libraryIds.has(id);
  return {
    kind: "movie",
    title: typeof raw.title === "string" ? raw.title : "",
    year: typeof raw.year === "number" ? raw.year : null,
    tvdbId: null,
    tmdbId: typeof raw.tmdbId === "number" ? raw.tmdbId : null,
    imdbId: typeof raw.imdbId === "string" ? raw.imdbId : null,
    overview: shortOverview(typeof raw.overview === "string" ? raw.overview : null),
    seasonsCount: null,
    inLibrary,
    id: inLibrary ? id : null,
    monitored: inLibrary && typeof raw.monitored === "boolean" ? raw.monitored : null,
  };
}

function mapSeriesLibrary(raw: Record<string, unknown>): LibraryItem {
  const stats = asRecord(raw.statistics);
  return {
    kind: "series",
    id: Number(raw.id),
    title: typeof raw.title === "string" ? raw.title : "",
    year: typeof raw.year === "number" ? raw.year : null,
    monitored: Boolean(raw.monitored),
    tvdbId: typeof raw.tvdbId === "number" ? raw.tvdbId : null,
    tmdbId: typeof raw.tmdbId === "number" ? raw.tmdbId : null,
    imdbId: typeof raw.imdbId === "string" ? raw.imdbId : null,
    hasFile: null,
    episodeFileCount:
      stats && typeof stats.episodeFileCount === "number" ? stats.episodeFileCount : null,
    episodeCount: stats && typeof stats.episodeCount === "number" ? stats.episodeCount : null,
    sizeOnDiskGb: bytesToGb(
      stats && typeof stats.sizeOnDisk === "number" ? stats.sizeOnDisk : null,
    ),
    status: typeof raw.status === "string" ? raw.status : null,
  };
}

function mapMovieLibrary(raw: Record<string, unknown>): LibraryItem {
  return {
    kind: "movie",
    id: Number(raw.id),
    title: typeof raw.title === "string" ? raw.title : "",
    year: typeof raw.year === "number" ? raw.year : null,
    monitored: Boolean(raw.monitored),
    tvdbId: null,
    tmdbId: typeof raw.tmdbId === "number" ? raw.tmdbId : null,
    imdbId: typeof raw.imdbId === "string" ? raw.imdbId : null,
    hasFile: typeof raw.hasFile === "boolean" ? raw.hasFile : null,
    episodeFileCount: null,
    episodeCount: null,
    sizeOnDiskGb: bytesToGb(typeof raw.sizeOnDisk === "number" ? raw.sizeOnDisk : null),
    status: typeof raw.status === "string" ? raw.status : null,
  };
}

function mapArrRelease(raw: Record<string, unknown>): ArrRelease {
  const quality = asRecord(raw.quality);
  const qualityObj = quality ? asRecord(quality.quality) : null;
  return {
    guid: String(raw.guid ?? ""),
    indexerId: typeof raw.indexerId === "number" ? raw.indexerId : null,
    indexer: typeof raw.indexer === "string" ? raw.indexer : null,
    title: typeof raw.title === "string" ? raw.title : "",
    sizeGb: bytesToGb(typeof raw.size === "number" ? raw.size : null),
    seeders: typeof raw.seeders === "number" ? raw.seeders : null,
    leechers: typeof raw.leechers === "number" ? raw.leechers : null,
    quality: qualityObj && typeof qualityObj.name === "string" ? qualityObj.name : null,
    rejections: asArray<string>(raw.rejections).map(String),
    publishDate: typeof raw.publishDate === "string" ? raw.publishDate : null,
    infoUrl: typeof raw.infoUrl === "string" ? raw.infoUrl : null,
  };
}

function mapQueueRecords(
  source: "sonarr" | "radarr",
  body: unknown,
): QueueItem[] {
  const root = asRecord(body);
  const records = asArray<Record<string, unknown>>(root?.records ?? body);
  return records.map((raw) => {
    const size = typeof raw.size === "number" ? raw.size : 0;
    const left = typeof raw.sizeleft === "number" ? raw.sizeleft : null;
    const progress =
      size > 0 && left !== null ? Math.round(((size - left) / size) * 1000) / 10 : null;
    return {
      source,
      id: Number(raw.id),
      title: typeof raw.title === "string" ? raw.title : "",
      status: typeof raw.status === "string" ? raw.status : null,
      trackedDownloadState:
        typeof raw.trackedDownloadState === "string" ? raw.trackedDownloadState : null,
      progress,
      timeleft: typeof raw.timeleft === "string" ? raw.timeleft : null,
      errorMessage: typeof raw.errorMessage === "string" ? raw.errorMessage : null,
      downloadId: typeof raw.downloadId === "string" ? raw.downloadId : null,
    };
  });
}

function mapManualImport(
  source: "sonarr" | "radarr",
  raw: Record<string, unknown>,
): ManualImportCandidate {
  const quality = asRecord(raw.quality);
  const qualityObj = quality ? asRecord(quality.quality) : null;
  const episodes = asArray<Record<string, unknown>>(raw.episodes).map((e) => Number(e.id));
  return {
    source,
    path: typeof raw.path === "string" ? raw.path : "",
    name: typeof raw.name === "string" ? raw.name : null,
    sizeGb: bytesToGb(typeof raw.size === "number" ? raw.size : null),
    quality: qualityObj && typeof qualityObj.name === "string" ? qualityObj.name : null,
    seriesId: typeof raw.seriesId === "number" ? raw.seriesId : null,
    movieId: typeof raw.movieId === "number" ? raw.movieId : null,
    seasonNumber: typeof raw.seasonNumber === "number" ? raw.seasonNumber : null,
    episodes: episodes.filter((n) => Number.isFinite(n)),
    rejections: asArray<unknown>(raw.rejections).map((r) =>
      typeof r === "string" ? r : String(asRecord(r)?.reason ?? r),
    ),
    downloadId: typeof raw.downloadId === "string" ? raw.downloadId : null,
    folderName: typeof raw.folderName === "string" ? raw.folderName : null,
    raw,
  };
}

async function arrGet(
  service: string,
  baseUrl: string,
  apiKey: string,
  path: string,
  timeoutMs: number,
  fetchImpl: FetchFn,
): Promise<unknown> {
  const res = await requestJson({
    service,
    url: `${baseUrl}${path}`,
    headers: apiKeyHeaders(apiKey),
    timeoutMs,
    fetchImpl,
  });
  return res.body;
}

async function arrPost(
  service: string,
  baseUrl: string,
  apiKey: string,
  path: string,
  body: unknown,
  timeoutMs: number,
  fetchImpl: FetchFn,
): Promise<unknown> {
  const res = await requestJson({
    service,
    url: `${baseUrl}${path}`,
    method: "POST",
    headers: apiKeyHeaders(apiKey),
    body: JSON.stringify(body),
    timeoutMs,
    fetchImpl,
  });
  return res.body;
}

async function arrDelete(
  service: string,
  baseUrl: string,
  apiKey: string,
  path: string,
  timeoutMs: number,
  fetchImpl: FetchFn,
): Promise<void> {
  await requestJson({
    service,
    url: `${baseUrl}${path}`,
    method: "DELETE",
    headers: apiKeyHeaders(apiKey),
    timeoutMs,
    fetchImpl,
    raw: true,
  });
}

// --- Sonarr ---

export async function sonarrSeriesLookup(
  config: MediaConfig,
  query: string,
  fetchImpl: FetchFn = fetch,
): Promise<LookupItem[]> {
  const library = asArray<Record<string, unknown>>(
    await arrGet("Sonarr", config.sonarrUrl, config.sonarrApiKey, "/api/v3/series", config.timeoutMs, fetchImpl),
  );
  const libraryIds = new Set(
    library.map((s) => Number(s.id)).filter((id) => Number.isFinite(id)),
  );
  const tvdbInLibrary = new Set(
    library.map((s) => Number(s.tvdbId)).filter((id) => Number.isFinite(id) && id > 0),
  );

  const results = asArray<Record<string, unknown>>(
    await arrGet(
      "Sonarr",
      config.sonarrUrl,
      config.sonarrApiKey,
      `/api/v3/series/lookup?term=${encodeURIComponent(query)}`,
      config.timeoutMs,
      fetchImpl,
    ),
  );

  return results.map((raw) => {
    const item = mapSeriesLookup(raw, libraryIds);
    if (!item.inLibrary && item.tvdbId && tvdbInLibrary.has(item.tvdbId)) {
      const match = library.find((s) => Number(s.tvdbId) === item.tvdbId);
      if (match) {
        item.inLibrary = true;
        item.id = Number(match.id);
        item.monitored = Boolean(match.monitored);
      }
    }
    return item;
  });
}

export async function sonarrListSeries(
  config: MediaConfig,
  titleFilter: string | undefined,
  fetchImpl: FetchFn = fetch,
): Promise<LibraryItem[]> {
  const results = asArray<Record<string, unknown>>(
    await arrGet("Sonarr", config.sonarrUrl, config.sonarrApiKey, "/api/v3/series", config.timeoutMs, fetchImpl),
  );
  const items = results.map(mapSeriesLibrary);
  if (!titleFilter?.trim()) return items;
  const q = titleFilter.trim().toLowerCase();
  return items.filter((i) => i.title.toLowerCase().includes(q));
}

export async function sonarrReleaseSearch(
  config: MediaConfig,
  params: { episodeId?: number; seriesId?: number; seasonNumber?: number },
  fetchImpl: FetchFn = fetch,
): Promise<ArrRelease[]> {
  const qs = new URLSearchParams();
  if (params.episodeId != null) qs.set("episodeId", String(params.episodeId));
  if (params.seriesId != null) qs.set("seriesId", String(params.seriesId));
  if (params.seasonNumber != null) qs.set("seasonNumber", String(params.seasonNumber));
  const body = await arrGet(
    "Sonarr",
    config.sonarrUrl,
    config.sonarrApiKey,
    `/api/v3/release?${qs.toString()}`,
    config.timeoutMs,
    fetchImpl,
  );
  return asArray<Record<string, unknown>>(body).map(mapArrRelease);
}

export async function sonarrGrabRelease(
  config: MediaConfig,
  guid: string,
  indexerId: number,
  fetchImpl: FetchFn = fetch,
): Promise<unknown> {
  return arrPost(
    "Sonarr",
    config.sonarrUrl,
    config.sonarrApiKey,
    "/api/v3/release",
    { guid, indexerId },
    config.timeoutMs,
    fetchImpl,
  );
}

export async function sonarrAddSeries(
  config: MediaConfig,
  payload: Record<string, unknown>,
  fetchImpl: FetchFn = fetch,
): Promise<unknown> {
  return arrPost(
    "Sonarr",
    config.sonarrUrl,
    config.sonarrApiKey,
    "/api/v3/series",
    payload,
    config.timeoutMs,
    fetchImpl,
  );
}

export async function sonarrOptions(
  config: MediaConfig,
  fetchImpl: FetchFn = fetch,
): Promise<{
  qualityProfiles: Array<{ id: number; name: string }>;
  rootFolders: Array<{ id: number; path: string; freeSpaceGb: number | null }>;
  tags: Array<{ id: number; label: string }>;
  downloadClients: Array<{ id: number; name: string; enable: boolean }>;
}> {
  const [profiles, roots, tags, clients] = await Promise.all([
    arrGet("Sonarr", config.sonarrUrl, config.sonarrApiKey, "/api/v3/qualityprofile", config.timeoutMs, fetchImpl),
    arrGet("Sonarr", config.sonarrUrl, config.sonarrApiKey, "/api/v3/rootfolder", config.timeoutMs, fetchImpl),
    arrGet("Sonarr", config.sonarrUrl, config.sonarrApiKey, "/api/v3/tag", config.timeoutMs, fetchImpl),
    arrGet("Sonarr", config.sonarrUrl, config.sonarrApiKey, "/api/v3/downloadclient", config.timeoutMs, fetchImpl),
  ]);
  return {
    qualityProfiles: asArray<Record<string, unknown>>(profiles).map((p) => ({
      id: Number(p.id),
      name: String(p.name ?? ""),
    })),
    rootFolders: asArray<Record<string, unknown>>(roots).map((r) => ({
      id: Number(r.id),
      path: String(r.path ?? ""),
      freeSpaceGb: bytesToGb(typeof r.freeSpace === "number" ? r.freeSpace : null),
    })),
    tags: asArray<Record<string, unknown>>(tags).map((t) => ({
      id: Number(t.id),
      label: String(t.label ?? ""),
    })),
    downloadClients: asArray<Record<string, unknown>>(clients).map((c) => ({
      id: Number(c.id),
      name: String(c.name ?? ""),
      enable: Boolean(c.enable),
    })),
  };
}

export async function sonarrQueue(
  config: MediaConfig,
  fetchImpl: FetchFn = fetch,
): Promise<QueueItem[]> {
  const body = await arrGet(
    "Sonarr",
    config.sonarrUrl,
    config.sonarrApiKey,
    "/api/v3/queue?pageSize=100",
    config.timeoutMs,
    fetchImpl,
  );
  return mapQueueRecords("sonarr", body);
}

export async function sonarrManualImportList(
  config: MediaConfig,
  params: { downloadId?: string; folder?: string },
  fetchImpl: FetchFn = fetch,
): Promise<ManualImportCandidate[]> {
  const qs = new URLSearchParams();
  if (params.downloadId) qs.set("downloadId", params.downloadId);
  if (params.folder) qs.set("folder", params.folder);
  const body = await arrGet(
    "Sonarr",
    config.sonarrUrl,
    config.sonarrApiKey,
    `/api/v3/manualimport?${qs.toString()}`,
    config.timeoutMs,
    fetchImpl,
  );
  return asArray<Record<string, unknown>>(body).map((r) => mapManualImport("sonarr", r));
}

export async function sonarrManualImportExecute(
  config: MediaConfig,
  files: unknown[],
  fetchImpl: FetchFn = fetch,
): Promise<unknown> {
  return arrPost(
    "Sonarr",
    config.sonarrUrl,
    config.sonarrApiKey,
    "/api/v3/command",
    { name: "ManualImport", files, importMode: "auto" },
    config.timeoutMs,
    fetchImpl,
  );
}

export async function sonarrDeleteSeries(
  config: MediaConfig,
  id: number,
  deleteFiles: boolean,
  fetchImpl: FetchFn = fetch,
): Promise<void> {
  await arrDelete(
    "Sonarr",
    config.sonarrUrl,
    config.sonarrApiKey,
    `/api/v3/series/${id}?deleteFiles=${deleteFiles}`,
    config.timeoutMs,
    fetchImpl,
  );
}

export async function sonarrDeleteQueueItem(
  config: MediaConfig,
  id: number,
  fetchImpl: FetchFn = fetch,
): Promise<void> {
  await arrDelete(
    "Sonarr",
    config.sonarrUrl,
    config.sonarrApiKey,
    `/api/v3/queue/${id}?removeFromClient=true&blocklist=false`,
    config.timeoutMs,
    fetchImpl,
  );
}

export async function sonarrGetSeriesByTvdb(
  config: MediaConfig,
  tvdbId: number,
  fetchImpl: FetchFn = fetch,
): Promise<Record<string, unknown> | null> {
  const results = asArray<Record<string, unknown>>(
    await arrGet(
      "Sonarr",
      config.sonarrUrl,
      config.sonarrApiKey,
      `/api/v3/series/lookup?term=tvdb:${tvdbId}`,
      config.timeoutMs,
      fetchImpl,
    ),
  );
  return results[0] ?? null;
}

// --- Radarr ---

export async function radarrMovieLookup(
  config: MediaConfig,
  query: string,
  fetchImpl: FetchFn = fetch,
): Promise<LookupItem[]> {
  const library = asArray<Record<string, unknown>>(
    await arrGet("Radarr", config.radarrUrl, config.radarrApiKey, "/api/v3/movie", config.timeoutMs, fetchImpl),
  );
  const libraryIds = new Set(
    library.map((m) => Number(m.id)).filter((id) => Number.isFinite(id)),
  );
  const tmdbInLibrary = new Set(
    library.map((m) => Number(m.tmdbId)).filter((id) => Number.isFinite(id) && id > 0),
  );

  const results = asArray<Record<string, unknown>>(
    await arrGet(
      "Radarr",
      config.radarrUrl,
      config.radarrApiKey,
      `/api/v3/movie/lookup?term=${encodeURIComponent(query)}`,
      config.timeoutMs,
      fetchImpl,
    ),
  );

  return results.map((raw) => {
    const item = mapMovieLookup(raw, libraryIds);
    if (!item.inLibrary && item.tmdbId && tmdbInLibrary.has(item.tmdbId)) {
      const match = library.find((m) => Number(m.tmdbId) === item.tmdbId);
      if (match) {
        item.inLibrary = true;
        item.id = Number(match.id);
        item.monitored = Boolean(match.monitored);
      }
    }
    return item;
  });
}

export async function radarrListMovies(
  config: MediaConfig,
  titleFilter: string | undefined,
  fetchImpl: FetchFn = fetch,
): Promise<LibraryItem[]> {
  const results = asArray<Record<string, unknown>>(
    await arrGet("Radarr", config.radarrUrl, config.radarrApiKey, "/api/v3/movie", config.timeoutMs, fetchImpl),
  );
  const items = results.map(mapMovieLibrary);
  if (!titleFilter?.trim()) return items;
  const q = titleFilter.trim().toLowerCase();
  return items.filter((i) => i.title.toLowerCase().includes(q));
}

export async function radarrReleaseSearch(
  config: MediaConfig,
  movieId: number,
  fetchImpl: FetchFn = fetch,
): Promise<ArrRelease[]> {
  const body = await arrGet(
    "Radarr",
    config.radarrUrl,
    config.radarrApiKey,
    `/api/v3/release?movieId=${movieId}`,
    config.timeoutMs,
    fetchImpl,
  );
  return asArray<Record<string, unknown>>(body).map(mapArrRelease);
}

export async function radarrGrabRelease(
  config: MediaConfig,
  guid: string,
  indexerId: number,
  fetchImpl: FetchFn = fetch,
): Promise<unknown> {
  return arrPost(
    "Radarr",
    config.radarrUrl,
    config.radarrApiKey,
    "/api/v3/release",
    { guid, indexerId },
    config.timeoutMs,
    fetchImpl,
  );
}

export async function radarrAddMovie(
  config: MediaConfig,
  payload: Record<string, unknown>,
  fetchImpl: FetchFn = fetch,
): Promise<unknown> {
  return arrPost(
    "Radarr",
    config.radarrUrl,
    config.radarrApiKey,
    "/api/v3/movie",
    payload,
    config.timeoutMs,
    fetchImpl,
  );
}

export async function radarrOptions(
  config: MediaConfig,
  fetchImpl: FetchFn = fetch,
): Promise<{
  qualityProfiles: Array<{ id: number; name: string }>;
  rootFolders: Array<{ id: number; path: string; freeSpaceGb: number | null }>;
  tags: Array<{ id: number; label: string }>;
  downloadClients: Array<{ id: number; name: string; enable: boolean }>;
}> {
  const [profiles, roots, tags, clients] = await Promise.all([
    arrGet("Radarr", config.radarrUrl, config.radarrApiKey, "/api/v3/qualityprofile", config.timeoutMs, fetchImpl),
    arrGet("Radarr", config.radarrUrl, config.radarrApiKey, "/api/v3/rootfolder", config.timeoutMs, fetchImpl),
    arrGet("Radarr", config.radarrUrl, config.radarrApiKey, "/api/v3/tag", config.timeoutMs, fetchImpl),
    arrGet("Radarr", config.radarrUrl, config.radarrApiKey, "/api/v3/downloadclient", config.timeoutMs, fetchImpl),
  ]);
  return {
    qualityProfiles: asArray<Record<string, unknown>>(profiles).map((p) => ({
      id: Number(p.id),
      name: String(p.name ?? ""),
    })),
    rootFolders: asArray<Record<string, unknown>>(roots).map((r) => ({
      id: Number(r.id),
      path: String(r.path ?? ""),
      freeSpaceGb: bytesToGb(typeof r.freeSpace === "number" ? r.freeSpace : null),
    })),
    tags: asArray<Record<string, unknown>>(tags).map((t) => ({
      id: Number(t.id),
      label: String(t.label ?? ""),
    })),
    downloadClients: asArray<Record<string, unknown>>(clients).map((c) => ({
      id: Number(c.id),
      name: String(c.name ?? ""),
      enable: Boolean(c.enable),
    })),
  };
}

export async function radarrQueue(
  config: MediaConfig,
  fetchImpl: FetchFn = fetch,
): Promise<QueueItem[]> {
  const body = await arrGet(
    "Radarr",
    config.radarrUrl,
    config.radarrApiKey,
    "/api/v3/queue?pageSize=100",
    config.timeoutMs,
    fetchImpl,
  );
  return mapQueueRecords("radarr", body);
}

export async function radarrManualImportList(
  config: MediaConfig,
  params: { downloadId?: string; folder?: string },
  fetchImpl: FetchFn = fetch,
): Promise<ManualImportCandidate[]> {
  const qs = new URLSearchParams();
  if (params.downloadId) qs.set("downloadId", params.downloadId);
  if (params.folder) qs.set("folder", params.folder);
  const body = await arrGet(
    "Radarr",
    config.radarrUrl,
    config.radarrApiKey,
    `/api/v3/manualimport?${qs.toString()}`,
    config.timeoutMs,
    fetchImpl,
  );
  return asArray<Record<string, unknown>>(body).map((r) => mapManualImport("radarr", r));
}

export async function radarrManualImportExecute(
  config: MediaConfig,
  files: unknown[],
  fetchImpl: FetchFn = fetch,
): Promise<unknown> {
  return arrPost(
    "Radarr",
    config.radarrUrl,
    config.radarrApiKey,
    "/api/v3/command",
    { name: "ManualImport", files, importMode: "auto" },
    config.timeoutMs,
    fetchImpl,
  );
}

export async function radarrDeleteMovie(
  config: MediaConfig,
  id: number,
  deleteFiles: boolean,
  fetchImpl: FetchFn = fetch,
): Promise<void> {
  await arrDelete(
    "Radarr",
    config.radarrUrl,
    config.radarrApiKey,
    `/api/v3/movie/${id}?deleteFiles=${deleteFiles}`,
    config.timeoutMs,
    fetchImpl,
  );
}

export async function radarrDeleteQueueItem(
  config: MediaConfig,
  id: number,
  fetchImpl: FetchFn = fetch,
): Promise<void> {
  await arrDelete(
    "Radarr",
    config.radarrUrl,
    config.radarrApiKey,
    `/api/v3/queue/${id}?removeFromClient=true&blocklist=false`,
    config.timeoutMs,
    fetchImpl,
  );
}

export async function radarrLookupByTmdb(
  config: MediaConfig,
  tmdbId: number,
  fetchImpl: FetchFn = fetch,
): Promise<Record<string, unknown> | null> {
  const body = await arrGet(
    "Radarr",
    config.radarrUrl,
    config.radarrApiKey,
    `/api/v3/movie/lookup/tmdb?tmdbId=${tmdbId}`,
    config.timeoutMs,
    fetchImpl,
  );
  if (Array.isArray(body)) {
    return asRecord(body[0]);
  }
  return asRecord(body);
}

// --- Prowlarr ---

export interface ProwlarrRelease {
  guid: string;
  indexerId: number | null;
  indexer: string | null;
  title: string;
  sizeGb: number | null;
  seeders: number | null;
  leechers: number | null;
  publishDate: string | null;
  infoUrl: string | null;
  categories: number[];
}

export async function prowlarrSearch(
  config: MediaConfig,
  params: {
    query: string;
    type?: string;
    categories?: number[];
    indexerIds?: number[];
    limit?: number;
  },
  fetchImpl: FetchFn = fetch,
): Promise<ProwlarrRelease[]> {
  const qs = new URLSearchParams();
  qs.set("query", params.query);
  if (params.type) qs.set("type", params.type);
  if (params.limit != null) qs.set("limit", String(params.limit));
  for (const cat of params.categories ?? []) qs.append("categories", String(cat));
  for (const id of params.indexerIds ?? []) qs.append("indexerIds", String(id));

  const body = await arrGet(
    "Prowlarr",
    config.prowlarrUrl,
    config.prowlarrApiKey,
    `/api/v1/search?${qs.toString()}`,
    config.timeoutMs,
    fetchImpl,
  );

  return asArray<Record<string, unknown>>(body).map((raw) => ({
    guid: String(raw.guid ?? ""),
    indexerId: typeof raw.indexerId === "number" ? raw.indexerId : null,
    indexer: typeof raw.indexer === "string" ? raw.indexer : null,
    title: typeof raw.title === "string" ? raw.title : "",
    sizeGb: bytesToGb(typeof raw.size === "number" ? raw.size : null),
    seeders: typeof raw.seeders === "number" ? raw.seeders : null,
    leechers: typeof raw.leechers === "number" ? raw.leechers : null,
    publishDate: typeof raw.publishDate === "string" ? raw.publishDate : null,
    infoUrl: typeof raw.infoUrl === "string" ? raw.infoUrl : null,
    categories: asArray<number>(raw.categories).map(Number),
  }));
}

export async function prowlarrGrab(
  config: MediaConfig,
  guid: string,
  indexerId: number,
  fetchImpl: FetchFn = fetch,
): Promise<unknown> {
  return arrPost(
    "Prowlarr",
    config.prowlarrUrl,
    config.prowlarrApiKey,
    "/api/v1/search",
    { guid, indexerId },
    config.timeoutMs,
    fetchImpl,
  );
}

// --- qBittorrent ---

export interface QbitTorrent {
  hash: string;
  name: string;
  state: string;
  progress: number;
  dlspeed: number;
  eta: number;
  sizeGb: number | null;
  category: string | null;
}

export type QbitFilePriority = 0 | 1 | 6 | 7;

export type QbitFilePriorityLabel = "skip" | "normal" | "high" | "max";

export interface QbitTorrentFile {
  index: number;
  name: string;
  sizeBytes: number;
  sizeGb: number | null;
  progress: number;
  priority: number;
  priorityLabel: QbitFilePriorityLabel | string;
}

const QBIT_PRIORITY_LABELS: Record<number, QbitFilePriorityLabel> = {
  0: "skip",
  1: "normal",
  6: "high",
  7: "max",
};

export function qbitPriorityLabel(priority: number): QbitFilePriorityLabel | string {
  return QBIT_PRIORITY_LABELS[priority] ?? String(priority);
}

export function qbitPriorityCode(
  priority: QbitFilePriorityLabel | QbitFilePriority,
): QbitFilePriority {
  if (typeof priority === "number") {
    if (priority === 0 || priority === 1 || priority === 6 || priority === 7) {
      return priority;
    }
    throw new Error(`Invalid file priority code: ${priority} (expected 0, 1, 6, or 7)`);
  }
  switch (priority) {
    case "skip":
      return 0;
    case "normal":
      return 1;
    case "high":
      return 6;
    case "max":
      return 7;
    default:
      throw new Error(`Invalid file priority: ${String(priority)}`);
  }
}

export class QbitClient {
  private cookie: string | null = null;

  constructor(
    private readonly config: MediaConfig,
    private readonly fetchImpl: FetchFn = fetch,
  ) {}

  private async login(): Promise<void> {
    const body = new URLSearchParams({
      username: this.config.qbitUsername,
      password: this.config.qbitPassword,
    });
    const res = await requestJson({
      service: "qBittorrent",
      url: `${this.config.qbitUrl}/api/v2/auth/login`,
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: this.config.qbitUrl,
      },
      body: body.toString(),
      timeoutMs: this.config.timeoutMs,
      fetchImpl: this.fetchImpl,
      raw: true,
    });

    const setCookie = res.headers.getSetCookie?.() ?? [];
    const cookieHeader = res.headers.get("set-cookie");
    const cookies = setCookie.length
      ? setCookie
      : cookieHeader
        ? [cookieHeader]
        : [];
    const sid = cookies
      .map((c) => c.split(";")[0])
      .find((c) => c.toLowerCase().startsWith("sid="));
    if (!sid) {
      throw new Error("qBittorrent login failed: no SID cookie");
    }
    if (typeof res.body === "string" && res.body.trim() === "Fails.") {
      throw new Error("qBittorrent login failed: invalid credentials");
    }
    this.cookie = sid;
  }

  private async ensureLogin(): Promise<void> {
    if (!this.cookie) await this.login();
  }

  private async request(
    path: string,
    init: {
      method?: string;
      body?: string | FormData;
      form?: boolean;
      raw?: boolean;
    } = {},
  ): Promise<unknown> {
    await this.ensureLogin();
    const headers: Record<string, string> = {
      Cookie: this.cookie!,
      Referer: this.config.qbitUrl,
    };
    // FormData must not set Content-Type — fetch supplies multipart boundary.
    if (init.form && !(init.body instanceof FormData)) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
    }
    const raw = init.raw ?? path.includes("/auth/");

    try {
      const res = await requestJson({
        service: "qBittorrent",
        url: `${this.config.qbitUrl}${path}`,
        method: init.method ?? "GET",
        headers,
        body: init.body,
        timeoutMs: this.config.timeoutMs,
        fetchImpl: this.fetchImpl,
        raw,
      });
      return res.body;
    } catch (err) {
      if (err instanceof HttpError && err.status === 403) {
        this.cookie = null;
        await this.login();
        headers.Cookie = this.cookie!;
        const res = await requestJson({
          service: "qBittorrent",
          url: `${this.config.qbitUrl}${path}`,
          method: init.method ?? "GET",
          headers,
          body: init.body,
          timeoutMs: this.config.timeoutMs,
          fetchImpl: this.fetchImpl,
          raw,
        });
        return res.body;
      }
      throw err;
    }
  }

  async listTorrents(filter?: string, hashes?: string): Promise<QbitTorrent[]> {
    const params = new URLSearchParams();
    if (filter) params.set("filter", filter);
    if (hashes) params.set("hashes", hashes);
    const qs = params.toString();
    const body = await this.request(`/api/v2/torrents/info${qs ? `?${qs}` : ""}`);
    return asArray<Record<string, unknown>>(body).map((t) => ({
      hash: String(t.hash ?? ""),
      name: String(t.name ?? ""),
      state: String(t.state ?? ""),
      progress: typeof t.progress === "number" ? Math.round(t.progress * 1000) / 10 : 0,
      dlspeed: typeof t.dlspeed === "number" ? t.dlspeed : 0,
      eta: typeof t.eta === "number" ? t.eta : -1,
      sizeGb: bytesToGb(typeof t.size === "number" ? t.size : null),
      category: typeof t.category === "string" && t.category ? t.category : null,
    }));
  }

  async deleteTorrents(hashes: string[], deleteFiles: boolean): Promise<void> {
    const body = new URLSearchParams({
      hashes: hashes.join("|"),
      deleteFiles: String(deleteFiles),
    });
    await this.request("/api/v2/torrents/delete", {
      method: "POST",
      body: body.toString(),
      form: true,
    });
  }

  /**
   * Pause torrents (qBittorrent 5.x: POST /torrents/stop; 4.x fallback: /torrents/pause).
   * `hashes` is `|`-separated values, or the single token `all`.
   */
  async stopTorrents(hashes: string[]): Promise<void> {
    await this.postTorrentsAction(hashes, "stop", "pause");
  }

  /**
   * Resume torrents (qBittorrent 5.x: POST /torrents/start; 4.x fallback: /torrents/resume).
   * `hashes` is `|`-separated values, or the single token `all`.
   */
  async startTorrents(hashes: string[]): Promise<void> {
    await this.postTorrentsAction(hashes, "start", "resume");
  }

  private async postTorrentsAction(
    hashes: string[],
    primary: "stop" | "start",
    fallback: "pause" | "resume",
  ): Promise<void> {
    const hashesParam = hashes.length === 1 && hashes[0] === "all" ? "all" : hashes.join("|");
    const body = new URLSearchParams({ hashes: hashesParam });
    try {
      await this.request(`/api/v2/torrents/${primary}`, {
        method: "POST",
        body: body.toString(),
        form: true,
      });
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) {
        await this.request(`/api/v2/torrents/${fallback}`, {
          method: "POST",
          body: body.toString(),
          form: true,
        });
        return;
      }
      throw err;
    }
  }

  /**
   * Add torrents via multipart POST /torrents/add.
   * qBittorrent 5.x uses form field `stopped` (not `paused`); we send both when `paused` is set.
   */
  async addTorrent(opts: {
    urls?: string;
    torrentBytes?: Uint8Array;
    filename?: string;
    category?: string;
    savepath?: string;
    paused?: boolean;
  }): Promise<string> {
    const form = new FormData();
    if (opts.urls) {
      form.append("urls", opts.urls);
    }
    if (opts.torrentBytes) {
      const filename = opts.filename?.trim() || "upload.torrent";
      // Buffer/Uint8Array → Blob for Node 20+ FormData file fields
      const blob = new Blob([opts.torrentBytes], { type: "application/x-bittorrent" });
      form.append("torrents", blob, filename);
    }
    if (opts.category !== undefined) {
      form.append("category", opts.category);
    }
    if (opts.savepath !== undefined) {
      form.append("savepath", opts.savepath);
    }
    if (opts.paused !== undefined) {
      const value = opts.paused ? "true" : "false";
      // 5.x primary field; also send legacy `paused` for older WebUI builds.
      form.append("stopped", value);
      form.append("paused", value);
    }

    const body = await this.request("/api/v2/torrents/add", {
      method: "POST",
      body: form,
      raw: true,
    });
    const text = typeof body === "string" ? body.trim() : String(body ?? "").trim();
    if (text === "Fails.") {
      throw new Error('qBittorrent failed to add torrent(s) (response: "Fails.")');
    }
    return text || "Ok.";
  }

  async listTorrentFiles(hash: string): Promise<QbitTorrentFile[]> {
    const body = await this.request(
      `/api/v2/torrents/files?hash=${encodeURIComponent(hash)}`,
    );
    return asArray<Record<string, unknown>>(body).map((f, i) => {
      const index = typeof f.index === "number" ? f.index : i;
      const sizeBytes = typeof f.size === "number" ? f.size : 0;
      const priority = typeof f.priority === "number" ? f.priority : 1;
      const progress =
        typeof f.progress === "number" ? Math.round(f.progress * 1000) / 10 : 0;
      return {
        index,
        name: typeof f.name === "string" ? f.name : "",
        sizeBytes,
        sizeGb: bytesToGb(sizeBytes),
        progress,
        priority,
        priorityLabel: qbitPriorityLabel(priority),
      };
    });
  }

  async setFilePriority(
    hash: string,
    fileIds: number[],
    priority: QbitFilePriority,
  ): Promise<void> {
    const body = new URLSearchParams({
      hash,
      id: fileIds.join("|"),
      priority: String(priority),
    });
    await this.request("/api/v2/torrents/filePrio", {
      method: "POST",
      body: body.toString(),
      form: true,
    });
  }

  async setCategory(hashes: string[], category: string): Promise<void> {
    const hashesParam = hashes.length === 1 && hashes[0] === "all" ? "all" : hashes.join("|");
    const body = new URLSearchParams({ hashes: hashesParam, category });
    await this.request("/api/v2/torrents/setCategory", {
      method: "POST",
      body: body.toString(),
      form: true,
    });
  }

  async recheckTorrents(hashes: string[]): Promise<void> {
    const hashesParam = hashes.length === 1 && hashes[0] === "all" ? "all" : hashes.join("|");
    const body = new URLSearchParams({ hashes: hashesParam });
    await this.request("/api/v2/torrents/recheck", {
      method: "POST",
      body: body.toString(),
      form: true,
    });
  }
}

// --- Seerr (optional) ---

export async function seerrStatus(
  config: MediaConfig,
  fetchImpl: FetchFn = fetch,
): Promise<{ version: string | null; online: boolean } | null> {
  if (!config.seerrUrl || !config.seerrApiKey) return null;
  try {
    const res = await requestJson({
      service: "Seerr",
      url: `${config.seerrUrl}/api/v1/status`,
      headers: {
        Accept: "application/json",
        "X-Api-Key": config.seerrApiKey,
      },
      timeoutMs: config.timeoutMs,
      fetchImpl,
    });
    const rec = asRecord(res.body);
    return {
      version: rec && typeof rec.version === "string" ? rec.version : null,
      online: true,
    };
  } catch {
    return { version: null, online: false };
  }
}

// Keep HttpError export for tests
export { HttpError };
