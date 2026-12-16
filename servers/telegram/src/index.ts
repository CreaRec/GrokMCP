#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  PhotoApiError,
  photoSuccessMetadata,
  photoToolErrorPayload,
  telegramGetPhoto,
} from "./photo.js";
import { telegramSearch } from "./search.js";
import {
  startTelemetry,
  shutdownTelemetry,
  withToolTelemetry,
  type McpContentBlock,
} from "./telemetry.js";

const toolDefinitions = [
  {
    name: "telegram_search",
    description:
      "Search the owner's Telegram archive (local tg-search index). " +
      "Returns matching fragments with chat title, type, dates, senders, a snippet, " +
      "Telegram links (message deep link, chat link, or date only), per-message photo markers " +
      "(has_photo / media_type), and nearby[] neighbors (id, has_photo, relation before|after). " +
      "Search stays text-only; use telegram_get_photo with chat_id + message_id to view a photo. " +
      "No LLM / ask: this is search-only and does not send the archive off the server.",
    inputSchema: {
      type: "object" as const,
      properties: {
        query: { type: "string", description: "Search query over the owner's Telegram archive" },
        chat_ids: {
          type: "array",
          items: { type: ["string", "number"] },
          description: "Optional chat id filter",
        },
        from: { type: "string", description: "Inclusive start date (YYYY-MM-DD or ISO)" },
        to: { type: "string", description: "Inclusive end date (YYYY-MM-DD or ISO)" },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Max hits (1-50, default 10)" },
      },
      required: ["query"],
    },
  },
  {
    name: "telegram_get_photo",
    description:
        "Download one Telegram photo from the owner's archive by chat_id and message_id " +
        "(from telegram_search messages[].has_photo or nearby[] entries with has_photo). " +
        "Returns the image as MCP image content plus metadata including cached true|false " +
        "(whether tg-search served it from disk cache). " +
        "If nightly Telegram sync is running and the photo is not cached, returns " +
        "error sync_in_progress with retry_after (seconds) — retry later; cache hits still work. " +
        "Does not write the image to disk.",
    inputSchema: {
      type: "object" as const,
      properties: {
        chat_id: {
          type: ["string", "number"],
          description: "Telegram chat id (from telegram_search hit.chat_id)",
        },
        message_id: {
          type: ["integer", "string"],
          description: "Telegram message id that contains the photo",
        },
      },
      required: ["chat_id", "message_id"],
    },
  },
];

const searchArgsSchema = z
  .object({
    query: z.string().min(1),
    chat_ids: z.array(z.union([z.string(), z.number()])).optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    limit: z.number().int().min(1).max(50).optional(),
  })
  .strict();

const photoArgsSchema = z
  .object({
    chat_id: z.union([z.string(), z.number()]),
    message_id: z.union([z.number().int().positive(), z.string().min(1)]),
  })
  .strict();

function jsonResult(payload: unknown, extra: McpContentBlock[] = []) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload) }, ...extra],
  };
}

function toolError(message: string) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify({ ok: false, error: message }) }],
    isError: true as const,
  };
}

async function main() {
  startTelemetry();

  const server = new Server(
    { name: "telegram", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: toolDefinitions,
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    try {
      if (name === "telegram_search") {
        return withToolTelemetry("telegram_search", async () => {
          const parsed = searchArgsSchema.safeParse(args ?? {});
          if (!parsed.success) {
            return toolError(parsed.error.message);
          }
          try {
            const data = await telegramSearch(parsed.data);
            return jsonResult({ ok: true, data });
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return toolError(message);
          }
        });
      }

      if (name === "telegram_get_photo") {
        return withToolTelemetry("telegram_get_photo", async () => {
          const parsed = photoArgsSchema.safeParse(args ?? {});
          if (!parsed.success) {
            return toolError(parsed.error.message);
          }
          try {
            const photo = await telegramGetPhoto(parsed.data);
            return jsonResult(photoSuccessMetadata(photo), [
              { type: "image", data: photo.data, mimeType: photo.mimeType },
            ]);
          } catch (err) {
            if (err instanceof PhotoApiError) {
              return {
                content: [
                  { type: "text" as const, text: JSON.stringify(photoToolErrorPayload(err)) },
                ],
                isError: true as const,
              };
            }
            const message = err instanceof Error ? err.message : String(err);
            return toolError(message);
          }
        });
      }

      return toolError(`Unknown tool: ${name}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return toolError(message);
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
