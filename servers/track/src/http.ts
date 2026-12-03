#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { getConfig } from "./config.js";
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
import { runTrackTool } from "./tools.js";

function createServer() {
  const server = new McpServer(
    { name: "track", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  server.registerTool(
    "track",
    {
      description:
        "Track one or more packages by tracking number. " +
        "Carrier (fedex|ups|usps) is optional — when omitted, the number format is auto-detected. " +
        "Ambiguous numbers try configured providers in order or return candidate carriers. " +
        "Returns a unified shipment model (status, locations, ETA/deliveredAt, events).",
      inputSchema: {
        trackingNumbers: z
          .union([z.string().min(1), z.array(z.string().min(1)).min(1)])
          .optional()
          .describe("One tracking number or an array of numbers."),
        trackingNumber: z
          .union([z.string().min(1), z.array(z.string().min(1)).min(1)])
          .optional()
          .describe("Alias for trackingNumbers."),
        carrier: z
          .enum(["fedex", "ups", "usps"])
          .optional()
          .describe("Optional carrier override. When omitted, detect from number format."),
      },
    },
    async (args) => {
      return withToolTelemetry("track", async () => {
        if (args.trackingNumbers === undefined && args.trackingNumber === undefined) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: false,
                  error: "Provide trackingNumbers (or trackingNumber)",
                }),
              },
            ],
          };
        }
        const result = await runTrackTool(args);
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
        };
      });
    },
  );

  return server;
}

async function main() {
  startTelemetry();

  const config = getConfig();
  const PORT = config.port;
  const HOST = config.host;

  const app = createMcpExpressApp({ host: HOST });
  const transports: Map<string, StreamableHTTPServerTransport> = new Map();

  app.get("/health", (_req: Request, res: Response) => {
    res.json({ status: "ok", service: "track-mcp", version: "0.1.0" });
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
    console.error(`Track MCP server listening on http://${HOST}:${PORT}`);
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
