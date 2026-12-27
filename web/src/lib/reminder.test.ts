import assert from "node:assert/strict";
import test from "node:test";
import { formatDateTime } from "./contract";
import { buildReminderMessage, whatsAppReminderUrl, type ReminderInput } from "./reminder";

const BASE: ReminderInput = {
  debtId: 5n,
  status: "Accepted",
  amount: 30_000_000n,
  balance: 20_000_000n,
  due: 1798390000n,
  item: "Lunch",
  buyerName: "Sam",
  sellerName: "Alex",
  link: "https://vouch.example/#/debt/5",
};

test("accepted reminder includes remaining balance, total, due date, item, link and names", () => {
  const message = buildReminderMessage(BASE);
  assert.match(message, /^Hi Sam! Friendly reminder about Vouch debt #5 for Lunch:/);
  assert.ok(message.includes("$2.00 USDC is still unpaid"));
  assert.ok(message.includes("of $3.00 USDC"));
  assert.ok(message.includes(`due ${formatDateTime(BASE.due)}`));
  assert.ok(message.includes(BASE.link));
});

test("pending reminder asks the buyer to review and accept or reject", () => {
  const message = buildReminderMessage({ ...BASE, status: "Pending", balance: 30_000_000n });
  assert.match(message, /^Hi Sam! Alex recorded a Vouch debt of \$3\.00 USDC for Lunch \(#5\)/);
  assert.ok(message.includes("review and accept or reject"));
  assert.ok(message.includes(BASE.link));
});

test("reminder tolerates missing optional names and item", () => {
  const { buyerName, sellerName, item, ...rest } = BASE;
  void buyerName;
  void sellerName;
  void item;
  const message = buildReminderMessage(rest);
  assert.match(message, /^Hi! Friendly reminder about Vouch debt #5:/);
  assert.ok(!message.includes(" for "));
  assert.ok(message.includes("$2.00 USDC is still unpaid"));
});

test("WhatsApp URL pre-fills the exact encoded reminder text", () => {
  const url = whatsAppReminderUrl(BASE);
  const prefix = "https://wa.me/?text=";
  assert.ok(url.startsWith(prefix));
  assert.equal(decodeURIComponent(url.slice(prefix.length)), buildReminderMessage(BASE));
  assert.ok(!url.includes(" "));
});
