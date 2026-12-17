#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  BAD_REQUEST_SESSION_MESSAGE,
  resolveMcpSessionAction,
  SESSION_NOT_FOUND_MESSAGE,
} from "./session.js";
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
  torrentAdd,
  torrentFilePriority,
  torrentFiles,
  torrentPause,
  torrentRecheck,
  torrentResume,
  torrentSetCategory,
} from "./tools.js";

function jsonResult(payload: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(payload) }] };
}

async function runTool<T>(
  name: string,
  fn: () => Promise<T>,
): Promise<ReturnType<typeof jsonResult>> {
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

function createServer() {
  const server = new McpServer(
    { name: "media", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  server.registerTool(
    "media_lookup",
    {
      description:
        "Lookup series/movies via Sonarr and/or Radarr. Returns title, year, ids, short overview, " +
        "seasons count, and whether already in library.",
      inputSchema: {
        query: z.string().min(1).describe("Search query"),
        kind: z
          .enum(["series", "movie", "auto"])
          .optional()
          .describe("Lookup kind (default auto = both)"),
      },
    },
    async (args) => runTool("media_lookup", () => mediaLookup(args)),
  );

  server.registerTool(
    "media_library",
    {
      description:
        "List or find items already in Sonarr/Radarr by title, with monitored state and file/episode stats.",
      inputSchema: {
        query: z.string().optional().describe("Optional title substring filter"),
        kind: z
          .enum(["series", "movie", "all"])
          .optional()
          .describe("Library kind (default all)"),
      },
    },
    async (args) => runTool("media_library", () => mediaLibrary(args)),
  );

  server.registerTool(
    "release_search",
    {
      description:
        "Search indexers via Prowlarr. Supports size/seeder/quality/language filters; sorts by seeders by default.",
      inputSchema: {
        query: z.string().min(1).describe("Search query"),
        type: z.enum(["search", "tvsearch", "movie"]).optional(),
        categories: z.array(z.number().int()).optional(),
        indexerIds: z.array(z.number().int()).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        minSizeGb: z.number().optional(),
        maxSizeGb: z.number().optional(),
        minSeeders: z.number().int().optional(),
        quality: z.string().optional().describe("Resolution/quality substring e.g. 2160p"),
        language: z.string().optional().describe("Language/voice substring e.g. Рус, LostFilm"),
        sortBy: z.enum(["seeders", "size"]).optional(),
      },
    },
    async (args) => runTool("release_search", () => releaseSearch(args)),
  );

  server.registerTool(
    "arr_release_search",
    {
      description:
        "Interactive Sonarr/Radarr release search (GET /release). Returns guid, indexerId, quality, rejections.",
      inputSchema: {
        via: z.enum(["sonarr", "radarr"]),
        episodeId: z.number().int().optional(),
        seriesId: z.number().int().optional(),
        seasonNumber: z.number().int().optional(),
        movieId: z.number().int().optional(),
      },
    },
    async (args) => runTool("arr_release_search", () => arrReleaseSearch(args)),
  );

  server.registerTool(
    "media_options",
    {
      description:
        "List Sonarr/Radarr quality profiles, root folders, tags, and download clients. Optional Seerr status.",
      inputSchema: {},
    },
    async () => runTool("media_options", () => mediaOptions()),
  );

  server.registerTool(
    "media_add",
    {
      description:
        "Add a series (tvdbId) or movie (tmdbId) to Sonarr/Radarr. Defaults quality profile and root folder to first available.",
      inputSchema: {
        kind: z.enum(["series", "movie"]),
        tvdbId: z.number().int().optional(),
        tmdbId: z.number().int().optional(),
        qualityProfileId: z.number().int().optional(),
        rootFolderPath: z.string().optional(),
        monitored: z.boolean().optional(),
        searchNow: z.boolean().optional(),
        seasons: z.array(z.number().int()).optional().describe("Series season numbers to monitor"),
        tags: z.array(z.number().int()).optional(),
        seasonFolder: z.boolean().optional(),
        minimumAvailability: z.string().optional(),
      },
    },
    async (args) => runTool("media_add", () => mediaAdd(args)),
  );

  server.registerTool(
    "release_grab",
    {
      description:
        "Send a chosen release to download via Sonarr, Radarr, or Prowlarr (guid + indexerId).",
      inputSchema: {
        via: z.enum(["sonarr", "radarr", "prowlarr"]),
        guid: z.string().min(1),
        indexerId: z.number().int(),
      },
    },
    async (args) => runTool("release_grab", () => releaseGrab(args)),
  );

  server.registerTool(
    "queue_status",
    {
      description:
        "Show Sonarr/Radarr download queue and qBittorrent torrents (progress, speeds, ETA). Optional title filter.",
      inputSchema: {
        filter: z.string().optional().describe("Title/name substring filter"),
        source: z.enum(["all", "sonarr", "radarr", "qbit"]).optional(),
      },
    },
    async (args) => runTool("queue_status", () => queueStatus(args)),
  );

  const torrentHashesSchema = {
    hashes: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe("Torrent hashes from queue_status. Mutually exclusive with all."),
    all: z
      .literal(true)
      .optional()
      .describe("If true, apply to every torrent. Mutually exclusive with hashes."),
  };

  server.registerTool(
    "torrent_pause",
    {
      description:
        "Pause (stop) one or more qBittorrent torrents. Pass hashes from queue_status (source: qbit), " +
        "or all:true to pause every torrent. Uses WebUI API stop (5.x) with pause fallback (4.x). " +
        "Returns updated hash/name/state (e.g. stoppedDL).",
      inputSchema: torrentHashesSchema,
    },
    async (args) => {
      if ((args.all === true) === Boolean(args.hashes?.length)) {
        return jsonResult({
          ok: false,
          error: "Provide either hashes or all: true",
        });
      }
      return runTool("torrent_pause", () => torrentPause(args));
    },
  );

  server.registerTool(
    "torrent_resume",
    {
      description:
        "Resume (start) one or more qBittorrent torrents. Pass hashes from queue_status (source: qbit), " +
        "or all:true to resume every torrent. Uses WebUI API start (5.x) with resume fallback (4.x). " +
        "Returns updated hash/name/state (e.g. queuedDL).",
      inputSchema: torrentHashesSchema,
    },
    async (args) => {
      if ((args.all === true) === Boolean(args.hashes?.length)) {
        return jsonResult({
          ok: false,
          error: "Provide either hashes or all: true",
        });
      }
      return runTool("torrent_resume", () => torrentResume(args));
    },
  );

  server.registerTool(
    "torrent_add",
    {
      description:
        "Add a torrent to qBittorrent via magnet/http(s) .torrent URLs and/or base64-encoded .torrent bytes. " +
        "Optional category (e.g. radarr/sonarr), savepath, and paused. On qBittorrent 5.x the WebUI field is " +
        "`stopped` (tool arg `paused` maps to stopped+paused). Use queue_status (source: qbit) for hashes afterward.",
      inputSchema: {
        urls: z
          .union([z.string(), z.array(z.string())])
          .optional()
          .describe("Magnet link(s) or http/https .torrent URL(s)"),
        torrentBase64: z
          .string()
          .optional()
          .describe("Base64-encoded .torrent file bytes"),
        filename: z
          .string()
          .optional()
          .describe('Filename for torrentBase64 upload (default "upload.torrent")'),
        category: z.string().optional().describe("Torrent category (e.g. radarr, sonarr)"),
        savepath: z.string().optional().describe("Download save path"),
        paused: z
          .boolean()
          .optional()
          .describe("If true, add stopped/paused (qBittorrent 5.x uses stopped=true/false)"),
      },
    },
    async (args) => {
      const hasUrls = Array.isArray(args.urls)
        ? args.urls.some((u) => u.trim())
        : Boolean(args.urls?.trim());
      if (!hasUrls && !args.torrentBase64) {
        return jsonResult({
          ok: false,
          error: "Provide urls and/or torrentBase64",
        });
      }
      return runTool("torrent_add", () => torrentAdd(args));
    },
  );

  server.registerTool(
    "torrent_files",
    {
      description:
        "List files inside a qBittorrent torrent (index, name, size, progress, priority). " +
        "Pass hash from queue_status (source: qbit).",
      inputSchema: {
        hash: z.string().min(1).describe("Torrent hash from queue_status"),
      },
    },
    async (args) => runTool("torrent_files", () => torrentFiles(args)),
  );

  server.registerTool(
    "torrent_file_priority",
    {
      description:
        "Set download priority for selected files in a torrent (skip/normal/high/max or 0/1/6/7). " +
        "Pass hash from queue_status and fileIds from torrent_files. Re-reads and returns updated file entries.",
      inputSchema: {
        hash: z.string().min(1).describe("Torrent hash from queue_status"),
        fileIds: z
          .array(z.number().int().min(0))
          .min(1)
          .describe("File indexes from torrent_files"),
        priority: z
          .union([
            z.enum(["skip", "normal", "high", "max"]),
            z.literal(0),
            z.literal(1),
            z.literal(6),
            z.literal(7),
          ])
          .describe("Priority label or numeric code (0=skip, 1=normal, 6=high, 7=max)"),
      },
    },
    async (args) => runTool("torrent_file_priority", () => torrentFilePriority(args)),
  );

  server.registerTool(
    "torrent_set_category",
    {
      description:
        "Set or clear qBittorrent torrent category. Pass hashes from queue_status (source: qbit), " +
        "or all:true. Empty string category clears the category. Returns updated hash/name/state/category.",
      inputSchema: {
        ...torrentHashesSchema,
        category: z
          .string()
          .describe('Category name; empty string "" clears category'),
      },
    },
    async (args) => {
      if ((args.all === true) === Boolean(args.hashes?.length)) {
        return jsonResult({
          ok: false,
          error: "Provide either hashes or all: true",
        });
      }
      return runTool("torrent_set_category", () => torrentSetCategory(args));
    },
  );

  server.registerTool(
    "torrent_recheck",
    {
      description:
        "Recheck one or more qBittorrent torrents. Pass hashes from queue_status (source: qbit), " +
        "or all:true. Returns updated hash/name/state.",
      inputSchema: torrentHashesSchema,
    },
    async (args) => {
      if ((args.all === true) === Boolean(args.hashes?.length)) {
        return jsonResult({
          ok: false,
          error: "Provide either hashes or all: true",
        });
      }
      return runTool("torrent_recheck", () => torrentRecheck(args));
    },
  );

  server.registerTool(
    "manual_import",
    {
      description:
        "Sonarr/Radarr manual import: mode=list candidates (downloadId|folder) or mode=import (POST ManualImport files).",
      inputSchema: {
        via: z.enum(["sonarr", "radarr"]),
        mode: z.enum(["list", "import"]),
        downloadId: z.string().optional(),
        folder: z.string().optional(),
        files: z.array(z.unknown()).optional(),
      },
    },
    async (args) => runTool("manual_import", () => manualImport(args)),
  );

  server.registerTool(
    "media_delete",
    {
      description:
        "DESTRUCTIVE: delete a queue item, qBittorrent torrent, or library series/movie. " +
        "Requires confirm:true; without it returns a preview and does nothing. deleteFiles defaults false.",
      inputSchema: {
        target: z.enum(["queue", "torrent", "series", "movie"]),
        id: z.union([z.string(), z.number()]),
        via: z.enum(["sonarr", "radarr"]).optional(),
        deleteFiles: z.boolean().optional(),
        confirm: z.boolean().optional(),
      },
    },
    async (args) => runTool("media_delete", () => mediaDelete(args)),
  );

  return server;
}

async function main() {
  startTelemetry();

  const PORT = parseInt(process.env.PORT ?? "8801", 10);
  const HOST = process.env.HOST ?? "0.0.0.0";

  const app = createMcpExpressApp({ host: HOST });
  const transports: Map<string, StreamableHTTPServerTransport> = new Map();

  app.get("/health", (_req: Request, res: Response) => {
    res.json({ status: "ok", service: "media-mcp", version: "0.1.0" });
  });

  app.post("/mcp", async (req: Request, res: Response) => {
    try {
      const sessionId = req.headers["mcp-session-id"] as string | undefined;
      const action = resolveMcpSessionAction({
        sessionId,
        hasTransport: Boolean(sessionId && transports.has(sessionId)),
        isInitialize: isInitializeRequest(req.body),
      });

      if (action.type === "reuse") {
        await transports.get(sessionId!)!.handleRequest(req, res, req.body);
        return;
      }

      if (action.type === "initialize") {
        if (sessionId) {
          delete req.headers["mcp-session-id"];
        }
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (id) => {
            transports.set(id, transport);
          },
        });
        const server = createServer();
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
        return;
      }

      if (action.type === "session_not_found") {
        res.status(404).json({
          jsonrpc: "2.0",
          error: { code: -32001, message: SESSION_NOT_FOUND_MESSAGE },
          id: null,
        });
        return;
      }

      res.status(400).json({
        jsonrpc: "2.0",
        error: { code: -32000, message: BAD_REQUEST_SESSION_MESSAGE },
        id: null,
      });
    } catch (error) {
      console.error("Error handling MCP request:", error);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        });
      }
    }
  });

  app.get("/mcp", (_req: Request, res: Response) => {
    res.status(405).set("Allow", "POST").send("Method Not Allowed");
  });

  app.listen(PORT, HOST, () => {
    console.error(`Media MCP server listening on http://${HOST}:${PORT}`);
    console.error(`MCP endpoint: http://${HOST}:${PORT}/mcp`);
    console.error(`Health check: http://${HOST}:${PORT}/health`);
  });

  process.on("SIGINT", async () => {
    console.error("Shutting down...");
    await shutdownTelemetry();
    process.exit(0);
  });

  process.on("SIGTERM", async () => {
    console.error("Shutting down...");
    await shutdownTelemetry();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
