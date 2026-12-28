import assert from "node:assert/strict";
import { test } from "node:test";
import { GroqError, MAX_MESSAGE_LENGTH } from "./parse.js";
import {
  DEFAULT_TRANSCRIBE_MODEL,
  GROQ_TRANSCRIPTION_ENDPOINT,
  MAX_AUDIO_BYTES,
  buildTranscriptionFormData,
  normalizeAudioContentType,
  transcribeAudioWithGroq,
} from "./transcribe.js";

const WEBM = { mime: "audio/webm", extension: "webm" };
const AUDIO = new Uint8Array([1, 2, 3, 4, 5]);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("normalizeAudioContentType accepts browser formats and strips codecs params", () => {
  assert.deepEqual(normalizeAudioContentType("audio/webm;codecs=opus"), WEBM);
  assert.deepEqual(normalizeAudioContentType("audio/ogg; codecs=opus"), {
    mime: "audio/ogg",
    extension: "ogg",
  });
  assert.deepEqual(normalizeAudioContentType("audio/mp4"), {
    mime: "audio/mp4",
    extension: "mp4",
  });
  assert.deepEqual(normalizeAudioContentType("Audio/MPEG"), {
    mime: "audio/mpeg",
    extension: "mp3",
  });
  assert.equal(normalizeAudioContentType("application/json"), null);
  assert.equal(normalizeAudioContentType("multipart/form-data; boundary=x"), null);
  assert.equal(normalizeAudioContentType(undefined), null);
});

test("buildTranscriptionFormData sends Groq's file, model and response format", () => {
  const form = buildTranscriptionFormData({
    audio: AUDIO,
    format: { mime: "audio/webm", extension: "webm" },
    model: DEFAULT_TRANSCRIBE_MODEL,
  });
  assert.equal(form.get("model"), "whisper-large-v3-turbo");
  assert.equal(form.get("response_format"), "json");
  assert.equal(form.get("temperature"), "0");
  const file = form.get("file");
  assert.ok(file instanceof Blob);
  assert.equal((file as File).name, "recording.webm");
  assert.equal((file as File).type, "audio/webm");
  assert.equal(file.size, AUDIO.length);
});

test("transcribeAudioWithGroq sends the key server-side and returns trimmed text", async () => {
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    capturedUrl = String(url);
    capturedInit = init;
    return jsonResponse({ text: "  Sam owes   25 USDC for lunch  " });
  }) as typeof fetch;

  const result = await transcribeAudioWithGroq({
    audio: AUDIO,
    format: WEBM,
    apiKey: "test-secret-key",
    model: DEFAULT_TRANSCRIBE_MODEL,
    fetchImpl: fakeFetch,
  });

  assert.equal(capturedUrl, GROQ_TRANSCRIPTION_ENDPOINT);
  assert.equal(capturedInit?.method, "POST");
  const headers = new Headers(capturedInit?.headers);
  assert.equal(headers.get("authorization"), "Bearer test-secret-key");
  assert.ok(capturedInit?.body instanceof FormData);
  assert.equal(result.text, "Sam owes 25 USDC for lunch");
  assert.equal(result.model, DEFAULT_TRANSCRIBE_MODEL);
  assert.ok(!JSON.stringify(result).includes("test-secret-key"));
});

test("transcribeAudioWithGroq rejects empty or malformed transcripts without rerunning text through other code", async () => {
  for (const payload of [{}, { text: 123 }, { text: "   " }]) {
    await assert.rejects(
      () =>
        transcribeAudioWithGroq({
          audio: AUDIO,
          format: WEBM,
          apiKey: "secret-key",
          model: DEFAULT_TRANSCRIBE_MODEL,
          fetchImpl: (async () => jsonResponse(payload)) as typeof fetch,
        }),
      (error: unknown) => {
        assert.ok(error instanceof GroqError);
        assert.equal(error.code, "bad_output");
        assert.equal(error.status, payload.text === "   " ? 422 : 502);
        return true;
      },
    );
  }

  await assert.rejects(
    () =>
      transcribeAudioWithGroq({
        audio: AUDIO,
        format: WEBM,
        apiKey: "secret-key",
        model: DEFAULT_TRANSCRIBE_MODEL,
        fetchImpl: (async () => new Response("not json", { status: 200 })) as typeof fetch,
      }),
    (error: unknown) => error instanceof GroqError && error.code === "bad_output",
  );
});

test("transcribeAudioWithGroq caps transcripts at the message limit", async () => {
  const result = await transcribeAudioWithGroq({
    audio: AUDIO,
    format: WEBM,
    apiKey: "secret-key",
    model: DEFAULT_TRANSCRIBE_MODEL,
    fetchImpl: (async () => jsonResponse({ text: "x".repeat(MAX_MESSAGE_LENGTH + 500) })) as typeof fetch,
  });
  assert.equal(result.text.length, MAX_MESSAGE_LENGTH);
});

test("transcribeAudioWithGroq maps upstream HTTP errors without leaking the key", async () => {
  const cases: Array<{ status: number; expectedStatus: number; pattern: RegExp }> = [
    { status: 401, expectedStatus: 502, pattern: /API key/ },
    { status: 403, expectedStatus: 502, pattern: /API key/ },
    { status: 429, expectedStatus: 503, pattern: /rate limit/ },
    { status: 404, expectedStatus: 502, pattern: /GROQ_TRANSCRIBE_MODEL/ },
    { status: 400, expectedStatus: 502, pattern: /rejected the audio/ },
    { status: 413, expectedStatus: 413, pattern: /too large/ },
    { status: 500, expectedStatus: 502, pattern: /unavailable/ },
  ];
  for (const item of cases) {
    await assert.rejects(
      () =>
        transcribeAudioWithGroq({
          audio: AUDIO,
          format: WEBM,
          apiKey: "secret-key",
          model: DEFAULT_TRANSCRIBE_MODEL,
          fetchImpl: (async () =>
            jsonResponse({ error: { message: "upstream secret-key" } }, item.status)) as typeof fetch,
        }),
      (error: unknown) => {
        assert.ok(error instanceof GroqError);
        assert.equal(error.status, item.expectedStatus);
        assert.match(error.message, item.pattern);
        assert.ok(!error.message.includes("secret-key"));
        return true;
      },
    );
  }
});

test("transcribeAudioWithGroq maps network and timeout failures to honest errors", async () => {
  await assert.rejects(
    () =>
      transcribeAudioWithGroq({
        audio: AUDIO,
        format: WEBM,
        apiKey: "secret-key",
        model: DEFAULT_TRANSCRIBE_MODEL,
        fetchImpl: (async () => {
          throw new TypeError("fetch failed");
        }) as typeof fetch,
      }),
    (error: unknown) =>
      error instanceof GroqError &&
      error.status === 502 &&
      /Could not reach Groq/.test(error.message),
  );

  await assert.rejects(
    () =>
      transcribeAudioWithGroq({
        audio: AUDIO,
        format: WEBM,
        apiKey: "secret-key",
        model: DEFAULT_TRANSCRIBE_MODEL,
        fetchImpl: (async () => {
          throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
        }) as typeof fetch,
      }),
    (error: unknown) =>
      error instanceof GroqError &&
      error.code === "upstream_timeout" &&
      error.status === 504,
  );
});

test("MAX_AUDIO_BYTES is a hard 2 MiB server cap", () => {
  assert.equal(MAX_AUDIO_BYTES, 2 * 1024 * 1024);
});
