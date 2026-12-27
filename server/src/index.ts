import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createVouchServer } from "./app.js";

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envPath = path.join(serverRoot, ".env");

if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
  try {
    process.loadEnvFile(envPath);
  } catch (error) {
    console.error(
      "Could not read server/.env:",
      error instanceof Error ? error.message : "unknown error",
    );
  }
}

const parsedPort = Number.parseInt(process.env.PORT ?? "8787", 10);
const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 8787;
const host = process.env.HOST ?? "127.0.0.1";

const server = createVouchServer();

server.listen(port, host, () => {
  const configured = (process.env.GROQ_API_KEY ?? "").trim().length > 0;
  console.log(`Vouch server listening on http://${host}:${port}`);
  console.log(
    configured
      ? "AI entry: Groq key configured (server-side only)."
      : "AI entry: not configured — add GROQ_API_KEY to server/.env and restart the server.",
  );
});

const shutdown = () => {
  server.close(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
