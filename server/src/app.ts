import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_MODEL,
  GroqError,
  MAX_MESSAGE_LENGTH,
  parseDebtWithGroq,
} from "./parse.js";
import {
  DEFAULT_TRANSCRIBE_MODEL,
  MAX_AUDIO_BYTES,
  normalizeAudioContentType,
  transcribeAudioWithGroq,
} from "./transcribe.js";
import {
  NoteInputError,
  NoteStoreError,
  createNoteStore,
  normalizeDebtId,
  normalizeNoteInput,
} from "./notes.js";

const MAX_BODY_BYTES = 8 * 1024;
const DEFAULT_DATA_FILE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "data",
  "notes.json",
);

export interface VouchServerOptions {
  /** Defaults to process.env. Tests can pass a fixed environment. */
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  /** Off-chain note JSON file. Defaults to VOUCH_DATA_FILE or server/data/notes.json. */
  dataFile?: string;
  /**
   * Disable the file-backed off-chain note routes. Defaults to true on
   * hosted serverless runtimes (Vercel/AWS Lambda), whose filesystems are not
   * persistent.
   */
  disableNotes?: boolean;
  /**
   * In-memory per-IP fixed-window limit for the AI routes. Defaults to
   * VOUCH_AI_RATE_LIMIT_MAX (20) requests per VOUCH_AI_RATE_LIMIT_WINDOW_MS
   * (60_000 ms). Set maxRequests to 0 to disable. Note: on serverless hosts
   * this only limits requests handled by the same warm instance.
   */
  rateLimit?: { maxRequests?: number; windowMs?: number };
}

function envPositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt((value ?? "").trim(), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function clientIp(req: IncomingMessage): string {
  const forwarded = req.headers["x-forwarded-for"];
  const forwardedRaw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const firstForwarded = forwardedRaw?.split(",")[0]?.trim();
  if (firstForwarded) return firstForwarded;
  const realIp = req.headers["x-real-ip"];
  const realRaw = Array.isArray(realIp) ? realIp[0] : realIp;
  if (realRaw?.trim()) return realRaw.trim();
  return req.socket.remoteAddress ?? "unknown";
}

export type VouchHandler = (
  req: IncomingMessage,
  res: ServerResponse,
) => Promise<void>;

class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
  }
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload).toString(),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  res.end(payload);
}

function sendError(
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
): void {
  sendJson(res, status, { error: { code, message } });
}

/** Vercel's Node runtime pre-parses some request bodies into req.body. */
function getParsedBody(req: IncomingMessage): unknown {
  try {
    return (req as IncomingMessage & { body?: unknown }).body;
  } catch {
    throw new HttpError(400, "bad_request", "Send valid JSON.");
  }
}

function parsedBodyText(req: IncomingMessage): string | null {
  const body = getParsedBody(req);
  if (body === undefined) return null;
  if (typeof body === "string") return body;
  if (Buffer.isBuffer(body)) return body.toString("utf8");
  if (body instanceof Uint8Array) return Buffer.from(body).toString("utf8");
  try {
    return JSON.stringify(body);
  } catch {
    throw new HttpError(400, "bad_request", "Could not read the request body.");
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  try {
    const parsed = parsedBodyText(req);
    if (parsed !== null) {
      if (Buffer.byteLength(parsed, "utf8") > MAX_BODY_BYTES) {
        return Promise.reject(
          new HttpError(
            413,
            "payload_too_large",
            "The request body is too large (limit 8 KiB).",
          ),
        );
      }
      return Promise.resolve(parsed);
    }
  } catch (error) {
    return Promise.reject(error);
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk: Buffer | string) => {
      const buffer = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      size += buffer.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        return;
      }
      chunks.push(buffer);
    });
    req.on("end", () => {
      if (tooLarge) {
        reject(
          new HttpError(
            413,
            "payload_too_large",
            "The request body is too large (limit 8 KiB).",
          ),
        );
        return;
      }
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", () => {
      reject(new HttpError(400, "bad_request", "Could not read the request body."));
    });
  });
}

function readBinaryBody(
  req: IncomingMessage,
  maxBytes: number,
  limitLabel: string,
): Promise<Buffer> {
  const parsed = getParsedBody(req);
  let parsedBuffer: Buffer | null = null;
  if (Buffer.isBuffer(parsed)) {
    parsedBuffer = parsed;
  } else if (parsed instanceof Uint8Array) {
    parsedBuffer = Buffer.from(parsed);
  } else if (parsed instanceof ArrayBuffer) {
    parsedBuffer = Buffer.from(parsed);
  } else if (typeof parsed === "string") {
    parsedBuffer = Buffer.from(parsed);
  }
  if (parsedBuffer !== null) {
    if (parsedBuffer.length > maxBytes) {
      return Promise.reject(
        new HttpError(
          413,
          "payload_too_large",
          `The request body is too large (limit ${limitLabel}).`,
        ),
      );
    }
    return Promise.resolve(parsedBuffer);
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk: Buffer | string) => {
      const buffer = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      size += buffer.length;
      if (size > maxBytes) {
        tooLarge = true;
        return;
      }
      chunks.push(buffer);
    });
    req.on("end", () => {
      if (tooLarge) {
        reject(
          new HttpError(
            413,
            "payload_too_large",
            `The request body is too large (limit ${limitLabel}).`,
          ),
        );
        return;
      }
      resolve(Buffer.concat(chunks));
    });
    req.on("error", () => {
      reject(new HttpError(400, "bad_request", "Could not read the request body."));
    });
  });
}

function parseJsonObject(text: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpError(400, "bad_request", "Send a JSON object with a message.");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new HttpError(400, "bad_request", "Send a JSON object with a message.");
  }
  return parsed as Record<string, unknown>;
}

function parseJsonValue(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "bad_request", "Send valid JSON.");
  }
}

function validateTimeZone(value: unknown): string {
  if (value === undefined || value === null || value === "") return "UTC";
  if (typeof value !== "string" || value.length > 64) {
    throw new HttpError(400, "bad_request", "timeZone must be an IANA timezone name.");
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return value;
  } catch {
    throw new HttpError(400, "bad_request", "timeZone must be an IANA timezone name.");
  }
}

/**
 * Request handler for the small API: Layer 3 AI entry and optional off-chain
 * item/name notes. It has no wallet keys, never signs and never moves money.
 * The AI route only parses text into a draft and never stores the message.
 * The Groq key is read from server-side env only.
 *
 * Exported separately from createVouchServer so it can also run as a Vercel
 * serverless function (api/[...path].ts) without changing local behavior.
 */
export function createVouchHandler(
  options: VouchServerOptions = {},
): VouchHandler {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const clock = options.now ?? (() => new Date());
  const apiKey = (env.GROQ_API_KEY ?? "").trim();
  const model = (env.GROQ_MODEL ?? "").trim() || DEFAULT_MODEL;
  const transcribeModel =
    (env.GROQ_TRANSCRIBE_MODEL ?? "").trim() || DEFAULT_TRANSCRIBE_MODEL;
  const dataFile =
    options.dataFile ??
    ((env.VOUCH_DATA_FILE ?? "").trim() || DEFAULT_DATA_FILE);
  const hostedRuntime = [
    "VERCEL",
    "VERCEL_ENV",
    "VERCEL_URL",
    "VERCEL_REGION",
    "NOW_REGION",
    "AWS_LAMBDA_FUNCTION_NAME",
  ].some((key) => (env[key] ?? "").trim().length > 0);
  const notesDisabled = options.disableNotes ?? hostedRuntime;
  const noteStore = notesDisabled
    ? null
    : createNoteStore({ dataFile, now: clock });
  const rateLimitMax =
    options.rateLimit?.maxRequests ??
    envPositiveInt(env.VOUCH_AI_RATE_LIMIT_MAX, 20);
  const rateLimitWindowMs =
    options.rateLimit?.windowMs ??
    envPositiveInt(env.VOUCH_AI_RATE_LIMIT_WINDOW_MS, 60_000);
  const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

  /** Returns false after sending a 429 when the caller is over the limit. */
  const enforceAiRateLimit = (
    req: IncomingMessage,
    res: ServerResponse,
  ): boolean => {
    if (rateLimitMax <= 0) return true;
    const key = clientIp(req);
    const nowMs = clock().getTime();
    let bucket = rateLimitBuckets.get(key);
    if (!bucket || bucket.resetAt <= nowMs) {
      bucket = { count: 0, resetAt: nowMs + rateLimitWindowMs };
      rateLimitBuckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > rateLimitMax) {
      const seconds = Math.max(
        1,
        Math.ceil((bucket.resetAt - nowMs) / 1000),
      );
      sendJson(
        res,
        429,
        {
          error: {
            code: "rate_limited",
            message: `Too many AI requests from this address. Wait ${seconds} seconds and try again, or fill in the form manually.`,
          },
        },
        { "Retry-After": String(seconds) },
      );
      return false;
    }
    if (rateLimitBuckets.size > 1000) {
      for (const [bucketKey, entry] of rateLimitBuckets) {
        if (entry.resetAt <= nowMs) rateLimitBuckets.delete(bucketKey);
      }
    }
    return true;
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;

    if (path === "/api/health") {
      if (req.method !== "GET") {
        sendJson(
          res,
          405,
          { error: { code: "method_not_allowed", message: "Use GET." } },
          { Allow: "GET" },
        );
        return;
      }
      sendJson(res, 200, {
        ok: true,
        service: "vouch-server",
        aiConfigured: apiKey.length > 0,
        notesAvailable: !notesDisabled,
        model,
      });
      return;
    }

    if (path === "/api/transcribe") {
      if (req.method !== "POST") {
        sendJson(
          res,
          405,
          { error: { code: "method_not_allowed", message: "Use POST." } },
          { Allow: "POST" },
        );
        return;
      }
      if (apiKey.length === 0) {
        sendError(
          res,
          503,
          "not_configured",
          "Voice transcription is not configured on the server. Add GROQ_API_KEY to server/.env and restart it, or type your message instead.",
        );
        return;
      }
      if (!enforceAiRateLimit(req, res)) return;

      const format = normalizeAudioContentType(req.headers["content-type"]);
      if (!format) {
        throw new HttpError(
          415,
          "unsupported_media_type",
          "Send the recording as raw audio (webm, ogg, mp4, m4a, mp3, wav or flac).",
        );
      }
      const audio = await readBinaryBody(req, MAX_AUDIO_BYTES, "2 MiB");
      if (audio.length === 0) {
        throw new HttpError(
          400,
          "bad_request",
          "The audio recording was empty. Record again or type your message.",
        );
      }

      const result = await transcribeAudioWithGroq({
        audio,
        format,
        apiKey,
        model: transcribeModel,
        fetchImpl,
      });
      sendJson(res, 200, result);
      return;
    }

    if (path === "/api/parse-debt") {
      if (req.method !== "POST") {
        sendJson(
          res,
          405,
          { error: { code: "method_not_allowed", message: "Use POST." } },
          { Allow: "POST" },
        );
        return;
      }
      if (apiKey.length === 0) {
        sendError(
          res,
          503,
          "not_configured",
          "AI entry is not configured on the server. Add GROQ_API_KEY to server/.env and restart it, or fill in the form manually.",
        );
        return;
      }
      if (!enforceAiRateLimit(req, res)) return;

      const body = parseJsonObject(await readBody(req));
      if (typeof body.message !== "string") {
        throw new HttpError(400, "bad_request", "message must be a non-empty string.");
      }
      const message = body.message.trim();
      if (message.length === 0) {
        throw new HttpError(
          400,
          "bad_request",
          "Type a message describing the debt first.",
        );
      }
      if (message.length > MAX_MESSAGE_LENGTH) {
        throw new HttpError(
          400,
          "bad_request",
          `Keep the message under ${MAX_MESSAGE_LENGTH} characters.`,
        );
      }
      const timeZone = validateTimeZone(body.timeZone);

      const result = await parseDebtWithGroq({
        message,
        apiKey,
        model,
        timeZone,
        now: clock(),
        fetchImpl,
      });
      sendJson(res, 200, result);
      return;
    }

    const noteMatch = /^\/api\/debts\/([^/]+)\/note$/.exec(path);
    if (noteMatch) {
      if (req.method !== "GET" && req.method !== "PUT") {
        sendJson(
          res,
          405,
          { error: { code: "method_not_allowed", message: "Use GET or PUT." } },
          { Allow: "GET, PUT" },
        );
        return;
      }
      if (noteStore === null) {
        sendError(
          res,
          503,
          "notes_unavailable",
          "Off-chain item and name notes are unavailable on this hosted deployment because it has no persistent notes database. The on-chain debt still works normally; run locally with `npm run demo` to use off-chain notes.",
        );
        return;
      }
      let rawId: string;
      try {
        rawId = decodeURIComponent(noteMatch[1] ?? "");
      } catch {
        throw new HttpError(400, "bad_request", "Debt id must be a positive integer.");
      }
      const debtId = normalizeDebtId(rawId);
      if (debtId === null) {
        throw new HttpError(
          400,
          "bad_request",
          "Debt id must be a positive integer (up to 20 digits).",
        );
      }

      if (req.method === "GET") {
        const note = await noteStore.get(debtId);
        sendJson(res, 200, { note });
        return;
      }

      const body = parseJsonValue(await readBody(req));
      const values = normalizeNoteInput(body);
      const note = await noteStore.put(debtId, values);
      sendJson(res, 200, { note });
      return;
    }

    sendError(res, 404, "not_found", "Unknown API route.");
  };

  return async (req, res) => {
    try {
      await handle(req, res);
    } catch (error: unknown) {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (error instanceof HttpError) {
        sendError(res, error.status, error.code, error.message);
        return;
      }
      if (error instanceof GroqError) {
        sendError(res, error.status, error.code, error.message);
        return;
      }
      if (error instanceof NoteInputError) {
        sendError(res, 400, "bad_request", error.message);
        return;
      }
      if (error instanceof NoteStoreError) {
        sendError(res, 500, "note_store_error", error.message);
        return;
      }
      console.error(
        "Vouch server error:",
        error instanceof Error ? error.name : "unknown error",
      );
      sendError(
        res,
        500,
        "internal_error",
        "The server hit an unexpected error. Try again or fill in the form manually.",
      );
    }
  };
}

export function createVouchServer(options: VouchServerOptions = {}): Server {
  const handler = createVouchHandler(options);
  return createServer((req, res) => {
    void handler(req, res);
  });
}
