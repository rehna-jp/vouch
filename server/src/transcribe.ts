import { GroqError, MAX_MESSAGE_LENGTH } from "./parse.js";

/**
 * Current Groq speech-to-text models documented at
 * https://console.groq.com/docs/speech-to-text (checked 2026-12-28):
 * `whisper-large-v3-turbo` (fast, low cost, multilingual) and
 * `whisper-large-v3` (highest accuracy, multilingual).
 */
export const DEFAULT_TRANSCRIBE_MODEL = "whisper-large-v3-turbo";
export const GROQ_TRANSCRIPTION_ENDPOINT =
  "https://api.groq.com/openai/v1/audio/transcriptions";

/** Hard server-side cap for one voice recording upload (raw audio bytes). */
export const MAX_AUDIO_BYTES = 2 * 1024 * 1024;

export interface AudioFormat {
  mime: string;
  extension: string;
}

const AUDIO_FORMATS: Record<string, AudioFormat> = {
  "audio/webm": { mime: "audio/webm", extension: "webm" },
  "audio/ogg": { mime: "audio/ogg", extension: "ogg" },
  "audio/mp4": { mime: "audio/mp4", extension: "mp4" },
  "audio/m4a": { mime: "audio/m4a", extension: "m4a" },
  "audio/x-m4a": { mime: "audio/m4a", extension: "m4a" },
  "audio/mpeg": { mime: "audio/mpeg", extension: "mp3" },
  "audio/mp3": { mime: "audio/mpeg", extension: "mp3" },
  "audio/wav": { mime: "audio/wav", extension: "wav" },
  "audio/x-wav": { mime: "audio/wav", extension: "wav" },
  "audio/wave": { mime: "audio/wav", extension: "wav" },
  "audio/flac": { mime: "audio/flac", extension: "flac" },
  "audio/x-flac": { mime: "audio/flac", extension: "flac" },
};

/**
 * Parses an audio Content-Type (ignoring parameters such as `codecs=opus`)
 * and returns the supported Groq upload format, or null if unsupported.
 */
export function normalizeAudioContentType(
  header: string | string[] | undefined,
): AudioFormat | null {
  const raw = Array.isArray(header) ? header[0] : header;
  if (typeof raw !== "string") return null;
  const base = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  return AUDIO_FORMATS[base] ?? null;
}

export interface TranscribeResult {
  text: string;
  model: string;
}

/** Builds the multipart form body Groq expects for transcriptions. */
export function buildTranscriptionFormData(input: {
  audio: Uint8Array;
  format: AudioFormat;
  model: string;
}): FormData {
  const form = new FormData();
  const bytes = new Uint8Array(input.audio);
  const file = new Blob([bytes], { type: input.format.mime });
  form.append("file", file, `recording.${input.format.extension}`);
  form.append("model", input.model);
  form.append("response_format", "json");
  form.append("temperature", "0");
  return form;
}

function transcriptionErrorMessageForStatus(
  status: number,
  model: string,
): GroqError {
  if (status === 401 || status === 403) {
    return new GroqError(
      "Groq rejected the server's API key. Check GROQ_API_KEY in server/.env and restart the server.",
      { code: "upstream_error", status: 502 },
    );
  }
  if (status === 429) {
    return new GroqError(
      "Groq's rate limit was reached. Wait a moment and try again.",
      { code: "upstream_error", status: 503 },
    );
  }
  if (status === 404) {
    return new GroqError(
      `Groq did not find the speech-to-text model (${model}). Check GROQ_TRANSCRIBE_MODEL in server/.env.`,
      { code: "upstream_error", status: 502 },
    );
  }
  if (status === 413) {
    return new GroqError(
      "The recording is too large for Groq. Keep it shorter and try again.",
      { code: "upstream_error", status: 413 },
    );
  }
  if (status === 400 || status === 422) {
    return new GroqError(
      "Groq rejected the audio recording. Record again or type your message instead.",
      { code: "upstream_error", status: 502 },
    );
  }
  return new GroqError(
    "Groq speech-to-text is unavailable right now. Try again in a moment or type your message.",
    { code: "upstream_error", status: 502 },
  );
}

/**
 * Sends a short browser recording to Groq speech-to-text. The API key stays
 * server-side and the audio is not stored by Vouch; callers get only text.
 */
export async function transcribeAudioWithGroq(input: {
  audio: Uint8Array;
  format: AudioFormat;
  apiKey: string;
  model: string;
  fetchImpl: typeof fetch;
}): Promise<TranscribeResult> {
  const form = buildTranscriptionFormData({
    audio: input.audio,
    format: input.format,
    model: input.model,
  });

  let response: Response;
  try {
    response = await input.fetchImpl(GROQ_TRANSCRIPTION_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
      },
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new GroqError(
        "The transcription request timed out. Try again or type your message.",
        { code: "upstream_timeout", status: 504 },
      );
    }
    throw new GroqError(
      "Could not reach Groq from the Vouch server. Try again or type your message.",
      { code: "upstream_error", status: 502 },
    );
  }

  if (!response.ok) {
    throw transcriptionErrorMessageForStatus(response.status, input.model);
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new GroqError(
      "Groq returned an invalid transcription. Try again or type your message.",
      { code: "bad_output", status: 502 },
    );
  }
  const rawText = (payload as Record<string, unknown>).text;
  if (typeof rawText !== "string") {
    throw new GroqError(
      "Groq returned an invalid transcription. Try again or type your message.",
      { code: "bad_output", status: 502 },
    );
  }
  const text = rawText.replace(/\s+/g, " ").trim();
  if (text.length === 0) {
    throw new GroqError(
      "I could not hear any speech in that recording. Try again closer to the microphone, or type your message.",
      { code: "bad_output", status: 422 },
    );
  }
  return { text: text.slice(0, MAX_MESSAGE_LENGTH), model: input.model };
}
