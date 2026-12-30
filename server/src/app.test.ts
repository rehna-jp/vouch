import assert from "node:assert/strict";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { AddressInfo } from "node:net";
import {
  createVouchHandler,
  createVouchServer,
  type VouchServerOptions,
} from "./app.js";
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

function postAudio(
  baseUrl: string,
  body: RequestInit["body"],
  contentType = "audio/webm;codecs=opus",
): Promise<Response> {
  return fetch(`${baseUrl}/api/transcribe`, {
    method: "POST",
    headers: { "Content-Type": contentType },
    body,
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
      notesAvailable: true,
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

test("POST /api/transcribe without GROQ_API_KEY returns an honest 503 and never calls Groq", async () => {
  const captured = { count: 0 };
  await withServer(
    { env: {}, fetchImpl: okFetch(captured) },
    async (baseUrl) => {
      const response = await postAudio(baseUrl, new Uint8Array([1, 2, 3]));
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

test("POST /api/transcribe forwards raw audio to Groq speech-to-text and returns only text", async () => {
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    capturedUrl = String(url);
    capturedInit = init;
    return new Response(JSON.stringify({ text: " Sam owes 25 USDC for lunch " }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  await withServer(
    {
      env: {
        GROQ_API_KEY: "server-secret-key",
        GROQ_TRANSCRIBE_MODEL: "whisper-large-v3",
      },
      fetchImpl: fakeFetch,
    },
    async (baseUrl) => {
      const response = await postAudio(baseUrl, new Uint8Array([9, 8, 7, 6]));
      assert.equal(response.status, 200);
      const text = await response.text();
      assert.ok(!text.includes("server-secret-key"));
      assert.deepEqual(JSON.parse(text), {
        text: "Sam owes 25 USDC for lunch",
        model: "whisper-large-v3",
      });
    },
  );

  assert.equal(capturedUrl, "https://api.groq.com/openai/v1/audio/transcriptions");
  const headers = new Headers(capturedInit?.headers);
  assert.equal(headers.get("authorization"), "Bearer server-secret-key");
  assert.ok(capturedInit?.body instanceof FormData);
  const form = capturedInit?.body as FormData;
  assert.equal(form.get("model"), "whisper-large-v3");
  const file = form.get("file");
  assert.ok(file instanceof Blob);
  assert.equal((file as File).name, "recording.webm");
  assert.equal(file.size, 4);
});

test("POST /api/transcribe validates method, audio type, empty body, size and upstream errors", async () => {
  await withServer(
    {
      env: { GROQ_API_KEY: "server-secret-key" },
      fetchImpl: (async () =>
        new Response(JSON.stringify({ error: { message: "rate limited secret" } }), {
          status: 429,
        })) as typeof fetch,
    },
    async (baseUrl) => {
      const wrongMethod = await fetch(`${baseUrl}/api/transcribe`);
      assert.equal(wrongMethod.status, 405);
      assert.equal(wrongMethod.headers.get("allow"), "POST");

      const badType = await postAudio(baseUrl, new Uint8Array([1]), "application/json");
      assert.equal(badType.status, 415);
      assert.equal(
        ((await badType.json()) as { error: { code: string } }).error.code,
        "unsupported_media_type",
      );

      const empty = await postAudio(baseUrl, new Uint8Array());
      assert.equal(empty.status, 400);
      assert.equal(
        ((await empty.json()) as { error: { code: string } }).error.code,
        "bad_request",
      );

      const tooLarge = await postAudio(
        baseUrl,
        new Uint8Array(2 * 1024 * 1024 + 1),
      );
      assert.equal(tooLarge.status, 413);
      assert.equal(
        ((await tooLarge.json()) as { error: { code: string } }).error.code,
        "payload_too_large",
      );

      const upstream = await postAudio(baseUrl, new Uint8Array([1, 2, 3]));
      assert.equal(upstream.status, 503);
      const upstreamText = await upstream.text();
      assert.ok(!upstreamText.includes("secret"));
      assert.match(upstreamText, /rate limit/);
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

test("off-chain note routes validate input, save by debt id and isolate debts", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "vouch-api-notes-"));
  const dataFile = path.join(dir, "notes.json");
  try {
    await withServer({ env: {}, dataFile }, async (baseUrl) => {
      const absent = await fetch(`${baseUrl}/api/debts/5/note`);
      assert.equal(absent.status, 200);
      assert.deepEqual(await absent.json(), { note: null });

      const put = await fetch(`${baseUrl}/api/debts/5/note`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item: "  Lunch   with Sam ",
          sellerName: "Alex",
          buyerName: "",
        }),
      });
      assert.equal(put.status, 200);
      const expected = {
        debtId: "5",
        item: "Lunch with Sam",
        sellerName: "Alex",
        buyerName: null,
        updatedAt: NOW.toISOString(),
      };
      assert.deepEqual((await put.json()) as { note: unknown }, { note: expected });

      const get = await fetch(`${baseUrl}/api/debts/5/note`);
      assert.equal(get.status, 200);
      assert.deepEqual((await get.json()) as { note: unknown }, { note: expected });

      const other = await fetch(`${baseUrl}/api/debts/6/note`);
      assert.deepEqual(await other.json(), { note: null });

      for (const id of ["0", "01", "abc", "-2", "18446744073709551616"]) {
        const badId = await fetch(`${baseUrl}/api/debts/${id}/note`);
        assert.equal(badId.status, 400);
        const body = (await badId.json()) as { error: { code: string } };
        assert.equal(body.error.code, "bad_request");
      }

      const badBodies: Array<{ body: unknown; status: number }> = [
        { body: "{not json", status: 400 },
        { body: "[]", status: 400 },
        { body: {}, status: 400 },
        { body: { item: "   " }, status: 400 },
        { body: { item: 123 }, status: 400 },
        { body: { item: "x".repeat(201) }, status: 400 },
        { body: { sellerName: "x".repeat(81) }, status: 400 },
        { body: { buyerName: "x".repeat(81) }, status: 400 },
        { body: { item: "Lunch", extra: "nope" }, status: 400 },
        { body: JSON.stringify({ item: "x".repeat(9000) }), status: 413 },
      ];
      for (const entry of badBodies) {
        const response = await fetch(`${baseUrl}/api/debts/5/note`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body:
            typeof entry.body === "string"
              ? entry.body
              : JSON.stringify(entry.body),
        });
        assert.equal(response.status, entry.status, JSON.stringify(entry.body));
        const body = (await response.json()) as { error?: { code: string } };
        if (entry.status === 413) {
          assert.equal(body.error?.code, "payload_too_large");
        } else {
          assert.ok(body.error, "expected JSON error");
        }
      }

      for (const method of ["POST", "DELETE"]) {
        const wrong = await fetch(`${baseUrl}/api/debts/5/note`, { method });
        assert.equal(wrong.status, 405);
        assert.equal(wrong.headers.get("allow"), "GET, PUT");
      }
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("off-chain note store corruption returns an honest 500 without leaking file paths", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "vouch-api-notes-"));
  const dataFile = path.join(dir, "notes.json");
  try {
    await writeFile(dataFile, "{broken", "utf8");
    await withServer({ env: {}, dataFile }, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/debts/5/note`);
      assert.equal(response.status, 500);
      const text = await response.text();
      assert.ok(!text.includes(dataFile));
      const body = JSON.parse(text) as { error: { code: string; message: string } };
      assert.equal(body.error.code, "note_store_error");
      assert.match(body.error.message, /note store/i);
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Vercel deployments report notes unavailable and never touch the filesystem", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "vouch-vercel-notes-"));
  const dataFile = path.join(dir, "notes.json");
  try {
    await withServer({ env: { VERCEL: "1" }, dataFile }, async (baseUrl) => {
      const health = await fetch(`${baseUrl}/api/health`);
      const healthBody = (await health.json()) as { notesAvailable: boolean };
      assert.equal(healthBody.notesAvailable, false);

      for (const method of ["GET", "PUT"]) {
        const response = await fetch(`${baseUrl}/api/debts/5/note`, {
          method,
          ...(method === "PUT"
            ? {
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ item: "Lunch" }),
              }
            : {}),
        });
        assert.equal(response.status, 503);
        const body = (await response.json()) as {
          error: { code: string; message: string };
        };
        assert.equal(body.error.code, "notes_unavailable");
        assert.match(body.error.message, /no persistent notes database/);
      }
    });

    const exists = await access(dataFile).then(
      () => true,
      () => false,
    );
    assert.equal(exists, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("serverless handler accepts a Vercel-style pre-parsed JSON request body", async () => {
  const handler = createVouchHandler({
    env: { GROQ_API_KEY: "server-secret-key" },
    fetchImpl: okFetch(),
    now: () => NOW,
  });
  const server = createServer((req, res) => {
    if (req.url === "/api/parse-debt" && req.method === "POST") {
      (req as IncomingMessage & { body?: unknown }).body = {
        message: "Lunch 25.50 USDC for the buyer tomorrow",
        timeZone: "Europe/Berlin",
      };
    }
    void handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/parse-debt`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ignored: true }),
    });
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      draft: { amount: string | null; item: string | null };
    };
    assert.equal(body.draft.amount, "25.5");
    assert.equal(body.draft.item, "Lunch");
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("AI routes rate limit per IP, share the bucket and reset after the window", async () => {
  let clockMs = NOW.getTime();
  const captured = { count: 0 };
  await withServer(
    {
      env: { GROQ_API_KEY: "server-secret-key" },
      fetchImpl: okFetch(captured),
      now: () => new Date(clockMs),
      rateLimit: { maxRequests: 2, windowMs: 60_000 },
    },
    async (baseUrl) => {
      for (let i = 0; i < 2; i += 1) {
        const ok = await postParse(baseUrl, { message: "Lunch 10 USDC" });
        assert.equal(ok.status, 200);
      }
      assert.equal(captured.count, 2);

      const limited = await postParse(baseUrl, { message: "Lunch 10 USDC" });
      assert.equal(limited.status, 429);
      assert.equal(limited.headers.get("retry-after"), "60");
      const limitedBody = (await limited.json()) as {
        error: { code: string; message: string };
      };
      assert.equal(limitedBody.error.code, "rate_limited");
      assert.match(limitedBody.error.message, /Too many AI requests/);
      assert.equal(captured.count, 2);

      // The same bucket applies across both AI routes for the same IP.
      const shared = await fetch(`${baseUrl}/api/transcribe`, {
        method: "POST",
        headers: { "Content-Type": "audio/webm;codecs=opus" },
        body: new Uint8Array([1, 2, 3]),
      });
      assert.equal(shared.status, 429);
      assert.equal(captured.count, 2);

      // A different client IP has its own bucket.
      const otherIp = await fetch(`${baseUrl}/api/parse-debt`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "203.0.113.9, 10.0.0.1",
        },
        body: JSON.stringify({ message: "Lunch 10 USDC" }),
      });
      assert.equal(otherIp.status, 200);
      assert.equal(captured.count, 3);

      clockMs += 60_001;
      const afterReset = await postParse(baseUrl, { message: "Lunch 10 USDC" });
      assert.equal(afterReset.status, 200);
      assert.equal(captured.count, 4);
    },
  );
});

test("AI rate limit can be configured from env and disabled with 0", async () => {
  await withServer(
    {
      env: {
        GROQ_API_KEY: "server-secret-key",
        VOUCH_AI_RATE_LIMIT_MAX: "1",
        VOUCH_AI_RATE_LIMIT_WINDOW_MS: "5000",
      },
      fetchImpl: okFetch(),
    },
    async (baseUrl) => {
      assert.equal((await postParse(baseUrl, { message: "Lunch 10 USDC" })).status, 200);
      const limited = await postParse(baseUrl, { message: "Lunch 10 USDC" });
      assert.equal(limited.status, 429);
      assert.equal(limited.headers.get("retry-after"), "5");
    },
  );

  await withServer(
    {
      env: {
        GROQ_API_KEY: "server-secret-key",
        VOUCH_AI_RATE_LIMIT_MAX: "0",
      },
      fetchImpl: okFetch(),
    },
    async (baseUrl) => {
      for (let i = 0; i < 5; i += 1) {
        assert.equal(
          (await postParse(baseUrl, { message: "Lunch 10 USDC" })).status,
          200,
        );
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
