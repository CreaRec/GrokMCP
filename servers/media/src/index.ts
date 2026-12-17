#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  startTelemetry,
  shutdownTelemetry,
  withToolTelemetry,
} from "./telemetry.js";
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
  torrentPause,
  torrentResume,
} from "./tools.js";

const toolDefinitions = [
  {
    name: "media_lookup",
    description:
      "Lookup series/movies via Sonarr and/or Radarr. Returns title, year, ids, short overview, " +
      "seasons count, and whether already in library.",
    inputSchema: {
      type: "object" as const,
      properties: {
        query: { type: "string", description: "Search query" },
        kind: {
          type: "string",
          enum: ["series", "movie", "auto"],
          description: "Lookup kind (default auto = both)",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "media_library",
    description:
      "List or find items already in Sonarr/Radarr by title, with monitored state and file/episode stats.",
    inputSchema: {
      type: "object" as const,
      properties: {
        query: { type: "string", description: "Optional title substring filter" },
        kind: { type: "string", enum: ["series", "movie", "all"] },
      },
    },
  },
  {
    name: "release_search",
    description:
      "Search indexers via Prowlarr. Supports size/seeder/quality/language filters; sorts by seeders by default.",
    inputSchema: {
      type: "object" as const,
      properties: {
        query: { type: "string" },
        type: { type: "string", enum: ["search", "tvsearch", "movie"] },
        categories: { type: "array", items: { type: "integer" } },
        indexerIds: { type: "array", items: { type: "integer" } },
        limit: { type: "integer", minimum: 1, maximum: 100 },
        minSizeGb: { type: "number" },
        maxSizeGb: { type: "number" },
        minSeeders: { type: "integer" },
        quality: { type: "string" },
        language: { type: "string" },
        sortBy: { type: "string", enum: ["seeders", "size"] },
      },
      required: ["query"],
    },
  },
  {
    name: "arr_release_search",
    description:
      "Interactive Sonarr/Radarr release search (GET /release). Returns guid, indexerId, quality, rejections.",
    inputSchema: {
      type: "object" as const,
      properties: {
        via: { type: "string", enum: ["sonarr", "radarr"] },
        episodeId: { type: "integer" },
        seriesId: { type: "integer" },
        seasonNumber: { type: "integer" },
        movieId: { type: "integer" },
      },
      required: ["via"],
    },
  },
  {
    name: "media_options",
    description:
      "List Sonarr/Radarr quality profiles, root folders, tags, and download clients. Optional Seerr status.",
    inputSchema: { type: "object" as const, properties: {} },
  },
  {
    name: "media_add",
    description:
      "Add a series (tvdbId) or movie (tmdbId) to Sonarr/Radarr. Defaults quality profile and root folder to first available.",
    inputSchema: {
      type: "object" as const,
      properties: {
        kind: { type: "string", enum: ["series", "movie"] },
        tvdbId: { type: "integer" },
        tmdbId: { type: "integer" },
        qualityProfileId: { type: "integer" },
        rootFolderPath: { type: "string" },
        monitored: { type: "boolean" },
        searchNow: { type: "boolean" },
        seasons: { type: "array", items: { type: "integer" } },
        tags: { type: "array", items: { type: "integer" } },
        seasonFolder: { type: "boolean" },
        minimumAvailability: { type: "string" },
      },
      required: ["kind"],
    },
  },
  {
    name: "release_grab",
    description:
      "Send a chosen release to download via Sonarr, Radarr, or Prowlarr (guid + indexerId).",
    inputSchema: {
      type: "object" as const,
      properties: {
        via: { type: "string", enum: ["sonarr", "radarr", "prowlarr"] },
        guid: { type: "string" },
        indexerId: { type: "integer" },
      },
      required: ["via", "guid", "indexerId"],
    },
  },
  {
    name: "queue_status",
    description:
      "Show Sonarr/Radarr download queue and qBittorrent torrents (progress, speeds, ETA). Optional title filter.",
    inputSchema: {
      type: "object" as const,
      properties: {
        filter: { type: "string" },
        source: { type: "string", enum: ["all", "sonarr", "radarr", "qbit"] },
      },
    },
  },
  {
    name: "torrent_pause",
    description:
      "Pause (stop) one or more qBittorrent torrents. Pass hashes from queue_status (source: qbit), " +
      "or all:true to pause every torrent. Uses WebUI API stop (5.x) with pause fallback (4.x). " +
      "Returns updated hash/name/state (e.g. stoppedDL).",
    inputSchema: {
      type: "object" as const,
      properties: {
        hashes: {
          type: "array",
          items: { type: "string" },
          description: "Torrent hashes (from queue_status). Mutually exclusive with all.",
        },
        all: {
          type: "boolean",
          description: "If true, pause every torrent. Mutually exclusive with hashes.",
        },
      },
    },
  },
  {
    name: "torrent_resume",
    description:
      "Resume (start) one or more qBittorrent torrents. Pass hashes from queue_status (source: qbit), " +
      "or all:true to resume every torrent. Uses WebUI API start (5.x) with resume fallback (4.x). " +
      "Returns updated hash/name/state (e.g. queuedDL).",
    inputSchema: {
      type: "object" as const,
      properties: {
        hashes: {
          type: "array",
          items: { type: "string" },
          description: "Torrent hashes (from queue_status). Mutually exclusive with all.",
        },
        all: {
          type: "boolean",
          description: "If true, resume every torrent. Mutually exclusive with hashes.",
        },
      },
    },
  },
  {
    name: "manual_import",
    description:
      "Sonarr/Radarr manual import: mode=list candidates (downloadId|folder) or mode=import (POST ManualImport files).",
    inputSchema: {
      type: "object" as const,
      properties: {
        via: { type: "string", enum: ["sonarr", "radarr"] },
        mode: { type: "string", enum: ["list", "import"] },
        downloadId: { type: "string" },
        folder: { type: "string" },
        files: { type: "array" },
      },
      required: ["via", "mode"],
    },
  },
  {
    name: "media_delete",
    description:
      "DESTRUCTIVE: delete a queue item, qBittorrent torrent, or library series/movie. " +
      "Requires confirm:true; without it returns a preview and does nothing. deleteFiles defaults false.",
    inputSchema: {
      type: "object" as const,
      properties: {
        target: { type: "string", enum: ["queue", "torrent", "series", "movie"] },
        id: { type: ["string", "number"] },
        via: { type: "string", enum: ["sonarr", "radarr"] },
        deleteFiles: { type: "boolean" },
        confirm: { type: "boolean" },
      },
      required: ["target", "id"],
    },
  },
];

function jsonResult(payload: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(payload) }] };
}

async function runTool<T>(name: string, fn: () => Promise<T>) {
  return withToolTelemetry(name, async () => {
    try {
      const data = await fn();
      return jsonResult({ ok: true, data });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return jsonResult({ ok: false, error: message });
    }
  });
}

async function main() {
  startTelemetry();

  const server = new Server(
    { name: "media", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: toolDefinitions,
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: rawArgs } = request.params;
    const args = (rawArgs ?? {}) as Record<string, unknown>;

    try {
      switch (name) {
        case "media_lookup": {
          const parsed = z
            .object({
              query: z.string().min(1),
              kind: z.enum(["series", "movie", "auto"]).optional(),
            })
            .strict()
            .safeParse(args);
          if (!parsed.success) return jsonResult({ ok: false, error: parsed.error.message });
          return runTool("media_lookup", () => mediaLookup(parsed.data));
        }
        case "media_library": {
          const parsed = z
            .object({
              query: z.string().optional(),
              kind: z.enum(["series", "movie", "all"]).optional(),
            })
            .strict()
            .safeParse(args);
          if (!parsed.success) return jsonResult({ ok: false, error: parsed.error.message });
          return runTool("media_library", () => mediaLibrary(parsed.data));
        }
        case "release_search": {
          const parsed = z
            .object({
              query: z.string().min(1),
              type: z.enum(["search", "tvsearch", "movie"]).optional(),
              categories: z.array(z.number().int()).optional(),
              indexerIds: z.array(z.number().int()).optional(),
              limit: z.number().int().min(1).max(100).optional(),
              minSizeGb: z.number().optional(),
              maxSizeGb: z.number().optional(),
              minSeeders: z.number().int().optional(),
              quality: z.string().optional(),
              language: z.string().optional(),
              sortBy: z.enum(["seeders", "size"]).optional(),
            })
            .strict()
            .safeParse(args);
          if (!parsed.success) return jsonResult({ ok: false, error: parsed.error.message });
          return runTool("release_search", () => releaseSearch(parsed.data));
        }
        case "arr_release_search": {
          const parsed = z
            .object({
              via: z.enum(["sonarr", "radarr"]),
              episodeId: z.number().int().optional(),
              seriesId: z.number().int().optional(),
              seasonNumber: z.number().int().optional(),
              movieId: z.number().int().optional(),
            })
            .strict()
            .safeParse(args);
          if (!parsed.success) return jsonResult({ ok: false, error: parsed.error.message });
          return runTool("arr_release_search", () => arrReleaseSearch(parsed.data));
        }
        case "media_options":
          return runTool("media_options", () => mediaOptions());
        case "media_add": {
          const parsed = z
            .object({
              kind: z.enum(["series", "movie"]),
              tvdbId: z.number().int().optional(),
              tmdbId: z.number().int().optional(),
              qualityProfileId: z.number().int().optional(),
              rootFolderPath: z.string().optional(),
              monitored: z.boolean().optional(),
              searchNow: z.boolean().optional(),
              seasons: z.array(z.number().int()).optional(),
              tags: z.array(z.number().int()).optional(),
              seasonFolder: z.boolean().optional(),
              minimumAvailability: z.string().optional(),
            })
            .strict()
            .safeParse(args);
          if (!parsed.success) return jsonResult({ ok: false, error: parsed.error.message });
          return runTool("media_add", () => mediaAdd(parsed.data));
        }
        case "release_grab": {
          const parsed = z
            .object({
              via: z.enum(["sonarr", "radarr", "prowlarr"]),
              guid: z.string().min(1),
              indexerId: z.number().int(),
            })
            .strict()
            .safeParse(args);
          if (!parsed.success) return jsonResult({ ok: false, error: parsed.error.message });
          return runTool("release_grab", () => releaseGrab(parsed.data));
        }
        case "queue_status": {
          const parsed = z
            .object({
              filter: z.string().optional(),
              source: z.enum(["all", "sonarr", "radarr", "qbit"]).optional(),
            })
            .strict()
            .safeParse(args);
          if (!parsed.success) return jsonResult({ ok: false, error: parsed.error.message });
          return runTool("queue_status", () => queueStatus(parsed.data));
        }
        case "torrent_pause": {
          const parsed = z
            .object({
              hashes: z.array(z.string().min(1)).min(1).optional(),
              all: z.literal(true).optional(),
            })
            .strict()
            .refine(
              (v) => (v.all === true) !== Boolean(v.hashes?.length),
              { message: "Provide either hashes or all: true" },
            )
            .safeParse(args);
          if (!parsed.success) return jsonResult({ ok: false, error: parsed.error.message });
          return runTool("torrent_pause", () => torrentPause(parsed.data));
        }
        case "torrent_resume": {
          const parsed = z
            .object({
              hashes: z.array(z.string().min(1)).min(1).optional(),
              all: z.literal(true).optional(),
            })
            .strict()
            .refine(
              (v) => (v.all === true) !== Boolean(v.hashes?.length),
              { message: "Provide either hashes or all: true" },
            )
            .safeParse(args);
          if (!parsed.success) return jsonResult({ ok: false, error: parsed.error.message });
          return runTool("torrent_resume", () => torrentResume(parsed.data));
        }
        case "manual_import": {
          const parsed = z
            .object({
              via: z.enum(["sonarr", "radarr"]),
              mode: z.enum(["list", "import"]),
              downloadId: z.string().optional(),
              folder: z.string().optional(),
              files: z.array(z.unknown()).optional(),
            })
            .strict()
            .safeParse(args);
          if (!parsed.success) return jsonResult({ ok: false, error: parsed.error.message });
          return runTool("manual_import", () => manualImport(parsed.data));
        }
        case "media_delete": {
          const parsed = z
            .object({
              target: z.enum(["queue", "torrent", "series", "movie"]),
              id: z.union([z.string(), z.number()]),
              via: z.enum(["sonarr", "radarr"]).optional(),
              deleteFiles: z.boolean().optional(),
              confirm: z.boolean().optional(),
            })
            .strict()
            .safeParse(args);
          if (!parsed.success) return jsonResult({ ok: false, error: parsed.error.message });
          return runTool("media_delete", () => mediaDelete(parsed.data));
        }
        default:
          return jsonResult({ ok: false, error: `Unknown tool: ${name}` });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return jsonResult({ ok: false, error: message });
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);

  process.on("SIGINT", async () => {
    await shutdownTelemetry();
    process.exit(0);
  });

  process.on("SIGTERM", async () => {
    await shutdownTelemetry();
    process.exit(0);
  });
}

main().catch(async (err) => {
  console.error("Fatal error:", err);
  await shutdownTelemetry();
  process.exit(1);
});
