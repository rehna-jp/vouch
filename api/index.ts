import type { IncomingMessage, ServerResponse } from "node:http";
import { createVouchHandler } from "../server/src/app.js";

/**
 * Vercel serverless entry point for /api/*. Reuses the exact same handler as
 * the local Node server. GROQ_API_KEY comes from Vercel project environment
 * variables, server-side only. Off-chain notes are disabled on Vercel because
 * serverless filesystems are not persistent.
 */
const handler = createVouchHandler();

function normalizeApiUrl(req: IncomingMessage): void {
  const raw = req.url ?? "/";
  let pathname = raw;
  let search = "";
  const queryIndex = raw.indexOf("?");
  if (queryIndex !== -1) {
    pathname = raw.slice(0, queryIndex);
    search = raw.slice(queryIndex);
  }
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return;
  }
  const prefixed = pathname.startsWith("/") ? pathname : `/${pathname}`;
  req.url = `/api${prefixed}${search}`;
}

export default async function vouchApi(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  normalizeApiUrl(req);
  await handler(req, res);
}
