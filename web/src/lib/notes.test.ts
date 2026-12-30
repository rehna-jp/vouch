import assert from "node:assert/strict";
import test from "node:test";
import {
  NoteError,
  buildNoteInput,
  fetchDebtNote,
  saveDebtNote,
  type DebtNote,
} from "./notes";

const NOTE: DebtNote = {
  debtId: "5",
  item: "Lunch",
  sellerName: "Alex",
  buyerName: "Sam",
  updatedAt: "2026-12-27T15:00:00.000Z",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("buildNoteInput collapses whitespace and returns null when all fields are blank", () => {
  assert.equal(
    buildNoteInput({ item: "  ", sellerName: "\n", buyerName: "" }),
    null,
  );
  assert.deepEqual(
    buildNoteInput({
      item: "  Lunch \n with   Sam ",
      sellerName: " Alex ",
      buyerName: "   ",
    }),
    { item: "Lunch with Sam", sellerName: "Alex", buyerName: null },
  );
});

test("fetchDebtNote loads a note and supports an absent note", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return jsonResponse({ note: NOTE });
  }) as typeof fetch;

  const note = await fetchDebtNote(5n, { fetchImpl: fakeFetch });
  assert.deepEqual(note, NOTE);
  assert.equal(calls[0]?.url, "/api/debts/5/note");
  assert.equal(calls[0]?.init?.method, "GET");

  const absentFetch = (async () => jsonResponse({ note: null })) as typeof fetch;
  assert.equal(await fetchDebtNote("6", { fetchImpl: absentFetch }), null);
});

test("saveDebtNote PUTs the note payload and validates the response", async () => {
  const captured: Array<{ url: string; init?: RequestInit }> = [];
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    captured.push({ url: String(url), init });
    return jsonResponse({ note: NOTE });
  }) as typeof fetch;

  const saved = await saveDebtNote(
    5,
    { item: "Lunch", sellerName: "Alex", buyerName: "Sam" },
    { fetchImpl: fakeFetch },
  );
  assert.deepEqual(saved, NOTE);
  assert.equal(captured[0]?.url, "/api/debts/5/note");
  assert.equal(captured[0]?.init?.method, "PUT");
  assert.equal(
    new Headers(captured[0]?.init?.headers).get("content-type"),
    "application/json",
  );
  assert.deepEqual(JSON.parse(String(captured[0]?.init?.body)), {
    item: "Lunch",
    sellerName: "Alex",
    buyerName: "Sam",
  });
});

test("note client surfaces honest server, network, timeout and bad-response errors", async () => {
  let badIdCalls = 0;
  await assert.rejects(
    () =>
      fetchDebtNote(0, {
        fetchImpl: (async () => {
          badIdCalls += 1;
          return jsonResponse({ note: null });
        }) as typeof fetch,
      }),
    (error: unknown) =>
      error instanceof NoteError && error.code === "bad_request",
  );
  assert.equal(badIdCalls, 0);

  await assert.rejects(
    () =>
      fetchDebtNote(5, {
        fetchImpl: (async () =>
          jsonResponse(
            { error: { code: "note_store_error", message: "Could not save the local off-chain note store." } },
            500,
          )) as typeof fetch,
      }),
    (error: unknown) =>
      error instanceof NoteError &&
      error.code === "server_error" &&
      error.status === 500 &&
      /off-chain note store/.test(error.message),
  );

  await assert.rejects(
    () =>
      fetchDebtNote(5, {
        fetchImpl: (async () => {
          throw new TypeError("fetch failed");
        }) as typeof fetch,
      }),
    (error: unknown) =>
      error instanceof NoteError &&
      error.code === "unreachable" &&
      /on-chain debt is still live/.test(error.message),
  );

  await assert.rejects(
    () =>
      saveDebtNote(
        5,
        { item: "Lunch", sellerName: null, buyerName: null },
        {
          fetchImpl: (async () => {
            throw new DOMException("timed out", "TimeoutError");
          }) as typeof fetch,
        },
      ),
    (error: unknown) =>
      error instanceof NoteError &&
      error.code === "timeout" &&
      /on-chain debt is unaffected/.test(error.message),
  );

  await assert.rejects(
    () =>
      saveDebtNote(
        5,
        { item: "Lunch", sellerName: null, buyerName: null },
        { fetchImpl: (async () => jsonResponse({ note: null })) as typeof fetch },
      ),
    (error: unknown) =>
      error instanceof NoteError && error.code === "bad_response",
  );

  await assert.rejects(
    () =>
      fetchDebtNote(5, {
        fetchImpl: (async () => jsonResponse({ note: { debtId: 5 } })) as typeof fetch,
      }),
    (error: unknown) =>
      error instanceof NoteError && error.code === "bad_response",
  );
});

test("hosted notes_unavailable 503 is mapped to an unavailable NoteError", async () => {
  const unavailableFetch = (async () =>
    jsonResponse(
      {
        error: {
          code: "notes_unavailable",
          message:
            "Off-chain item and name notes are unavailable on this hosted deployment because it has no persistent notes database.",
        },
      },
      503,
    )) as typeof fetch;

  for (const action of [
    () => fetchDebtNote(5, { fetchImpl: unavailableFetch }),
    () =>
      saveDebtNote(
        5,
        { item: "Lunch", sellerName: null, buyerName: null },
        { fetchImpl: unavailableFetch },
      ),
  ]) {
    await assert.rejects(
      action,
      (error: unknown) =>
        error instanceof NoteError &&
        error.code === "unavailable" &&
        error.status === 503 &&
        /no persistent notes database/.test(error.message),
    );
  }

  await assert.rejects(
    () =>
      fetchDebtNote(5, {
        fetchImpl: (async () =>
          jsonResponse(
            { error: { code: "other_code", message: "Other server error" } },
            503,
          )) as typeof fetch,
      }),
    (error: unknown) =>
      error instanceof NoteError &&
      error.code === "server_error" &&
      error.status === 503,
  );
});
