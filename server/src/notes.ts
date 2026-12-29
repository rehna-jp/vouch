import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const NOTE_LIMITS = {
  item: 200,
  sellerName: 80,
  buyerName: 80,
} as const;

export type NoteField = keyof typeof NOTE_LIMITS;
export const NOTE_FIELDS: readonly NoteField[] = ["item", "sellerName", "buyerName"];

export interface NoteValues {
  item: string | null;
  sellerName: string | null;
  buyerName: string | null;
}

export interface DebtNote extends NoteValues {
  debtId: string;
  updatedAt: string;
}

interface StoredNote extends NoteValues {
  updatedAt: string;
}

interface StoreFile {
  version: 1;
  notes: Record<string, StoredNote>;
}

export class NoteInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoteInputError";
  }
}

export class NoteStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoteStoreError";
  }
}

const U64_MAX = 18446744073709551615n;

/** Returns the canonical positive u64 debt id, or null if invalid. */
export function normalizeDebtId(raw: unknown): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const text = String(raw);
  if (!/^[1-9]\d{0,19}$/.test(text)) return null;
  const value = BigInt(text);
  if (value > U64_MAX) return null;
  return value.toString();
}

function normalizeField(value: unknown, field: NoteField): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new NoteInputError(`${field} must be a string or null.`);
  }
  const collapsed = value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (collapsed.length === 0) return null;
  if (collapsed.length > NOTE_LIMITS[field]) {
    throw new NoteInputError(
      `${field} must be ${NOTE_LIMITS[field]} characters or fewer.`,
    );
  }
  return collapsed;
}

const ALLOWED_KEYS = new Set<string>([...NOTE_FIELDS]);

/**
 * Validates an off-chain note request body and returns normalized values.
 * Unknown keys are rejected so typos fail loudly instead of silently vanishing.
 * At least one of item/sellerName/buyerName must be non-empty.
 */
export function normalizeNoteInput(raw: unknown): NoteValues {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new NoteInputError("Send a JSON object with item, sellerName and/or buyerName.");
  }
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!ALLOWED_KEYS.has(key)) {
      throw new NoteInputError(
        `Unknown field "${key}". Allowed fields: item, sellerName, buyerName.`,
      );
    }
  }
  const values: NoteValues = {
    item: normalizeField(record.item, "item"),
    sellerName: normalizeField(record.sellerName, "sellerName"),
    buyerName: normalizeField(record.buyerName, "buyerName"),
  };
  if (values.item === null && values.sellerName === null && values.buyerName === null) {
    throw new NoteInputError("Add at least one of item, sellerName or buyerName.");
  }
  return values;
}

function parseStoreFile(text: string): StoreFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new NoteStoreError("The local off-chain note store file is not valid JSON.");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new NoteStoreError("The local off-chain note store file is not valid JSON.");
  }
  const record = parsed as Record<string, unknown>;
  if (
    record.version !== 1 ||
    typeof record.notes !== "object" ||
    record.notes === null ||
    Array.isArray(record.notes)
  ) {
    throw new NoteStoreError("The local off-chain note store file has an unexpected format.");
  }
  const rawNotes = record.notes as Record<string, unknown>;
  const notes: Record<string, StoredNote> = {};
  for (const [debtId, rawNote] of Object.entries(rawNotes)) {
    if (normalizeDebtId(debtId) === null) continue;
    if (typeof rawNote !== "object" || rawNote === null || Array.isArray(rawNote)) {
      throw new NoteStoreError("The local off-chain note store file has an unexpected format.");
    }
    const noteRecord = rawNote as Record<string, unknown>;
    const item = noteRecord.item;
    const sellerName = noteRecord.sellerName;
    const buyerName = noteRecord.buyerName;
    const updatedAt = noteRecord.updatedAt;
    if (
      (item !== null && typeof item !== "string") ||
      (sellerName !== null && typeof sellerName !== "string") ||
      (buyerName !== null && typeof buyerName !== "string") ||
      typeof updatedAt !== "string"
    ) {
      throw new NoteStoreError("The local off-chain note store file has an unexpected format.");
    }
    notes[debtId] = { item, sellerName, buyerName, updatedAt };
  }
  return { version: 1, notes };
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

export interface NoteStore {
  get(debtId: string): Promise<DebtNote | null>;
  put(debtId: string, input: NoteValues): Promise<DebtNote>;
}

/**
 * Small JSON-file store for off-chain item/name notes keyed by debt id.
 * Writes are serialized in-process and written atomically via a temp file +
 * rename. This is local demo metadata: it is unauthenticated, not on-chain,
 * and not verified by the contract.
 */
export function createNoteStore(options: {
  dataFile: string;
  now?: () => Date;
}): NoteStore {
  const { dataFile } = options;
  const clock = options.now ?? (() => new Date());
  let queue: Promise<unknown> = Promise.resolve();

  function withLock<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task, task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function load(): Promise<StoreFile> {
    let text: string;
    try {
      text = await readFile(dataFile, "utf8");
    } catch (error) {
      if (isNotFound(error)) return { version: 1, notes: {} };
      throw new NoteStoreError("Could not read the local off-chain note store.");
    }
    return parseStoreFile(text);
  }

  async function save(file: StoreFile): Promise<void> {
    const directory = path.dirname(dataFile);
    const tmpFile = path.join(
      directory,
      `.${path.basename(dataFile)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`,
    );
    try {
      await mkdir(directory, { recursive: true });
      await writeFile(tmpFile, `${JSON.stringify(file, null, 2)}\n`, "utf8");
      await rename(tmpFile, dataFile);
    } catch (error) {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? (error as { code?: unknown }).code
          : undefined;
      if (code === "EROFS" || code === "EACCES" || code === "EPERM") {
        throw new NoteStoreError(
          "Off-chain notes cannot be written on this deployment because its filesystem is read-only. On-chain debt data is unaffected; run locally with `npm run demo` to use off-chain notes.",
        );
      }
      throw new NoteStoreError("Could not save the local off-chain note store.");
    }
  }

  return {
    async get(debtId: string): Promise<DebtNote | null> {
      const canonical = normalizeDebtId(debtId);
      if (canonical === null) throw new NoteInputError("Invalid debt id.");
      return withLock(async () => {
        const file = await load();
        const stored = file.notes[canonical];
        if (!stored) return null;
        return {
          debtId: canonical,
          item: stored.item,
          sellerName: stored.sellerName,
          buyerName: stored.buyerName,
          updatedAt: stored.updatedAt,
        };
      });
    },

    async put(debtId: string, input: NoteValues): Promise<DebtNote> {
      const canonical = normalizeDebtId(debtId);
      if (canonical === null) throw new NoteInputError("Invalid debt id.");
      return withLock(async () => {
        const file = await load();
        const stored: StoredNote = {
          item: input.item,
          sellerName: input.sellerName,
          buyerName: input.buyerName,
          updatedAt: clock().toISOString(),
        };
        file.notes[canonical] = stored;
        await save(file);
        return { debtId: canonical, ...stored };
      });
    },
  };
}
