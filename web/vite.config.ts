import { defineConfig, loadEnv, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "VOUCH_");
  const target = env.VOUCH_SERVER_URL || "http://127.0.0.1:8787";
  const proxy: Record<string, ProxyOptions> = {
    "/api": {
      target,
      changeOrigin: true,
      configure(proxyServer) {
        proxyServer.on("error", (_error, _request, response) => {
          if (!response || !("writeHead" in response) || response.headersSent) return;
          const payload = JSON.stringify({
            error: {
              code: "server_unreachable",
              message:
                `The Vouch server is not running at ${target}. ` +
                "Start it with `npm run demo` from the repo root (or `npm --prefix server start`), then try again or fill in the form manually.",
            },
          });
          response.writeHead(503, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
          });
          response.end(payload);
        });
      },
    },
  };
  return {
    plugins: [react()],
    server: { proxy },
    preview: { proxy },
  };
});
