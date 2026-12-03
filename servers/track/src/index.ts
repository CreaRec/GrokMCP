#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
  startTelemetry,
  shutdownTelemetry,
  withToolTelemetry,
} from "./telemetry.js";
import { runTrackTool, trackArgsSchema } from "./tools.js";

const toolDefinitions = [
  {
    name: "track",
    description:
      "Track one or more packages by tracking number. " +
      "Carrier (fedex|ups|usps) is optional — when omitted, the number format is auto-detected. " +
      "Ambiguous numbers try configured providers in order or return candidate carriers. " +
      "Returns a unified shipment model (status, locations, ETA/deliveredAt, events).",
    inputSchema: {
      type: "object" as const,
      properties: {
        trackingNumbers: {
          oneOf: [
            { type: "string", minLength: 1 },
            { type: "array", items: { type: "string", minLength: 1 }, minItems: 1 },
          ],
          description: "One tracking number or an array of numbers.",
        },
        trackingNumber: {
          oneOf: [
            { type: "string", minLength: 1 },
            { type: "array", items: { type: "string", minLength: 1 }, minItems: 1 },
          ],
          description: "Alias for trackingNumbers.",
        },
        carrier: {
          type: "string",
          enum: ["fedex", "ups", "usps"],
          description: "Optional carrier override. When omitted, detect from number format.",
        },
      },
    },
  },
];

async function main() {
  startTelemetry();

  const server = new Server(
    { name: "track", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: toolDefinitions,
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    try {
      if (name !== "track") {
        return {
          content: [
            { type: "text", text: JSON.stringify({ ok: false, error: `Unknown tool: ${name}` }) },
          ],
        };
      }

      return withToolTelemetry("track", async () => {
        const parsed = trackArgsSchema.safeParse(args ?? {});
        if (!parsed.success) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({ ok: false, error: parsed.error.message }),
              },
            ],
          };
        }

        const result = await runTrackTool(parsed.data);
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
        };
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        content: [{ type: "text", text: JSON.stringify({ ok: false, error: message }) }],
      };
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
