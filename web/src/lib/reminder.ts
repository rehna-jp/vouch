import { formatDateTime, formatUsdExact } from "./contract";

export interface ReminderInput {
  debtId: bigint | number | string;
  status: "Pending" | "Accepted";
  amount: bigint;
  balance: bigint;
  due: bigint;
  item?: string | null;
  buyerName?: string | null;
  sellerName?: string | null;
  /** Shareable debt URL (absolute). */
  link: string;
}

function clean(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Builds a ready-to-send WhatsApp reminder for an unpaid debt. Pure so it can
 * be tested without opening WhatsApp; nothing is sent by the app.
 */
export function buildReminderMessage(input: ReminderInput): string {
  const buyer = clean(input.buyerName);
  const seller = clean(input.sellerName);
  const item = clean(input.item);
  const greeting = buyer ? `Hi ${buyer}!` : "Hi!";
  const itemPart = item ? ` for ${item}` : "";
  const id = String(input.debtId);

  if (input.status === "Pending") {
    const from = seller ? ` ${seller}` : "";
    return `${greeting}${from} recorded a Vouch debt of ${formatUsdExact(
      input.amount,
    )} USDC${itemPart} (#${id}), due ${formatDateTime(
      input.due,
    )}. Please open it to review and accept or reject it: ${input.link}`;
  }

  return `${greeting} Friendly reminder about Vouch debt #${id}${itemPart}: ${formatUsdExact(
    input.balance,
  )} USDC is still unpaid (of ${formatUsdExact(
    input.amount,
  )} USDC), due ${formatDateTime(
    input.due,
  )}. You can pay in the app or record cash here: ${input.link}`;
}

/** WhatsApp click-to-chat link with the reminder pre-filled. */
export function whatsAppReminderUrl(input: ReminderInput): string {
  return `https://wa.me/?text=${encodeURIComponent(buildReminderMessage(input))}`;
}
