import assert from "node:assert/strict";
import test from "node:test";
import {
  AiError,
  dueIsoToLocalInput,
  isUsdcCurrency,
  parseDebtMessage,
  type ParseDebtResponse,
} from "./ai";

const BUYER = "GBAFVYMBYH5HKJA3EMVLC7JKXSNMSTKASTB6DDASQXOFMCO54KITAX2A";

const VALID_RESPONSE: ParseDebtResponse = {
  draft: {
    buyer: BUYER,
    amount: "25.5",
    currency: "USDC",
    item: "Lunch",
    due: "2026-12-28T17:00:00.000Z",
  },
  missing: [],
  question: "Review every field.",
  notes: [],
  model: "openai/gpt-oss-20b",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("isUsdcCurrency accepts only USDC regardless of case or spacing", () => {
  assert.equal(isUsdcCurrency("USDC"), true);
  assert.equal(isUsdcCurrency(" usdc "), true);
  assert.equal(isUsdcCurrency("USD"), false);
  assert.equal(isUsdcCurrency("EUR"), false);
  assert.equal(isUsdcCurrency(""), false);
});

test("dueIsoToLocalInput converts ISO timestamps to local datetime-local values", () => {
  const iso = "2026-12-28T17:05:00.000Z";
  const local = new Date(iso);
  const expected = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(
    2,
    "0",
  )}-${String(local.getDate()).padStart(2, "0")}T${String(
    local.getHours(),
  ).padStart(2, "0")}:${String(local.getMinutes()).padStart(2, "0")}`;
  assert.equal(dueIsoToLocalInput(iso), expected);
  assert.equal(dueIsoToLocalInput("not-a-date"), null);
  assert.equal(dueIsoToLocalInput(""), null);
});

test("parseDebtMessage posts the message and timezone and returns a validated draft", async () => {
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    capturedUrl = String(url);
    capturedInit = init;
    return jsonResponse(VALID_RESPONSE);
  }) as typeof fetch;

  const result = await parseDebtMessage("  Lunch 25.50 USDC  ", {
    fetchImpl: fakeFetch,
    timeZone: "Europe/Berlin",
  });

  assert.equal(capturedUrl, "/api/parse-debt");
  assert.equal(capturedInit?.method, "POST");
  const headers = new Headers(capturedInit?.headers);
  assert.equal(headers.get("content-type"), "application/json");
  assert.deepEqual(JSON.parse(String(capturedInit?.body)), {
    message: "Lunch 25.50 USDC",
    timeZone: "Europe/Berlin",
  });
  assert.deepEqual(result, VALID_RESPONSE);
});

test("parseDebtMessage rejects empty or overlong messages before calling the server", async () => {
  let calls = 0;
  const fakeFetch = (async () => {
    calls += 1;
    return jsonResponse(VALID_RESPONSE);
  }) as typeof fetch;

  await assert.rejects(
    () => parseDebtMessage("   ", { fetchImpl: fakeFetch }),
    (error: unknown) => error instanceof AiError && error.code === "bad_request",
  );
  await assert.rejects(
    () => parseDebtMessage("x".repeat(2001), { fetchImpl: fakeFetch }),
    (error: unknown) =>
      error instanceof AiError && error.code === "bad_request" && /2000/.test(error.message),
  );
  assert.equal(calls, 0);
});

test("parseDebtMessage surfaces the server's honest error message", async () => {
  const fakeFetch = (async () =>
    jsonResponse(
      {
        error: {
          code: "not_configured",
          message: "AI entry is not configured on the server. Add GROQ_API_KEY to server/.env.",
        },
      },
      503,
    )) as typeof fetch;

  await assert.rejects(
    () => parseDebtMessage("Lunch 10 USDC", { fetchImpl: fakeFetch, timeZone: "UTC" }),
    (error: unknown) =>
      error instanceof AiError &&
      error.code === "server_error" &&
      error.status === 503 &&
      /GROQ_API_KEY/.test(error.message),
  );
});

test("parseDebtMessage falls back to a readable error for non-JSON failures", async () => {
  const fakeFetch = (async () => new Response("bad gateway", { status: 502 })) as typeof fetch;
  await assert.rejects(
    () => parseDebtMessage("Lunch 10 USDC", { fetchImpl: fakeFetch, timeZone: "UTC" }),
    (error: unknown) =>
      error instanceof AiError &&
      error.code === "server_error" &&
      error.status === 502 &&
      /HTTP 502/.test(error.message),
  );
});

test("parseDebtMessage maps network and timeout failures to honest messages", async () => {
  const unreachable = (async () => {
    throw new TypeError("Failed to fetch");
  }) as typeof fetch;
  await assert.rejects(
    () => parseDebtMessage("Lunch 10 USDC", { fetchImpl: unreachable, timeZone: "UTC" }),
    (error: unknown) =>
      error instanceof AiError &&
      error.code === "unreachable" &&
      /fill in the form manually/.test(error.message),
  );

  const timeout = (async () => {
    throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
  }) as typeof fetch;
  await assert.rejects(
    () => parseDebtMessage("Lunch 10 USDC", { fetchImpl: timeout, timeZone: "UTC" }),
    (error: unknown) =>
      error instanceof AiError &&
      error.code === "timeout" &&
      /timed out/.test(error.message),
  );
});

test("parseDebtMessage rejects malformed success payloads", async () => {
  for (const payload of [
    null,
    [],
    { draft: { buyer: 123 }, question: "?", notes: [], missing: [], model: "m" },
    { ...VALID_RESPONSE, draft: { ...VALID_RESPONSE.draft, due: 123 } },
    { ...VALID_RESPONSE, question: null },
  ]) {
    const fakeFetch = (async () => jsonResponse(payload)) as typeof fetch;
    await assert.rejects(
      () => parseDebtMessage("Lunch 10 USDC", { fetchImpl: fakeFetch, timeZone: "UTC" }),
      (error: unknown) => error instanceof AiError && error.code === "bad_response",
    );
  }
});
