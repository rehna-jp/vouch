export const DRAFT_FIELDS = ["buyer", "amount", "currency", "item", "due"] as const;
export type DraftField = (typeof DRAFT_FIELDS)[number];

export interface DebtDraft {
  buyer: string | null;
  amount: string | null;
  currency: string | null;
  item: string | null;
  due: string | null;
}

export interface ParseDebtResponse {
  draft: DebtDraft;
  missing: DraftField[];
  question: string;
  notes: string[];
  model: string;
}

export const MAX_AI_MESSAGE_LENGTH = 2000;

export class AiError extends Error {
  readonly code: string;
  readonly status?: number;

  constructor(message: string, options: { code: string; status?: number }) {
    super(message);
    this.name = "AiError";
    this.code = options.code;
    this.status = options.status;
  }
}

export const DRAFT_FIELD_LABELS: Record<DraftField, string> = {
  buyer: "Buyer address",
  amount: "Amount",
  currency: "Currency",
  item: "Item",
  due: "Due",
};

export function isUsdcCurrency(value: string): boolean {
  return value.trim().toUpperCase() === "USDC";
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Converts an ISO timestamp returned by the server into the local value
 * expected by an `<input type="datetime-local">`, or null if invalid.
 */
export function dueIsoToLocalInput(iso: string): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(
    date.getDate(),
  )}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function validateServerResponse(value: unknown): ParseDebtResponse {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new AiError(
      "The AI server returned an unexpected response. Try again or fill in the form manually.",
      { code: "bad_response" },
    );
  }
  const record = value as Record<string, unknown>;
  const draft = record.draft;
  if (
    typeof draft !== "object" ||
    draft === null ||
    Array.isArray(draft) ||
    typeof record.question !== "string" ||
    typeof record.model !== "string" ||
    !Array.isArray(record.missing) ||
    !Array.isArray(record.notes)
  ) {
    throw new AiError(
      "The AI server returned an unexpected response. Try again or fill in the form manually.",
      { code: "bad_response" },
    );
  }
  const draftRecord = draft as Record<string, unknown>;
  for (const field of DRAFT_FIELDS) {
    if (!isNullableString(draftRecord[field])) {
      throw new AiError(
        "The AI server returned an unexpected response. Try again or fill in the form manually.",
        { code: "bad_response" },
      );
    }
  }
  const missing = record.missing.filter(
    (field): field is DraftField =>
      typeof field === "string" &&
      (DRAFT_FIELDS as readonly string[]).includes(field),
  );
  const notes = record.notes.filter((note): note is string => typeof note === "string");
  return {
    draft: {
      buyer: draftRecord.buyer as string | null,
      amount: draftRecord.amount as string | null,
      currency: draftRecord.currency as string | null,
      item: draftRecord.item as string | null,
      due: draftRecord.due as string | null,
    },
    missing,
    question: record.question,
    notes,
    model: record.model,
  };
}

/**
 * Asks the local server to turn a typed message into a debt draft. The
 * server holds `GROQ_API_KEY`; this browser code never sees the key and the
 * call only fills a form — it never signs or moves money.
 */
export async function parseDebtMessage(
  message: string,
  options: {
    fetchImpl?: typeof fetch;
    timeZone?: string;
    signal?: AbortSignal;
  } = {},
): Promise<ParseDebtResponse> {
  const trimmed = message.trim();
  if (!trimmed) {
    throw new AiError("Type a message describing the debt first.", {
      code: "bad_request",
    });
  }
  if (trimmed.length > MAX_AI_MESSAGE_LENGTH) {
    throw new AiError(
      `Keep the message under ${MAX_AI_MESSAGE_LENGTH} characters.`,
      { code: "bad_request" },
    );
  }

  const timeZone =
    options.timeZone ??
    Intl.DateTimeFormat().resolvedOptions().timeZone ??
    "UTC";
  const fetchImpl = options.fetchImpl ?? fetch;
  const signal = options.signal ?? AbortSignal.timeout(25_000);

  let response: Response;
  try {
    response = await fetchImpl("/api/parse-debt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: trimmed, timeZone }),
      signal,
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new AiError(
        "The AI request timed out. Try again or fill in the form manually.",
        { code: "timeout" },
      );
    }
    throw new AiError(
      "Could not reach the Vouch server for AI entry. You can still fill in the form manually.",
      { code: "unreachable" },
    );
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const serverMessage =
      typeof payload === "object" &&
      payload !== null &&
      "error" in payload &&
      typeof (payload as { error?: { message?: unknown } }).error?.message === "string"
        ? (payload as { error: { message: string } }).error.message
        : null;
    throw new AiError(
      serverMessage ??
        `AI entry failed (HTTP ${response.status}). Try again or fill in the form manually.`,
      { code: "server_error", status: response.status },
    );
  }

  return validateServerResponse(payload);
}
