import { describe, expect, it, vi } from "vitest";
import type { MediaConfig } from "./config.js";
import {
  arrReleaseSearch,
  manualImport,
  mediaAdd,
  mediaDelete,
  mediaLibrary,
  mediaLookup,
  mediaOptions,
  queueStatus,
  releaseGrab,
  releaseSearch,
  torrentAdd,
  torrentFilePriority,
  torrentFiles,
  torrentPause,
  torrentRecheck,
  torrentResume,
  torrentSetCategory,
} from "./tools.js";

const baseConfig: MediaConfig = {
  sonarrUrl: "http://sonarr.test",
  sonarrApiKey: "sonarr-key",
  radarrUrl: "http://radarr.test",
  radarrApiKey: "radarr-key",
  prowlarrUrl: "http://prowlarr.test",
  prowlarrApiKey: "prowlarr-key",
  qbitUrl: "http://qbit.test",
  qbitUsername: "qb",
  qbitPassword: "secret",
  seerrUrl: null,
  seerrApiKey: null,
  timeoutMs: 5_000,
};

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("media_lookup", () => {
  it("queries Sonarr and Radarr and marks library matches", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith("/api/v3/series")) {
        return jsonResponse([{ id: 10, tvdbId: 111, title: "Show", monitored: true }]);
      }
      if (url.includes("/series/lookup")) {
        return jsonResponse([
          {
            title: "Show",
            year: 2020,
            tvdbId: 111,
            overview: "A long overview ".repeat(20),
            seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }],
          },
        ]);
      }
      if (url.endsWith("/api/v3/movie")) {
        return jsonResponse([]);
      }
      if (url.includes("/movie/lookup")) {
        return jsonResponse([
          { title: "Film", year: 2021, tmdbId: 55, imdbId: "tt1", overview: "ok" },
        ]);
      }
      throw new Error(`unexpected ${url}`);
    }) as unknown as typeof fetch;

    const result = await mediaLookup(
      { query: "Show", kind: "auto" },
      { config: baseConfig, fetchImpl },
    );
    expect(result.series?.[0]).toMatchObject({
      title: "Show",
      tvdbId: 111,
      inLibrary: true,
      id: 10,
      seasonsCount: 2,
    });
    expect(String((result.series?.[0] as { overview: string }).overview).length).toBeLessThanOrEqual(
      221,
    );
    expect(result.movies?.[0]).toMatchObject({ title: "Film", tmdbId: 55, inLibrary: false });
  });
});

describe("media_library", () => {
  it("filters library titles", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith("/api/v3/series")) {
        return jsonResponse([
          {
            id: 1,
            title: "Alpha",
            year: 2010,
            monitored: true,
            tvdbId: 1,
            statistics: { episodeFileCount: 2, episodeCount: 5, sizeOnDisk: 2e9 },
          },
          {
            id: 2,
            title: "Beta",
            year: 2011,
            monitored: false,
            tvdbId: 2,
            statistics: { episodeFileCount: 0, episodeCount: 1, sizeOnDisk: 0 },
          },
        ]);
      }
      if (url.endsWith("/api/v3/movie")) {
        return jsonResponse([
          {
            id: 9,
            title: "Alpha Movie",
            year: 2012,
            monitored: true,
            tmdbId: 9,
            hasFile: true,
            sizeOnDisk: 1e9,
          },
        ]);
      }
      throw new Error(url);
    }) as unknown as typeof fetch;

    const result = await mediaLibrary(
      { query: "Alpha", kind: "all" },
      { config: baseConfig, fetchImpl },
    );
    expect(result.series).toHaveLength(1);
    expect(result.movies).toHaveLength(1);
    expect(result.series?.[0]).toMatchObject({ title: "Alpha", episodeFileCount: 2 });
  });
});

describe("release_search", () => {
  it("filters and sorts Prowlarr results by seeders", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      expect(url).toContain("/api/v1/search?");
      expect(url).toContain("query=dune");
      return jsonResponse([
        {
          guid: "a",
          indexerId: 1,
          indexer: "RuTracker",
          title: "Dune 1080p Rus",
          size: 8e9,
          seeders: 5,
          leechers: 1,
          publishDate: "2024-01-01",
          infoUrl: "http://i/a",
        },
        {
          guid: "b",
          indexerId: 2,
          indexer: "Kinozal",
          title: "Dune 2160p Eng",
          size: 20e9,
          seeders: 50,
          leechers: 2,
          publishDate: "2024-02-01",
          infoUrl: "http://i/b",
        },
        {
          guid: "c",
          indexerId: 1,
          indexer: "RuTracker",
          title: "Dune 2160p Рус",
          size: 18e9,
          seeders: 40,
          leechers: 3,
          publishDate: "2024-03-01",
          infoUrl: "http://i/c",
        },
      ]);
    }) as unknown as typeof fetch;

    const result = await releaseSearch(
      { query: "dune", quality: "2160p", language: "Рус", minSeeders: 10 },
      { config: baseConfig, fetchImpl },
    );
    expect(result.count).toBe(1);
    expect(result.results[0].guid).toBe("c");
    expect(result.results[0].sizeGb).toBe(18);
  });
});

describe("arr_release_search", () => {
  it("calls Sonarr interactive release search", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      expect(url).toContain("/api/v3/release?seriesId=3&seasonNumber=1");
      return jsonResponse([
        {
          guid: "g1",
          indexerId: 7,
          title: "S01",
          size: 1e9,
          seeders: 2,
          quality: { quality: { name: "WEBDL-1080p" } },
          rejections: ["Sample"],
        },
      ]);
    }) as unknown as typeof fetch;

    const result = await arrReleaseSearch(
      { via: "sonarr", seriesId: 3, seasonNumber: 1 },
      { config: baseConfig, fetchImpl },
    );
    expect(result.results[0]).toMatchObject({
      guid: "g1",
      quality: "WEBDL-1080p",
      rejections: ["Sample"],
    });
  });
});

describe("media_options / media_add", () => {
  it("lists options and adds a movie with defaults", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/qualityprofile")) return jsonResponse([{ id: 2, name: "HD" }]);
      if (url.includes("/rootfolder")) {
        return jsonResponse([{ id: 1, path: "/movies", freeSpace: 5e12 }]);
      }
      if (url.includes("/tag")) return jsonResponse([{ id: 1, label: "home" }]);
      if (url.includes("/downloadclient")) {
        return jsonResponse([{ id: 1, name: "qbit", enable: true }]);
      }
      if (url.includes("/movie/lookup/tmdb")) {
        return jsonResponse({
          title: "Dune",
          titleSlug: "dune",
          tmdbId: 438631,
          year: 2021,
          images: [],
        });
      }
      if (url.endsWith("/api/v3/movie") && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        expect(body.qualityProfileId).toBe(2);
        expect(body.rootFolderPath).toBe("/movies");
        expect(body.addOptions.searchForMovie).toBe(true);
        return jsonResponse({ id: 99, title: "Dune", tmdbId: 438631 });
      }
      throw new Error(`${init?.method ?? "GET"} ${url}`);
    }) as unknown as typeof fetch;

    const options = await mediaOptions({
      config: { ...baseConfig, sonarrApiKey: "" },
      fetchImpl,
    });
    expect(options.radarr?.qualityProfiles[0].name).toBe("HD");

    const added = await mediaAdd(
      { kind: "movie", tmdbId: 438631, searchNow: true },
      { config: baseConfig, fetchImpl },
    );
    expect(added).toMatchObject({ kind: "movie", id: 99, tmdbId: 438631 });
  });
});

describe("release_grab", () => {
  it("posts grab via Prowlarr", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe("http://prowlarr.test/api/v1/search");
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual({ guid: "g", indexerId: 4 });
      expect((init?.headers as Record<string, string>)["X-Api-Key"]).toBe("prowlarr-key");
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const result = await releaseGrab(
      { via: "prowlarr", guid: "g", indexerId: 4 },
      { config: baseConfig, fetchImpl },
    );
    expect(result.grabbed).toBe(true);
  });
});

describe("queue_status", () => {
  it("aggregates arr queues and qBittorrent torrents with SID login", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/api/v3/queue")) {
        const source = url.includes("sonarr") ? "Sonarr Show" : "Radarr Film";
        return jsonResponse({
          records: [
            {
              id: 1,
              title: source,
              status: "downloading",
              trackedDownloadState: "downloading",
              size: 1000,
              sizeleft: 250,
              timeleft: "00:10:00",
              errorMessage: null,
              downloadId: "abc",
            },
          ],
        });
      }
      if (url.endsWith("/api/v2/auth/login")) {
        expect(String(init?.body)).toContain("username=qb");
        // never assert password value in logs; just ensure form posted
        expect(String(init?.body)).toContain("password=");
        return new Response("Ok.", {
          status: 200,
          headers: { "set-cookie": "SID=cookie-value; Path=/" },
        });
      }
      if (url.includes("/api/v2/torrents/info")) {
        expect((init?.headers as Record<string, string>).Cookie).toBe("SID=cookie-value");
        return jsonResponse([
          {
            hash: "deadbeef",
            name: "Torrent Name",
            state: "downloading",
            progress: 0.5,
            dlspeed: 1024,
            eta: 60,
            size: 2e9,
            category: "tv",
          },
        ]);
      }
      throw new Error(url);
    }) as unknown as typeof fetch;

    const result = await queueStatus({}, { config: baseConfig, fetchImpl });
    expect(result.sonarr?.[0]).toMatchObject({ title: "Sonarr Show", progress: 75 });
    expect(result.qbit?.[0]).toMatchObject({
      hash: "deadbeef",
      progress: 50,
      sizeGb: 2,
    });
  });

  it("re-logins qBittorrent on 403", async () => {
    let loginCount = 0;
    let infoCalls = 0;
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith("/api/v2/auth/login")) {
        loginCount += 1;
        return new Response("Ok.", {
          status: 200,
          headers: { "set-cookie": `SID=sid-${loginCount}; Path=/` },
        });
      }
      if (url.includes("/api/v2/torrents/info")) {
        infoCalls += 1;
        if (infoCalls === 1) {
          return new Response("Forbidden", { status: 403, statusText: "Forbidden" });
        }
        return jsonResponse([]);
      }
      throw new Error(url);
    }) as unknown as typeof fetch;

    const result = await queueStatus(
      { source: "qbit" },
      { config: baseConfig, fetchImpl },
    );
    expect(result.qbit).toEqual([]);
    expect(loginCount).toBe(2);
  });
});

describe("manual_import", () => {
  it("lists candidates without leaking raw payload internals beyond trimmed fields", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      expect(url).toContain("folder=%2Fdownloads");
      return jsonResponse([
        {
          path: "/downloads/a.mkv",
          name: "a.mkv",
          size: 1e9,
          quality: { quality: { name: "Bluray-1080p" } },
          seriesId: 1,
          seasonNumber: 1,
          episodes: [{ id: 11 }],
          rejections: [],
          downloadId: "d1",
          secretField: "should-stay-in-raw-only",
        },
      ]);
    }) as unknown as typeof fetch;

    const result = await manualImport(
      { via: "sonarr", mode: "list", folder: "/downloads" },
      { config: baseConfig, fetchImpl },
    );
    expect(result.mode).toBe("list");
    const listed = result as {
      mode: "list";
      candidates: Array<Record<string, unknown>>;
    };
    expect(listed.candidates[0]).toMatchObject({
      path: "/downloads/a.mkv",
      quality: "Bluray-1080p",
      episodes: [11],
    });
    expect(listed.candidates[0]).not.toHaveProperty("raw");
    expect(listed.candidates[0]).not.toHaveProperty("secretField");
  });
});

describe("media_delete", () => {
  it("previews without confirm and deletes when confirm=true", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      expect(init?.method).toBe("DELETE");
      expect(url).toContain("/api/v3/series/5?deleteFiles=false");
      return new Response("", { status: 200 });
    }) as unknown as typeof fetch;

    const preview = await mediaDelete(
      { target: "series", id: 5 },
      { config: baseConfig, fetchImpl },
    );
    expect(preview.deleted).toBe(false);
    expect(preview.confirmRequired).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();

    const done = await mediaDelete(
      { target: "series", id: 5, confirm: true },
      { config: baseConfig, fetchImpl },
    );
    expect(done.deleted).toBe(true);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});

function qbitLoginOk() {
  return new Response("Ok.", {
    status: 200,
    headers: { "set-cookie": "SID=cookie-value; Path=/" },
  });
}

describe("torrent_pause / torrent_resume", () => {
  it("pauses by hashes via /stop and re-reads torrent state", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/v2/auth/login")) return qbitLoginOk();
      if (url.endsWith("/api/v2/torrents/stop")) {
        expect(init?.method).toBe("POST");
        expect(String(init?.body)).toBe("hashes=deadbeef%7Ccafebabe");
        expect((init?.headers as Record<string, string>)["Content-Type"]).toBe(
          "application/x-www-form-urlencoded",
        );
        return new Response("", { status: 200 });
      }
      if (url.includes("/api/v2/torrents/info")) {
        expect(url).toContain("hashes=deadbeef%7Ccafebabe");
        return jsonResponse([
          { hash: "deadbeef", name: "A", state: "stoppedDL" },
          { hash: "cafebabe", name: "B", state: "stoppedDL" },
        ]);
      }
      throw new Error(url);
    }) as unknown as typeof fetch;

    const result = await torrentPause(
      { hashes: ["deadbeef", "cafebabe"] },
      { config: baseConfig, fetchImpl },
    );
    expect(result).toEqual({
      action: "pause",
      hashes: ["deadbeef", "cafebabe"],
      torrents: [
        { hash: "deadbeef", name: "A", state: "stoppedDL" },
        { hash: "cafebabe", name: "B", state: "stoppedDL" },
      ],
    });
  });

  it("resumes all torrents via /start", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/v2/auth/login")) return qbitLoginOk();
      if (url.endsWith("/api/v2/torrents/start")) {
        expect(String(init?.body)).toBe("hashes=all");
        return new Response("", { status: 200 });
      }
      if (url.includes("/api/v2/torrents/info")) {
        const infoUrl = new URL(url);
        expect(infoUrl.searchParams.has("hashes")).toBe(false);
        return jsonResponse([{ hash: "aabb", name: "T", state: "queuedDL" }]);
      }
      throw new Error(url);
    }) as unknown as typeof fetch;

    const result = await torrentResume({ all: true }, { config: baseConfig, fetchImpl });
    expect(result).toEqual({
      action: "resume",
      hashes: ["all"],
      torrents: [{ hash: "aabb", name: "T", state: "queuedDL" }],
    });
  });

  it("falls back to /pause and /resume when stop/start return 404", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/v2/auth/login")) return qbitLoginOk();
      if (url.endsWith("/api/v2/torrents/stop")) {
        return new Response("Not Found", { status: 404, statusText: "Not Found" });
      }
      if (url.endsWith("/api/v2/torrents/pause")) {
        expect(String(init?.body)).toBe("hashes=deadbeef");
        return new Response("", { status: 200 });
      }
      if (url.endsWith("/api/v2/torrents/start")) {
        return new Response("Not Found", { status: 404, statusText: "Not Found" });
      }
      if (url.endsWith("/api/v2/torrents/resume")) {
        expect(String(init?.body)).toBe("hashes=deadbeef");
        return new Response("", { status: 200 });
      }
      if (url.includes("/api/v2/torrents/info")) {
        return jsonResponse([{ hash: "deadbeef", name: "T", state: "pausedDL" }]);
      }
      throw new Error(url);
    }) as unknown as typeof fetch;

    const paused = await torrentPause(
      { hashes: ["deadbeef"] },
      { config: baseConfig, fetchImpl },
    );
    expect(paused.action).toBe("pause");
    expect(paused.torrents[0]?.state).toBe("pausedDL");

    const resumed = await torrentResume(
      { hashes: ["deadbeef"] },
      { config: baseConfig, fetchImpl },
    );
    expect(resumed.action).toBe("resume");
    expect(fetchImpl.mock.calls.some(([u]) => String(u).endsWith("/api/v2/torrents/pause"))).toBe(
      true,
    );
    expect(fetchImpl.mock.calls.some(([u]) => String(u).endsWith("/api/v2/torrents/resume"))).toBe(
      true,
    );
  });

  it("rejects missing hashes/all and both together", async () => {
    await expect(torrentPause({}, { config: baseConfig })).rejects.toThrow(
      /hashes|all/,
    );
    await expect(
      torrentResume({ hashes: ["abc"], all: true }, { config: baseConfig }),
    ).rejects.toThrow(/not both|hashes|all/);
  });
});

describe("torrent_add", () => {
  it("adds torrents from urls with category and paused (stopped+paused form fields)", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/v2/auth/login")) return qbitLoginOk();
      if (url.endsWith("/api/v2/torrents/add")) {
        expect(init?.method).toBe("POST");
        expect(init?.body).toBeInstanceOf(FormData);
        const form = init!.body as FormData;
        expect(form.get("urls")).toBe(
          "magnet:?xt=urn:btih:aaa\nhttps://example.com/a.torrent",
        );
        expect(form.get("category")).toBe("radarr");
        expect(form.get("stopped")).toBe("true");
        expect(form.get("paused")).toBe("true");
        expect(form.get("savepath")).toBe("/downloads/movies");
        const headers = init?.headers as Record<string, string>;
        expect(headers["Content-Type"]).toBeUndefined();
        expect(headers.Cookie).toBe("SID=cookie-value");
        expect(headers.Referer).toBe("http://qbit.test");
        return new Response("Ok.", { status: 200 });
      }
      throw new Error(url);
    }) as unknown as typeof fetch;

    const result = await torrentAdd(
      {
        urls: ["magnet:?xt=urn:btih:aaa", "https://example.com/a.torrent"],
        category: "radarr",
        savepath: "/downloads/movies",
        paused: true,
      },
      { config: baseConfig, fetchImpl },
    );
    expect(result).toEqual({
      added: true,
      response: "Ok.",
      category: "radarr",
      paused: true,
    });
  });

  it("adds a base64 .torrent file as multipart torrents field", async () => {
    const torrentBytes = Buffer.from("d8:announce13:http://x.com/e");
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/v2/auth/login")) return qbitLoginOk();
      if (url.endsWith("/api/v2/torrents/add")) {
        const form = init!.body as FormData;
        expect(form.get("urls")).toBeNull();
        const file = form.get("torrents");
        expect(file).toBeInstanceOf(Blob);
        const blob = file as Blob;
        expect(blob.type).toBe("application/x-bittorrent");
        // FormData File inherits name from append(..., filename)
        expect((file as File).name).toBe("upload.torrent");
        const bytes = Buffer.from(await blob.arrayBuffer());
        expect(bytes.equals(torrentBytes)).toBe(true);
        return new Response("Ok.", { status: 200 });
      }
      throw new Error(url);
    }) as unknown as typeof fetch;

    const result = await torrentAdd(
      { torrentBase64: torrentBytes.toString("base64") },
      { config: baseConfig, fetchImpl },
    );
    expect(result).toEqual({ added: true, response: "Ok." });
  });

  it('throws when qBittorrent returns "Fails."', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith("/api/v2/auth/login")) return qbitLoginOk();
      if (url.endsWith("/api/v2/torrents/add")) {
        return new Response("Fails.", { status: 200 });
      }
      throw new Error(url);
    }) as unknown as typeof fetch;

    await expect(
      torrentAdd({ urls: "magnet:?xt=urn:btih:bad" }, { config: baseConfig, fetchImpl }),
    ).rejects.toThrow(/Fails/);
  });

  it("rejects when neither urls nor torrentBase64 is provided", async () => {
    await expect(torrentAdd({}, { config: baseConfig })).rejects.toThrow(
      /urls|torrentBase64/,
    );
    await expect(
      torrentAdd({ urls: ["  ", ""] }, { config: baseConfig }),
    ).rejects.toThrow(/urls|torrentBase64/);
  });
});

describe("torrent_files / torrent_file_priority", () => {
  it("lists torrent files with priority labels", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith("/api/v2/auth/login")) return qbitLoginOk();
      if (url.includes("/api/v2/torrents/files")) {
        expect(url).toContain("hash=deadbeef");
        return jsonResponse([
          {
            index: 0,
            name: "video.mkv",
            size: 2e9,
            progress: 0.5,
            priority: 1,
          },
          {
            index: 1,
            name: "sample.mkv",
            size: 1e7,
            progress: 0,
            priority: 0,
          },
        ]);
      }
      throw new Error(url);
    }) as unknown as typeof fetch;

    const result = await torrentFiles(
      { hash: "deadbeef" },
      { config: baseConfig, fetchImpl },
    );
    expect(result.hash).toBe("deadbeef");
    expect(result.files).toEqual([
      {
        index: 0,
        name: "video.mkv",
        sizeBytes: 2e9,
        sizeGb: 2,
        progress: 50,
        priority: 1,
        priorityLabel: "normal",
      },
      {
        index: 1,
        name: "sample.mkv",
        sizeBytes: 1e7,
        sizeGb: 0.01,
        progress: 0,
        priority: 0,
        priorityLabel: "skip",
      },
    ]);
  });

  it("sets file priority with string label and returns updated entries", async () => {
    let prioritySet = false;
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/v2/auth/login")) return qbitLoginOk();
      if (url.endsWith("/api/v2/torrents/filePrio")) {
        expect(init?.method).toBe("POST");
        expect(String(init?.body)).toBe("hash=deadbeef&id=1%7C2&priority=0");
        prioritySet = true;
        return new Response("", { status: 200 });
      }
      if (url.includes("/api/v2/torrents/files")) {
        expect(prioritySet).toBe(true);
        return jsonResponse([
          { index: 0, name: "keep.mkv", size: 100, progress: 1, priority: 1 },
          { index: 1, name: "skip-a.nfo", size: 10, progress: 0, priority: 0 },
          { index: 2, name: "skip-b.txt", size: 20, progress: 0, priority: 0 },
        ]);
      }
      throw new Error(url);
    }) as unknown as typeof fetch;

    const result = await torrentFilePriority(
      { hash: "deadbeef", fileIds: [1, 2], priority: "skip" },
      { config: baseConfig, fetchImpl },
    );
    expect(result).toMatchObject({
      hash: "deadbeef",
      priority: 0,
      priorityLabel: "skip",
      fileIds: [1, 2],
      totalFiles: 3,
    });
    expect(result.files).toHaveLength(2);
    expect(result.files.map((f) => f.index)).toEqual([1, 2]);
    expect(result.files.every((f) => f.priorityLabel === "skip")).toBe(true);
  });

  it("accepts numeric priority codes (6=high)", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/v2/auth/login")) return qbitLoginOk();
      if (url.endsWith("/api/v2/torrents/filePrio")) {
        expect(String(init?.body)).toBe("hash=aabb&id=0&priority=6");
        return new Response("", { status: 200 });
      }
      if (url.includes("/api/v2/torrents/files")) {
        return jsonResponse([
          { index: 0, name: "main.mkv", size: 50, progress: 0.1, priority: 6 },
        ]);
      }
      throw new Error(url);
    }) as unknown as typeof fetch;

    const result = await torrentFilePriority(
      { hash: "aabb", fileIds: [0], priority: 6 },
      { config: baseConfig, fetchImpl },
    );
    expect(result.priority).toBe(6);
    expect(result.priorityLabel).toBe("high");
    expect(result.files[0]?.priority).toBe(6);
  });

  it("rejects empty or invalid fileIds", async () => {
    await expect(
      torrentFilePriority(
        { hash: "x", fileIds: [], priority: "normal" },
        { config: baseConfig },
      ),
    ).rejects.toThrow(/fileIds/);
    await expect(
      torrentFilePriority(
        { hash: "x", fileIds: [-1], priority: "normal" },
        { config: baseConfig },
      ),
    ).rejects.toThrow(/fileIds/);
  });
});

describe("torrent_set_category / torrent_recheck", () => {
  it("sets category by hashes and re-reads category", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/v2/auth/login")) return qbitLoginOk();
      if (url.endsWith("/api/v2/torrents/setCategory")) {
        expect(String(init?.body)).toBe("hashes=deadbeef&category=sonarr");
        return new Response("", { status: 200 });
      }
      if (url.includes("/api/v2/torrents/info")) {
        expect(url).toContain("hashes=deadbeef");
        return jsonResponse([
          { hash: "deadbeef", name: "Show", state: "downloading", category: "sonarr" },
        ]);
      }
      throw new Error(url);
    }) as unknown as typeof fetch;

    const result = await torrentSetCategory(
      { hashes: ["deadbeef"], category: "sonarr" },
      { config: baseConfig, fetchImpl },
    );
    expect(result).toEqual({
      action: "set_category",
      category: "sonarr",
      hashes: ["deadbeef"],
      torrents: [
        { hash: "deadbeef", name: "Show", state: "downloading", category: "sonarr" },
      ],
    });
  });

  it("clears category with empty string and supports all:true", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/v2/auth/login")) return qbitLoginOk();
      if (url.endsWith("/api/v2/torrents/setCategory")) {
        expect(String(init?.body)).toBe("hashes=all&category=");
        return new Response("", { status: 200 });
      }
      if (url.includes("/api/v2/torrents/info")) {
        const infoUrl = new URL(url);
        expect(infoUrl.searchParams.has("hashes")).toBe(false);
        return jsonResponse([
          { hash: "a", name: "A", state: "pausedDL", category: "" },
          { hash: "b", name: "B", state: "pausedDL", category: "" },
        ]);
      }
      throw new Error(url);
    }) as unknown as typeof fetch;

    const result = await torrentSetCategory(
      { all: true, category: "" },
      { config: baseConfig, fetchImpl },
    );
    expect(result.action).toBe("set_category");
    expect(result.category).toBe("");
    expect(result.hashes).toEqual(["all"]);
    expect(result.torrents).toHaveLength(2);
    expect(result.torrents.every((t) => t.category === null)).toBe(true);
  });

  it("rechecks by hashes", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/v2/auth/login")) return qbitLoginOk();
      if (url.endsWith("/api/v2/torrents/recheck")) {
        expect(init?.method).toBe("POST");
        expect(String(init?.body)).toBe("hashes=deadbeef%7Ccafebabe");
        return new Response("", { status: 200 });
      }
      if (url.includes("/api/v2/torrents/info")) {
        expect(url).toContain("hashes=deadbeef%7Ccafebabe");
        return jsonResponse([
          { hash: "deadbeef", name: "A", state: "checkingDL" },
          { hash: "cafebabe", name: "B", state: "checkingDL" },
        ]);
      }
      throw new Error(url);
    }) as unknown as typeof fetch;

    const result = await torrentRecheck(
      { hashes: ["deadbeef", "cafebabe"] },
      { config: baseConfig, fetchImpl },
    );
    expect(result).toEqual({
      action: "recheck",
      hashes: ["deadbeef", "cafebabe"],
      torrents: [
        { hash: "deadbeef", name: "A", state: "checkingDL" },
        { hash: "cafebabe", name: "B", state: "checkingDL" },
      ],
    });
  });

  it("rechecks all torrents without hashes query on info", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/v2/auth/login")) return qbitLoginOk();
      if (url.endsWith("/api/v2/torrents/recheck")) {
        expect(String(init?.body)).toBe("hashes=all");
        return new Response("", { status: 200 });
      }
      if (url.includes("/api/v2/torrents/info")) {
        expect(new URL(url).searchParams.has("hashes")).toBe(false);
        return jsonResponse([{ hash: "x", name: "T", state: "checkingUP" }]);
      }
      throw new Error(url);
    }) as unknown as typeof fetch;

    const result = await torrentRecheck({ all: true }, { config: baseConfig, fetchImpl });
    expect(result.hashes).toEqual(["all"]);
    expect(result.torrents[0]?.state).toBe("checkingUP");
  });

  it("rejects invalid hashes/all combinations for set_category and recheck", async () => {
    await expect(
      torrentSetCategory({ category: "x" }, { config: baseConfig }),
    ).rejects.toThrow(/hashes|all/);
    await expect(
      torrentRecheck({ hashes: ["a"], all: true }, { config: baseConfig }),
    ).rejects.toThrow(/not both|hashes|all/);
  });
});
