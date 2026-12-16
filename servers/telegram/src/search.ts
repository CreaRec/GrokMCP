import { getConfig, type TelegramSearchConfig } from "./config.js";

export type LinkKind = "message" | "chat" | "none";

export interface SearchArgs {
  query: string;
  chat_ids?: Array<string | number>;
  from?: string;
  to?: string;
  limit?: number;
}

export interface PresentedMessage {
  id: number;
  date: string | null;
  sender: string | null;
  message_link: string | null;
  chat_link: string | null;
  link_kind: LinkKind;
  /** True when this message has a downloadable photo (from tg-search). */
  has_photo: boolean;
  /** Upstream media type when provided (e.g. "photo"); null if absent. */
  media_type: string | null;
}

export interface PresentedHit {
  chat_id: string;
  chat_title: string | null;
  chat_type: string | null;
  ts_start: string | null;
  ts_end: string | null;
  senders: string[];
  snippet: string | null;
  messages: PresentedMessage[];
  /**
   * Nearby photo message ids in the same chat (from tg-search).
   * Use with telegram_get_photo + this hit's chat_id.
   */
  nearby_photo_message_ids: number[];
}

export interface SearchResult {
  took_ms: number;
  embed_ms?: number;
  hits: PresentedHit[];
}

export function linkKind(messageLink: string | null | undefined, chatLink: string | null | undefined): LinkKind {
  if (typeof messageLink === "string" && messageLink.startsWith("https://t.me/")) return "message";
  if (typeof chatLink === "string" && chatLink.startsWith("https://t.me/")) return "chat";
  return "none";
}

export function normalizeChatIds(raw: Array<string | number> | undefined): string[] | undefined {
  if (!raw?.length) return undefined;
  return raw.map((id) => String(id).trim()).filter(Boolean);
}

interface UpstreamMessage {
  id?: number;
  date?: string | null;
  sender?: string | null;
  message_link?: string | null;
  chat_link?: string | null;
  has_photo?: boolean;
  media_type?: string | null;
  /** Alternate marker some APIs may use instead of has_photo. */
  photo?: boolean;
}

interface UpstreamHit {
  chat_id?: string | number;
  chat_title?: string | null;
  chat_type?: string | null;
  ts_start?: string | null;
  ts_end?: string | null;
  senders?: string[];
  snippet?: string;
  messages?: UpstreamMessage[];
  nearby_photo_message_ids?: Array<number | string>;
  nearby_photo_ids?: Array<number | string>;
}

interface UpstreamResponse {
  took_ms?: number;
  embed_ms?: number;
  hits?: UpstreamHit[];
  error?: string;
}

function asPhotoFlag(m: UpstreamMessage): boolean {
  if (typeof m.has_photo === "boolean") return m.has_photo;
  if (typeof m.photo === "boolean") return m.photo;
  const media = typeof m.media_type === "string" ? m.media_type.trim().toLowerCase() : "";
  return media === "photo" || media === "image";
}

function normalizeIdList(raw: Array<number | string> | undefined): number[] {
  if (!raw?.length) return [];
  const out: number[] = [];
  for (const item of raw) {
    const n = typeof item === "number" ? item : Number.parseInt(String(item).trim(), 10);
    if (Number.isFinite(n) && Number.isInteger(n) && n > 0) out.push(n);
  }
  return out;
}

export function presentHit(hit: UpstreamHit): PresentedHit {
  const messages: PresentedMessage[] = (hit.messages ?? []).map((m) => {
    const message_link = m.message_link ?? null;
    const chat_link = m.chat_link ?? null;
    const media_type =
      typeof m.media_type === "string" && m.media_type.trim() ? m.media_type.trim() : null;
    return {
      id: Number(m.id),
      date: m.date ?? null,
      sender: m.sender ?? null,
      message_link,
      chat_link,
      link_kind: linkKind(message_link, chat_link),
      has_photo: asPhotoFlag(m),
      media_type,
    };
  });
  return {
    chat_id: String(hit.chat_id ?? ""),
    chat_title: hit.chat_title ?? null,
    chat_type: hit.chat_type ?? null,
    ts_start: hit.ts_start ?? null,
    ts_end: hit.ts_end ?? null,
    senders: hit.senders ?? [],
    snippet: hit.snippet ?? null,
    messages,
    nearby_photo_message_ids: normalizeIdList(
      hit.nearby_photo_message_ids ?? hit.nearby_photo_ids,
    ),
  };
}

export async function telegramSearch(
  args: SearchArgs,
  options: { config?: TelegramSearchConfig; fetchImpl?: typeof fetch } = {},
): Promise<SearchResult> {
  const query = args.query.trim();
  if (!query) throw new Error("query is required");
  if (query.length > 2000) throw new Error("query is too long");

  const config = options.config ?? getConfig();
  const fetchImpl = options.fetchImpl ?? fetch;
  const limit = args.limit ?? 10;
  const body: Record<string, unknown> = { query, limit };
  const chatIds = normalizeChatIds(args.chat_ids);
  if (chatIds) body.chat_ids = chatIds;
  if (args.from) body.from = args.from;
  if (args.to) body.to = args.to;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  let response: Response;
  try {
    response = await fetchImpl(`${config.apiUrl}/search`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      const timeout = new Error(`tg-search API timed out after ${config.timeoutMs}ms`);
      timeout.name = "TimeoutError";
      throw timeout;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

  const text = await response.text();
  let parsed: UpstreamResponse;
  try {
    parsed = text ? (JSON.parse(text) as UpstreamResponse) : {};
  } catch {
    throw new Error("tg-search API returned invalid JSON");
  }

  if (!response.ok) {
    const msg = typeof parsed.error === "string" && parsed.error ? parsed.error : `HTTP ${response.status}`;
    throw new Error(`tg-search API error: ${msg}`);
  }

  return {
    took_ms: parsed.took_ms ?? 0,
    embed_ms: parsed.embed_ms,
    hits: (parsed.hits ?? []).map(presentHit),
  };
}
