import { MAX_AI_MESSAGE_LENGTH } from "./ai";

/** Client-side recording cap; the server also caps the uploaded audio size. */
export const MAX_RECORDING_SECONDS = 30;
/** Matches the server's raw audio upload cap (2 MiB). */
export const MAX_AUDIO_BYTES = 2 * 1024 * 1024;

const RECORDER_MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
] as const;

export class VoiceError extends Error {
  readonly code: string;
  readonly status?: number;

  constructor(message: string, options: { code: string; status?: number }) {
    super(message);
    this.name = "VoiceError";
    this.code = options.code;
    this.status = options.status;
  }
}

export interface TranscriptionResponse {
  text: string;
  model: string;
}

/** Picks the first MediaRecorder MIME type the browser supports, or null. */
export function pickRecorderMimeType(
  isTypeSupported: (mime: string) => boolean,
): string | null {
  for (const mime of RECORDER_MIME_CANDIDATES) {
    if (isTypeSupported(mime)) return mime;
  }
  return null;
}

/** Maps getUserMedia / MediaRecorder failures to plain-language messages. */
export function micErrorMessage(error: unknown): string {
  const name =
    typeof error === "object" && error !== null && "name" in error
      ? String((error as { name?: unknown }).name)
      : "";
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return "Microphone permission was denied. Allow microphone access for this site in your browser settings, then try again, or type your message instead.";
    case "NotFoundError":
    case "DevicesNotFoundError":
      return "No microphone was found. Connect one and try again, or type your message instead.";
    case "NotReadableError":
    case "TrackStartError":
      return "The microphone could not be started (it may be in use by another app). Close other apps and try again, or type your message instead.";
    case "OverconstrainedError":
      return "No microphone matches the requested audio settings. Try another device or type your message instead.";
    case "AbortError":
      return "Microphone access was interrupted. Try again or type your message instead.";
    default:
      return "Could not start the microphone. Check your browser's microphone permission and try again, or type your message instead.";
  }
}

/**
 * Adds a transcript to the seller-editable message box, separated from any
 * existing text and capped at the server's message limit.
 */
export function appendTranscript(
  existing: string,
  transcript: string,
  maxLength: number = MAX_AI_MESSAGE_LENGTH,
): string {
  const clean = transcript.replace(/\s+/g, " ").trim();
  if (!clean) return existing;
  const base = existing.trimEnd();
  const combined = base.length > 0 ? `${base} ${clean}` : clean;
  return combined.slice(0, maxLength);
}

/**
 * Sends a short recording to the local server as raw audio and returns the
 * transcript. Groq's key stays server-side; this only returns text.
 */
export async function transcribeRecording(
  audio: Blob,
  options: {
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
  } = {},
): Promise<TranscriptionResponse> {
  if (audio.size === 0) {
    throw new VoiceError(
      "No audio was recorded. Try again and speak after recording starts.",
      { code: "empty_audio" },
    );
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    throw new VoiceError(
      "That recording is too long. Keep it under 30 seconds and try again.",
      { code: "too_large" },
    );
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const signal = options.signal ?? AbortSignal.timeout(40_000);
  const contentType = audio.type || "audio/webm";

  let response: Response;
  try {
    response = await fetchImpl("/api/transcribe", {
      method: "POST",
      headers: { "Content-Type": contentType },
      body: audio,
      signal,
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new VoiceError(
        "The transcription timed out. Try again or type your message.",
        { code: "timeout" },
      );
    }
    throw new VoiceError(
      "Could not reach the Vouch server for voice input. You can still type your message.",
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
      typeof (payload as { error?: { message?: unknown } }).error?.message ===
        "string"
        ? (payload as { error: { message: string } }).error.message
        : null;
    throw new VoiceError(
      serverMessage ??
        `Transcription failed (HTTP ${response.status}). Try again or type your message.`,
      { code: "server_error", status: response.status },
    );
  }

  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new VoiceError(
      "The voice server returned an unexpected response. Try again or type your message.",
      { code: "bad_response" },
    );
  }
  const record = payload as Record<string, unknown>;
  if (typeof record.text !== "string" || record.text.trim().length === 0) {
    throw new VoiceError(
      "The voice server returned an empty transcription. Try again or type your message.",
      { code: "bad_response" },
    );
  }
  return {
    text: record.text.replace(/\s+/g, " ").trim(),
    model: typeof record.model === "string" ? record.model : "",
  };
}
