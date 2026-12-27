import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  DEFAULT_MODEL,
  GroqError,
  MAX_MESSAGE_LENGTH,
  parseDebtWithGroq,
} from "./parse.js";

const MAX_BODY_BYTES = 8 * 1024;

export interface VouchServerOptions {
  /** Defaults to process.env. Tests can pass a fixed environment. */
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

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

function readBody(req: IncomingMessage): Promise<string> {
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
            `The request is too large. Keep the message under ${MAX_MESSAGE_LENGTH} characters.`,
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
 * Small local API for Layer 3 AI entry. It only parses text into a draft:
 * it has no wallet keys, never signs, never moves money, and never stores the
 * message. The Groq key is read from server-side env only.
 */
export function createVouchServer(options: VouchServerOptions = {}): Server {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const clock = options.now ?? (() => new Date());
  const apiKey = (env.GROQ_API_KEY ?? "").trim();
  const model = (env.GROQ_MODEL ?? "").trim() || DEFAULT_MODEL;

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
        model,
      });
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

    sendError(res, 404, "not_found", "Unknown API route.");
  };

  return createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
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
    });
  });
}
