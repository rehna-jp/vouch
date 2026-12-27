import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  NoteInputError,
  NoteStoreError,
  createNoteStore,
  normalizeDebtId,
  normalizeNoteInput,
} from "./notes.js";

async function withTempDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "vouch-notes-"));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("normalizeDebtId accepts canonical positive u64 ids only", () => {
  assert.equal(normalizeDebtId("1"), "1");
  assert.equal(normalizeDebtId("42"), "42");
  assert.equal(normalizeDebtId(7), "7");
  assert.equal(normalizeDebtId("18446744073709551615"), "18446744073709551615");
  for (const bad of [
    "0",
    "01",
    "-1",
    "1.5",
    "abc",
    "",
    "18446744073709551616",
    "999999999999999999999",
    " 5",
    null,
    undefined,
  ]) {
    assert.equal(normalizeDebtId(bad as unknown), null, `expected invalid: ${String(bad)}`);
  }
});

test("normalizeNoteInput collapses whitespace, allows nulls and rejects bad payloads", () => {
  assert.deepEqual(
    normalizeNoteInput({
      item: "  Lunch \n with   Sam ",
      sellerName: " Alex ",
      buyerName: "   ",
    }),
    { item: "Lunch with Sam", sellerName: "Alex", buyerName: null },
  );
  assert.deepEqual(normalizeNoteInput({ item: null, sellerName: "Alex" }), {
    item: null,
    sellerName: "Alex",
    buyerName: null,
  });

  const invalid: unknown[] = [
    null,
    [],
    "text",
    {},
    { item: "   " },
    { item: 123 },
    { item: "x".repeat(201) },
    { sellerName: "x".repeat(81) },
    { buyerName: "x".repeat(81) },
    { item: "Lunch", extra: "nope" },
  ];
  for (const body of invalid) {
    assert.throws(
      () => normalizeNoteInput(body),
      (error: unknown) => error instanceof NoteInputError,
    );
  }
});

test("note store persists notes keyed by debt id and survives a new instance", async () => {
  await withTempDir(async (dir) => {
    const dataFile = path.join(dir, "nested", "notes.json");
    const now = new Date("2026-12-27T15:00:00.000Z");
    const store = createNoteStore({ dataFile, now: () => now });

    assert.equal(await store.get("5"), null);
    const saved = await store.put("5", {
      item: "Lunch",
      sellerName: "Alex",
      buyerName: "Sam",
    });
    assert.deepEqual(saved, {
      debtId: "5",
      item: "Lunch",
      sellerName: "Alex",
      buyerName: "Sam",
      updatedAt: now.toISOString(),
    });

    const reopened = createNoteStore({
      dataFile,
      now: () => new Date("2026-12-28T09:00:00.000Z"),
    });
    assert.deepEqual(await reopened.get("5"), saved);
    assert.equal(await reopened.get("6"), null);

    const updated = await reopened.put("5", {
      item: "Dinner",
      sellerName: null,
      buyerName: "Sam",
    });
    assert.equal(updated.item, "Dinner");
    assert.equal(updated.sellerName, null);
    assert.equal(updated.updatedAt, "2026-12-28T09:00:00.000Z");
    assert.equal(JSON.parse(await readFile(dataFile, "utf8")).version, 1);
  });
});

test("note store keeps concurrent writes to different debts", async () => {
  await withTempDir(async (dir) => {
    const dataFile = path.join(dir, "notes.json");
    const store = createNoteStore({ dataFile });
    await Promise.all([
      store.put("1", { item: "One", sellerName: null, buyerName: null }),
      store.put("2", { item: "Two", sellerName: null, buyerName: null }),
      store.put("3", { item: "Three", sellerName: null, buyerName: null }),
    ]);
    assert.equal((await store.get("1"))?.item, "One");
    assert.equal((await store.get("2"))?.item, "Two");
    assert.equal((await store.get("3"))?.item, "Three");
  });
});

test("note store refuses to silently overwrite a corrupt store file", async () => {
  await withTempDir(async (dir) => {
    const dataFile = path.join(dir, "notes.json");
    await writeFile(dataFile, "{not json", "utf8");
    const store = createNoteStore({ dataFile });
    await assert.rejects(
      () => store.get("1"),
      (error: unknown) => error instanceof NoteStoreError,
    );
    await assert.rejects(
      () => store.put("1", { item: "Lunch", sellerName: null, buyerName: null }),
      (error: unknown) => error instanceof NoteStoreError,
    );
    assert.equal(await readFile(dataFile, "utf8"), "{not json");
  });
});
