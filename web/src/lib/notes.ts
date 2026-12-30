export interface DebtNote {
  debtId: string;
  item: string | null;
  sellerName: string | null;
  buyerName: string | null;
  updatedAt: string;
}

export interface NoteInput {
  item: string | null;
  sellerName: string | null;
  buyerName: string | null;
}

export interface NoteDraftFields {
  item: string;
  sellerName: string;
  buyerName: string;
}

export class NoteError extends Error {
  readonly code: string;
  readonly status?: number;

  constructor(message: string, options: { code: string; status?: number }) {
    super(message);
    this.name = "NoteError";
    this.code = options.code;
    this.status = options.status;
  }
}

function collapse(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Builds a note payload from form text; returns null when everything is blank. */
export function buildNoteInput(fields: NoteDraftFields): NoteInput | null {
  const item = collapse(fields.item);
  const sellerName = collapse(fields.sellerName);
  const buyerName = collapse(fields.buyerName);
  if (!item && !sellerName && !buyerName) return null;
  return {
    item: item || null,
    sellerName: sellerName || null,
    buyerName: buyerName || null,
  };
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function validateNote(value: unknown): DebtNote {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new NoteError("The note server returned an unexpected response.", {
      code: "bad_response",
    });
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.debtId !== "string" ||
    typeof record.updatedAt !== "string" ||
    !isNullableString(record.item) ||
    !isNullableString(record.sellerName) ||
    !isNullableString(record.buyerName)
  ) {
    throw new NoteError("The note server returned an unexpected response.", {
      code: "bad_response",
    });
  }
  return {
    debtId: record.debtId,
    item: record.item,
    sellerName: record.sellerName,
    buyerName: record.buyerName,
    updatedAt: record.updatedAt,
  };
}

function serverErrorMessage(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const error = (payload as { error?: unknown }).error;
  if (typeof error !== "object" || error === null) return null;
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" && message.trim() ? message : null;
}

function serverErrorCode(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const error = (payload as { error?: unknown }).error;
  if (typeof error !== "object" || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && code.trim() ? code : null;
}

async function requestNote(
  debtId: bigint | number | string,
  init: RequestInit,
  action: "load" | "save",
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal },
): Promise<DebtNote | null> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const signal = options.signal ?? AbortSignal.timeout(8_000);
  const id = String(debtId);
  if (!/^[1-9]\d{0,19}$/.test(id)) {
    throw new NoteError("Debt id must be a positive integer.", {
      code: "bad_request",
    });
  }

  let response: Response;
  try {
    response = await fetchImpl(`/api/debts/${encodeURIComponent(id)}/note`, {
      ...init,
      signal,
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError") {
      throw new NoteError(
        `The off-chain note request timed out. The on-chain debt is unaffected.`,
        { code: "timeout" },
      );
    }
    if (name === "AbortError") {
      throw new NoteError("The off-chain note request was cancelled.", {
        code: "aborted",
      });
    }
    throw new NoteError(
      action === "load"
        ? "Could not reach the Vouch server to load off-chain item and names. The on-chain debt is still live below."
        : "Could not reach the Vouch server to save off-chain item and names. The on-chain debt is still recorded.",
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
    const unavailable =
      response.status === 503 &&
      serverErrorCode(payload) === "notes_unavailable";
    throw new NoteError(
      serverErrorMessage(payload) ??
        `The off-chain note request failed (HTTP ${response.status}).`,
      {
        code: unavailable ? "unavailable" : "server_error",
        status: response.status,
      },
    );
  }

  if (typeof payload !== "object" || payload === null || !("note" in payload)) {
    throw new NoteError("The note server returned an unexpected response.", {
      code: "bad_response",
    });
  }
  const note = (payload as { note: unknown }).note;
  if (note === null) {
    if (action === "save") {
      throw new NoteError("The note server returned an unexpected response.", {
        code: "bad_response",
      });
    }
    return null;
  }
  return validateNote(note);
}

/** Loads the optional off-chain note for a debt, or null when none was saved. */
export async function fetchDebtNote(
  debtId: bigint | number | string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<DebtNote | null> {
  return requestNote(debtId, { method: "GET" }, "load", options);
}

/** Saves the optional off-chain note for a debt. Never touches the chain. */
export async function saveDebtNote(
  debtId: bigint | number | string,
  input: NoteInput,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<DebtNote> {
  const note = await requestNote(
    debtId,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
    "save",
    options,
  );
  if (note === null) {
    throw new NoteError("The note server returned an unexpected response.", {
      code: "bad_response",
    });
  }
  return note;
}
