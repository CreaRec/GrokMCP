import {
  getConfig,
  hasSeerr,
  requireProwlarr,
  requireQbit,
  requireRadarr,
  requireSonarr,
  type MediaConfig,
} from "./config.js";
import {
  prowlarrGrab,
  prowlarrSearch,
  QbitClient,
  radarrAddMovie,
  radarrDeleteMovie,
  radarrDeleteQueueItem,
  radarrGrabRelease,
  radarrListMovies,
  radarrLookupByTmdb,
  radarrManualImportExecute,
  radarrManualImportList,
  radarrMovieLookup,
  radarrOptions,
  radarrQueue,
  radarrReleaseSearch,
  seerrStatus,
  sonarrAddSeries,
  sonarrDeleteQueueItem,
  sonarrDeleteSeries,
  sonarrGetSeriesByTvdb,
  sonarrGrabRelease,
  sonarrListSeries,
  sonarrManualImportExecute,
  sonarrManualImportList,
  sonarrOptions,
  sonarrQueue,
  sonarrReleaseSearch,
  sonarrSeriesLookup,
  type FetchFn,
  type ProwlarrRelease,
} from "./clients.js";
import { asRecord } from "./http-client.js";

export type ToolDeps = {
  config?: MediaConfig;
  fetchImpl?: FetchFn;
};

function cfg(deps: ToolDeps): MediaConfig {
  return deps.config ?? getConfig();
}

function fetchImpl(deps: ToolDeps): FetchFn {
  return deps.fetchImpl ?? fetch;
}

function trimSeriesForAdd(lookup: Record<string, unknown>, opts: {
  qualityProfileId: number;
  rootFolderPath: string;
  monitored: boolean;
  seasonFolder: boolean;
  searchNow: boolean;
  seasons?: number[];
  tags?: number[];
}): Record<string, unknown> {
  const seasons = Array.isArray(lookup.seasons)
    ? (lookup.seasons as Array<Record<string, unknown>>).map((s) => {
        const seasonNumber = Number(s.seasonNumber);
        const monitored =
          opts.seasons == null
            ? seasonNumber !== 0
            : opts.seasons.includes(seasonNumber);
        return { seasonNumber, monitored };
      })
    : undefined;

  return {
    title: lookup.title,
    titleSlug: lookup.titleSlug,
    qualityProfileId: opts.qualityProfileId,
    rootFolderPath: opts.rootFolderPath,
    tvdbId: lookup.tvdbId,
    year: lookup.year,
    images: lookup.images ?? [],
    seasons,
    monitored: opts.monitored,
    seasonFolder: opts.seasonFolder,
    seriesType: lookup.seriesType ?? "standard",
    tags: opts.tags ?? [],
    addOptions: {
      searchForMissingEpisodes: opts.searchNow,
      searchForCutoffUnmetEpisodes: false,
    },
  };
}

function trimMovieForAdd(lookup: Record<string, unknown>, opts: {
  qualityProfileId: number;
  rootFolderPath: string;
  monitored: boolean;
  searchNow: boolean;
  minimumAvailability?: string;
  tags?: number[];
}): Record<string, unknown> {
  return {
    title: lookup.title,
    titleSlug: lookup.titleSlug,
    qualityProfileId: opts.qualityProfileId,
    rootFolderPath: opts.rootFolderPath,
    tmdbId: lookup.tmdbId,
    year: lookup.year,
    images: lookup.images ?? [],
    monitored: opts.monitored,
    minimumAvailability: opts.minimumAvailability ?? "released",
    tags: opts.tags ?? [],
    addOptions: {
      searchForMovie: opts.searchNow,
    },
  };
}

function filterProwlarr(
  items: ProwlarrRelease[],
  filters: {
    minSizeGb?: number;
    maxSizeGb?: number;
    minSeeders?: number;
    quality?: string;
    language?: string;
  },
): ProwlarrRelease[] {
  return items.filter((item) => {
    if (filters.minSizeGb != null && (item.sizeGb == null || item.sizeGb < filters.minSizeGb)) {
      return false;
    }
    if (filters.maxSizeGb != null && (item.sizeGb == null || item.sizeGb > filters.maxSizeGb)) {
      return false;
    }
    if (filters.minSeeders != null && (item.seeders == null || item.seeders < filters.minSeeders)) {
      return false;
    }
    if (filters.quality) {
      const q = filters.quality.toLowerCase();
      if (!item.title.toLowerCase().includes(q)) return false;
    }
    if (filters.language) {
      const lang = filters.language.toLowerCase();
      if (!item.title.toLowerCase().includes(lang)) return false;
    }
    return true;
  });
}

export async function mediaLookup(
  args: { query: string; kind?: "series" | "movie" | "auto" },
  deps: ToolDeps = {},
) {
  const config = cfg(deps);
  const kind = args.kind ?? "auto";
  const query = args.query.trim();
  if (!query) throw new Error("query is required");

  const out: { series?: unknown[]; movies?: unknown[] } = {};

  if (kind === "series" || kind === "auto") {
    requireSonarr(config);
    out.series = await sonarrSeriesLookup(config, query, fetchImpl(deps));
  }
  if (kind === "movie" || kind === "auto") {
    requireRadarr(config);
    out.movies = await radarrMovieLookup(config, query, fetchImpl(deps));
  }

  return out;
}

export async function mediaLibrary(
  args: { query?: string; kind?: "series" | "movie" | "all" },
  deps: ToolDeps = {},
) {
  const config = cfg(deps);
  const kind = args.kind ?? "all";
  const out: { series?: unknown[]; movies?: unknown[] } = {};

  if (kind === "series" || kind === "all") {
    requireSonarr(config);
    out.series = await sonarrListSeries(config, args.query, fetchImpl(deps));
  }
  if (kind === "movie" || kind === "all") {
    requireRadarr(config);
    out.movies = await radarrListMovies(config, args.query, fetchImpl(deps));
  }
  return out;
}

export async function releaseSearch(
  args: {
    query: string;
    type?: "search" | "tvsearch" | "movie";
    categories?: number[];
    indexerIds?: number[];
    limit?: number;
    minSizeGb?: number;
    maxSizeGb?: number;
    minSeeders?: number;
    quality?: string;
    language?: string;
    sortBy?: "seeders" | "size";
  },
  deps: ToolDeps = {},
) {
  const config = cfg(deps);
  requireProwlarr(config);
  const query = args.query.trim();
  if (!query) throw new Error("query is required");

  const limit = args.limit ?? 50;
  const items = await prowlarrSearch(
    config,
    {
      query,
      type: args.type ?? "search",
      categories: args.categories,
      indexerIds: args.indexerIds,
      limit,
    },
    fetchImpl(deps),
  );

  const filtered = filterProwlarr(items, args);
  const sortBy = args.sortBy ?? "seeders";
  filtered.sort((a, b) => {
    if (sortBy === "size") {
      return (b.sizeGb ?? 0) - (a.sizeGb ?? 0);
    }
    return (b.seeders ?? 0) - (a.seeders ?? 0);
  });

  return { count: filtered.length, results: filtered.slice(0, limit) };
}

export async function arrReleaseSearch(
  args: {
    via: "sonarr" | "radarr";
    episodeId?: number;
    seriesId?: number;
    seasonNumber?: number;
    movieId?: number;
  },
  deps: ToolDeps = {},
) {
  const config = cfg(deps);
  if (args.via === "sonarr") {
    requireSonarr(config);
    if (args.episodeId == null && args.seriesId == null) {
      throw new Error("episodeId or seriesId is required for Sonarr release search");
    }
    const results = await sonarrReleaseSearch(
      config,
      {
        episodeId: args.episodeId,
        seriesId: args.seriesId,
        seasonNumber: args.seasonNumber,
      },
      fetchImpl(deps),
    );
    return { count: results.length, results };
  }

  requireRadarr(config);
  if (args.movieId == null) throw new Error("movieId is required for Radarr release search");
  const results = await radarrReleaseSearch(config, args.movieId, fetchImpl(deps));
  return { count: results.length, results };
}

export async function mediaOptions(deps: ToolDeps = {}) {
  const config = cfg(deps);
  const out: {
    sonarr?: Awaited<ReturnType<typeof sonarrOptions>>;
    radarr?: Awaited<ReturnType<typeof radarrOptions>>;
    seerr?: { version: string | null; online: boolean } | null;
  } = {};

  if (config.sonarrApiKey) {
    out.sonarr = await sonarrOptions(config, fetchImpl(deps));
  }
  if (config.radarrApiKey) {
    out.radarr = await radarrOptions(config, fetchImpl(deps));
  }
  if (hasSeerr(config)) {
    out.seerr = await seerrStatus(config, fetchImpl(deps));
  } else {
    out.seerr = null;
  }

  if (!out.sonarr && !out.radarr) {
    throw new Error("SONARR_API_KEY or RADARR_API_KEY is not set");
  }
  return out;
}

export async function mediaAdd(
  args: {
    kind: "series" | "movie";
    tvdbId?: number;
    tmdbId?: number;
    qualityProfileId?: number;
    rootFolderPath?: string;
    monitored?: boolean;
    searchNow?: boolean;
    seasons?: number[];
    tags?: number[];
    seasonFolder?: boolean;
    minimumAvailability?: string;
  },
  deps: ToolDeps = {},
) {
  const config = cfg(deps);
  const monitored = args.monitored ?? true;
  const searchNow = args.searchNow ?? false;

  if (args.kind === "series") {
    requireSonarr(config);
    if (args.tvdbId == null) throw new Error("tvdbId is required for series");
    const lookup = await sonarrGetSeriesByTvdb(config, args.tvdbId, fetchImpl(deps));
    if (!lookup) throw new Error(`Sonarr lookup found no series for tvdbId=${args.tvdbId}`);

    const options = await sonarrOptions(config, fetchImpl(deps));
    const qualityProfileId =
      args.qualityProfileId ?? options.qualityProfiles[0]?.id;
    const rootFolderPath =
      args.rootFolderPath ?? options.rootFolders[0]?.path;
    if (qualityProfileId == null) throw new Error("No Sonarr quality profile available");
    if (!rootFolderPath) throw new Error("No Sonarr root folder available");

    const payload = trimSeriesForAdd(lookup, {
      qualityProfileId,
      rootFolderPath,
      monitored,
      seasonFolder: args.seasonFolder ?? true,
      searchNow,
      seasons: args.seasons,
      tags: args.tags,
    });
    const created = await sonarrAddSeries(config, payload, fetchImpl(deps));
    const rec = asRecord(created);
    return {
      kind: "series",
      id: rec?.id ?? null,
      title: rec?.title ?? lookup.title,
      tvdbId: args.tvdbId,
      monitored,
      searchNow,
    };
  }

  requireRadarr(config);
  if (args.tmdbId == null) throw new Error("tmdbId is required for movie");
  const lookup = await radarrLookupByTmdb(config, args.tmdbId, fetchImpl(deps));
  if (!lookup) throw new Error(`Radarr lookup found no movie for tmdbId=${args.tmdbId}`);

  const options = await radarrOptions(config, fetchImpl(deps));
  const qualityProfileId =
    args.qualityProfileId ?? options.qualityProfiles[0]?.id;
  const rootFolderPath =
    args.rootFolderPath ?? options.rootFolders[0]?.path;
  if (qualityProfileId == null) throw new Error("No Radarr quality profile available");
  if (!rootFolderPath) throw new Error("No Radarr root folder available");

  const payload = trimMovieForAdd(lookup, {
    qualityProfileId,
    rootFolderPath,
    monitored,
    searchNow,
    minimumAvailability: args.minimumAvailability,
    tags: args.tags,
  });
  const created = await radarrAddMovie(config, payload, fetchImpl(deps));
  const rec = asRecord(created);
  return {
    kind: "movie",
    id: rec?.id ?? null,
    title: rec?.title ?? lookup.title,
    tmdbId: args.tmdbId,
    monitored,
    searchNow,
  };
}

export async function releaseGrab(
  args: { via: "sonarr" | "radarr" | "prowlarr"; guid: string; indexerId: number },
  deps: ToolDeps = {},
) {
  const config = cfg(deps);
  const guid = args.guid.trim();
  if (!guid) throw new Error("guid is required");
  if (!Number.isFinite(args.indexerId)) throw new Error("indexerId is required");

  if (args.via === "sonarr") {
    requireSonarr(config);
    await sonarrGrabRelease(config, guid, args.indexerId, fetchImpl(deps));
  } else if (args.via === "radarr") {
    requireRadarr(config);
    await radarrGrabRelease(config, guid, args.indexerId, fetchImpl(deps));
  } else {
    requireProwlarr(config);
    await prowlarrGrab(config, guid, args.indexerId, fetchImpl(deps));
  }
  return { grabbed: true, via: args.via, guid, indexerId: args.indexerId };
}

export async function queueStatus(
  args: { filter?: string; source?: "all" | "sonarr" | "radarr" | "qbit" } = {},
  deps: ToolDeps = {},
) {
  const config = cfg(deps);
  const source = args.source ?? "all";
  const filter = args.filter?.trim().toLowerCase();
  const out: {
    sonarr?: unknown[];
    radarr?: unknown[];
    qbit?: unknown[];
  } = {};

  const match = (title: string) =>
    !filter || title.toLowerCase().includes(filter);

  if (source === "all" || source === "sonarr") {
    if (config.sonarrApiKey) {
      const items = await sonarrQueue(config, fetchImpl(deps));
      out.sonarr = items.filter((i) => match(i.title));
    }
  }
  if (source === "all" || source === "radarr") {
    if (config.radarrApiKey) {
      const items = await radarrQueue(config, fetchImpl(deps));
      out.radarr = items.filter((i) => match(i.title));
    }
  }
  if (source === "all" || source === "qbit") {
    if (config.qbitUsername && config.qbitPassword) {
      const client = new QbitClient(config, fetchImpl(deps));
      const items = await client.listTorrents();
      out.qbit = items.filter((i) => match(i.name));
    }
  }

  if (!out.sonarr && !out.radarr && !out.qbit) {
    throw new Error("No media queue sources configured (Sonarr/Radarr/qBittorrent)");
  }
  return out;
}

export async function manualImport(
  args: {
    via: "sonarr" | "radarr";
    mode: "list" | "import";
    downloadId?: string;
    folder?: string;
    files?: unknown[];
  },
  deps: ToolDeps = {},
) {
  const config = cfg(deps);

  if (args.mode === "list") {
    if (!args.downloadId && !args.folder) {
      throw new Error("downloadId or folder is required for list mode");
    }
    if (args.via === "sonarr") {
      requireSonarr(config);
      const candidates = await sonarrManualImportList(
        config,
        { downloadId: args.downloadId, folder: args.folder },
        fetchImpl(deps),
      );
      return {
        mode: "list",
        via: "sonarr",
        count: candidates.length,
        candidates: candidates.map(({ raw: _raw, ...rest }) => rest),
      };
    }
    requireRadarr(config);
    const candidates = await radarrManualImportList(
      config,
      { downloadId: args.downloadId, folder: args.folder },
      fetchImpl(deps),
    );
    return {
      mode: "list",
      via: "radarr",
      count: candidates.length,
      candidates: candidates.map(({ raw: _raw, ...rest }) => rest),
    };
  }

  if (!args.files?.length) {
    throw new Error("files is required for import mode");
  }
  if (args.via === "sonarr") {
    requireSonarr(config);
    const result = await sonarrManualImportExecute(config, args.files, fetchImpl(deps));
    return { mode: "import", via: "sonarr", result };
  }
  requireRadarr(config);
  const result = await radarrManualImportExecute(config, args.files, fetchImpl(deps));
  return { mode: "import", via: "radarr", result };
}

function resolveTorrentHashes(args: { hashes?: string[]; all?: boolean }): string[] {
  const hasHashes = Array.isArray(args.hashes) && args.hashes.length > 0;
  const all = args.all === true;
  if (all && hasHashes) {
    throw new Error("Provide either hashes or all: true, not both");
  }
  if (!all && !hasHashes) {
    throw new Error("Provide hashes (non-empty string array) or all: true");
  }
  if (all) return ["all"];
  const hashes = args.hashes!.map((h) => h.trim()).filter(Boolean);
  if (hashes.length === 0) {
    throw new Error("Provide hashes (non-empty string array) or all: true");
  }
  return hashes;
}

async function torrentAction(
  action: "pause" | "resume",
  args: { hashes?: string[]; all?: boolean },
  deps: ToolDeps,
) {
  const config = cfg(deps);
  requireQbit(config);
  const hashes = resolveTorrentHashes(args);
  const client = new QbitClient(config, fetchImpl(deps));
  if (action === "pause") {
    await client.stopTorrents(hashes);
  } else {
    await client.startTorrents(hashes);
  }
  // /torrents/info does not treat hashes=all as a wildcard; omit hashes to list every torrent.
  const hashesParam = args.all === true ? undefined : hashes.join("|");
  const torrents = await client.listTorrents(undefined, hashesParam);
  return {
    action,
    hashes,
    torrents: torrents.map((t) => ({ hash: t.hash, name: t.name, state: t.state })),
  };
}

/** Pause qBittorrent torrents. Use `queue_status` (source: qbit) to discover hashes. */
export async function torrentPause(
  args: { hashes?: string[]; all?: boolean },
  deps: ToolDeps = {},
) {
  return torrentAction("pause", args, deps);
}

/** Resume qBittorrent torrents. Use `queue_status` (source: qbit) to discover hashes. */
export async function torrentResume(
  args: { hashes?: string[]; all?: boolean },
  deps: ToolDeps = {},
) {
  return torrentAction("resume", args, deps);
}

export async function mediaDelete(
  args: {
    target: "queue" | "torrent" | "series" | "movie";
    id: string | number;
    via?: "sonarr" | "radarr";
    deleteFiles?: boolean;
    confirm?: boolean;
  },
  deps: ToolDeps = {},
) {
  const config = cfg(deps);
  const deleteFiles = args.deleteFiles ?? false;
  const preview = {
    target: args.target,
    id: args.id,
    via: args.via ?? null,
    deleteFiles,
    destructive: true,
  };

  if (args.confirm !== true) {
    return {
      deleted: false,
      confirmRequired: true,
      wouldDelete: preview,
      message: "Pass confirm: true to permanently perform this destructive delete.",
    };
  }

  if (args.target === "queue") {
    if (!args.via) throw new Error("via (sonarr|radarr) is required for queue delete");
    const id = Number(args.id);
    if (!Number.isFinite(id)) throw new Error("queue id must be a number");
    if (args.via === "sonarr") {
      requireSonarr(config);
      await sonarrDeleteQueueItem(config, id, fetchImpl(deps));
    } else {
      requireRadarr(config);
      await radarrDeleteQueueItem(config, id, fetchImpl(deps));
    }
    return { deleted: true, ...preview };
  }

  if (args.target === "torrent") {
    requireQbit(config);
    const hash = String(args.id).trim();
    if (!hash) throw new Error("torrent hash is required");
    const client = new QbitClient(config, fetchImpl(deps));
    await client.deleteTorrents([hash], deleteFiles);
    return { deleted: true, ...preview };
  }

  if (args.target === "series") {
    requireSonarr(config);
    const id = Number(args.id);
    if (!Number.isFinite(id)) throw new Error("series id must be a number");
    await sonarrDeleteSeries(config, id, deleteFiles, fetchImpl(deps));
    return { deleted: true, ...preview };
  }

  requireRadarr(config);
  const id = Number(args.id);
  if (!Number.isFinite(id)) throw new Error("movie id must be a number");
  await radarrDeleteMovie(config, id, deleteFiles, fetchImpl(deps));
  return { deleted: true, ...preview };
}
