import assert from "node:assert/strict";
import test from "node:test";
import { debtPath, historyPath, parseRoute } from "./routes";

test("hash routes parse into app pages", () => {
  assert.deepEqual(parseRoute(""), { name: "home" });
  assert.deepEqual(parseRoute("#/"), { name: "home" });
  assert.deepEqual(parseRoute("#/create"), { name: "create" });
  assert.deepEqual(parseRoute("#/debt/12"), { name: "debt", id: "12" });
  assert.deepEqual(parseRoute("#/debt/not-a-number"), { name: "debt", id: "not-a-number" });
  assert.deepEqual(parseRoute("#/history"), { name: "history" });
  assert.deepEqual(parseRoute("#/history/GABC"), { name: "history", address: "GABC" });
  assert.deepEqual(parseRoute("#/nope/extra"), { name: "notFound" });
});

test("route builders round-trip", () => {
  assert.equal(parseRoute(debtPath(3n)).name, "debt");
  assert.equal(parseRoute(historyPath("GABC")).name, "history");
});
