import assert from "node:assert/strict";
import { test } from "node:test";
import type { AddressInfo } from "node:net";
import { createVouchServer, type VouchServerOptions } from "./app.js";
import { DEFAULT_MODEL } from "./parse.js";

const NOW = new Date("2026-12-27T15:00:00.000Z");
const BUYER = "GBAFVYMBYH5HKJA3EMVLC7JKXSNMSTKASTB6DDASQXOFMCO54KITAX2A";

async function withServer(
  options: VouchServerOptions,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = createVouchServer({ now: () => NOW, ...options });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await run(baseUrl);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function postParse(baseUrl: string, body: unknown): Promise<Response> {
  return fetch(`${baseUrl}/api/parse-debt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function okFetch(captured?: { count: number }): typeof fetch {
  return (async () => {
    if (captured) captured.count += 1;
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                buyer: BUYER,
                amount: "25.50",
                currency: "USDC",
                item: "Lunch",
                due: "2026-12-28T18:00:00Z",
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;
}

test("GET /api/health reports AI configuration without exposing the key", async () => {
  await withServer({ env: {} }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body, {
      ok: true,
      service: "vouch-server",
      aiConfigured: false,
      model: DEFAULT_MODEL,
    });
  });

  await withServer(
    { env: { GROQ_API_KEY: "super-secret", GROQ_MODEL: "openai/gpt-oss-120b" } },
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/health`);
      const text = await response.text();
      assert.equal(response.status, 200);
      assert.ok(!text.includes("super-secret"));
      const body = JSON.parse(text);
      assert.equal(body.aiConfigured, true);
      assert.equal(body.model, "openai/gpt-oss-120b");
    },
  );
});

test("POST /api/parse-debt without GROQ_API_KEY returns an honest 503 and never calls Groq", async () => {
  const captured = { count: 0 };
  await withServer(
    { env: {}, fetchImpl: okFetch(captured) },
    async (baseUrl) => {
      const response = await postParse(baseUrl, { message: "Sam owes me 10 USDC" });
      assert.equal(response.status, 503);
      const body = (await response.json()) as {
        error: { code: string; message: string };
      };
      assert.equal(body.error.code, "not_configured");
      assert.match(body.error.message, /GROQ_API_KEY/);
      assert.equal(captured.count, 0);
    },
  );
});

test("POST /api/parse-debt returns a validated draft and never leaks the key", async () => {
  const captured = { count: 0 };
  await withServer(
    {
      env: { GROQ_API_KEY: "server-secret-key" },
      fetchImpl: okFetch(captured),
    },
    async (baseUrl) => {
      const response = await postParse(baseUrl, {
        message: "Lunch 25.50 USDC for the buyer tomorrow",
        timeZone: "Europe/Berlin",
      });
      assert.equal(response.status, 200);
      const text = await response.text();
      assert.ok(!text.includes("server-secret-key"));
      const body = JSON.parse(text) as {
        draft: {
          buyer: string | null;
          amount: string | null;
          currency: string | null;
          item: string | null;
          due: string | null;
        };
        missing: string[];
        model: string;
      };
      assert.equal(body.draft.buyer, BUYER);
      assert.equal(body.draft.amount, "25.5");
      assert.equal(body.draft.currency, "USDC");
      assert.equal(body.draft.item, "Lunch");
      assert.equal(body.draft.due, "2026-12-28T18:00:00.000Z");
      assert.deepEqual(body.missing, []);
      assert.equal(body.model, DEFAULT_MODEL);
      assert.equal(captured.count, 1);
    },
  );
});

test("POST /api/parse-debt maps upstream failures to safe JSON errors", async () => {
  await withServer(
    {
      env: { GROQ_API_KEY: "server-secret-key" },
      fetchImpl: (async () =>
        new Response(JSON.stringify({ error: { message: "secret leak" } }), {
          status: 429,
        })) as typeof fetch,
    },
    async (baseUrl) => {
      const response = await postParse(baseUrl, { message: "Lunch 10 USDC" });
      assert.equal(response.status, 503);
      const body = (await response.json()) as {
        error: { code: string; message: string };
      };
      assert.equal(body.error.code, "upstream_error");
      assert.match(body.error.message, /rate limit/);
      assert.ok(!JSON.stringify(body).includes("server-secret-key"));
      assert.ok(!JSON.stringify(body).includes("secret leak"));
    },
  );
});

test("POST /api/parse-debt validates request shape, length, and timezone", async () => {
  await withServer(
    { env: { GROQ_API_KEY: "server-secret-key" }, fetchImpl: okFetch() },
    async (baseUrl) => {
      const badBodies: Array<{ body: unknown; status: number; code: string }> = [
        { body: "{not json", status: 400, code: "bad_request" },
        { body: "[]", status: 400, code: "bad_request" },
        { body: {}, status: 400, code: "bad_request" },
        { body: { message: 123 }, status: 400, code: "bad_request" },
        { body: { message: "   " }, status: 400, code: "bad_request" },
        { body: { message: "x".repeat(2001) }, status: 400, code: "bad_request" },
        {
          body: { message: "Lunch 10 USDC", timeZone: "Not/AZone" },
          status: 400,
          code: "bad_request",
        },
        {
          body: { message: "x".repeat(9000) },
          status: 413,
          code: "payload_too_large",
        },
      ];
      for (const item of badBodies) {
        const response = await postParse(baseUrl, item.body);
        assert.equal(response.status, item.status);
        const body = (await response.json()) as {
          error: { code: string; message: string };
        };
        assert.equal(body.error.code, item.code);
      }
    },
  );
});

test("unknown routes and wrong methods return JSON errors", async () => {
  await withServer({ env: {} }, async (baseUrl) => {
    const missing = await fetch(`${baseUrl}/api/nope`);
    assert.equal(missing.status, 404);
    assert.equal(((await missing.json()) as { error: { code: string } }).error.code, "not_found");

    const wrongMethod = await fetch(`${baseUrl}/api/parse-debt`);
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get("allow"), "POST");
    assert.equal(
      ((await wrongMethod.json()) as { error: { code: string } }).error.code,
      "method_not_allowed",
    );

    const wrongHealth = await fetch(`${baseUrl}/api/health`, { method: "POST" });
    assert.equal(wrongHealth.status, 405);
    assert.equal(wrongHealth.headers.get("allow"), "GET");
  });
});
