import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_RECORDING_SECONDS,
  VoiceError,
  appendTranscript,
  micErrorMessage,
  pickRecorderMimeType,
  transcribeRecording,
} from "./audio";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("MAX_RECORDING_SECONDS caps recordings at 30 seconds", () => {
  assert.equal(MAX_RECORDING_SECONDS, 30);
});

test("pickRecorderMimeType chooses the first supported browser format or null", () => {
  assert.equal(
    pickRecorderMimeType((mime) => mime === "audio/webm;codecs=opus"),
    "audio/webm;codecs=opus",
  );
  assert.equal(
    pickRecorderMimeType((mime) => mime === "audio/webm" || mime === "audio/mp4"),
    "audio/webm",
  );
  assert.equal(pickRecorderMimeType((mime) => mime === "audio/mp4"), "audio/mp4");
  assert.equal(pickRecorderMimeType(() => false), null);
});

test("micErrorMessage explains denied permission and missing hardware", () => {
  assert.match(
    micErrorMessage(Object.assign(new Error("denied"), { name: "NotAllowedError" })),
    /permission was denied/i,
  );
  assert.match(
    micErrorMessage(Object.assign(new Error("denied"), { name: "PermissionDeniedError" })),
    /permission was denied/i,
  );
  assert.match(
    micErrorMessage(Object.assign(new Error("none"), { name: "NotFoundError" })),
    /No microphone was found/i,
  );
  assert.match(
    micErrorMessage(Object.assign(new Error("busy"), { name: "NotReadableError" })),
    /could not be started/i,
  );
  assert.match(micErrorMessage(new Error("weird")), /Could not start the microphone/i);
  assert.match(micErrorMessage(null), /Could not start the microphone/i);
});

test("appendTranscript appends to existing text and enforces the message cap", () => {
  assert.equal(appendTranscript("", "  Sam owes  25 USDC  "), "Sam owes 25 USDC");
  assert.equal(appendTranscript("Buyer GABC", "25 USDC"), "Buyer GABC 25 USDC");
  assert.equal(appendTranscript("Buyer  ", "   "), "Buyer  ");
  assert.equal(appendTranscript("abcdef", "ghijkl", 8), "abcdef g");
});

test("transcribeRecording sends the raw clip and returns the transcript", async () => {
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    capturedUrl = String(url);
    capturedInit = init;
    return jsonResponse({ text: " Laptop   repair 25 USDC ", model: "whisper-large-v3-turbo" });
  }) as typeof fetch;

  const audio = new Blob([new Uint8Array([1, 2, 3])], { type: "audio/webm;codecs=opus" });
  const result = await transcribeRecording(audio, { fetchImpl: fakeFetch });

  assert.equal(capturedUrl, "/api/transcribe");
  assert.equal(capturedInit?.method, "POST");
  const headers = new Headers(capturedInit?.headers);
  assert.equal(headers.get("content-type"), "audio/webm;codecs=opus");
  assert.ok(capturedInit?.body instanceof Blob);
  assert.equal((capturedInit?.body as Blob).size, 3);
  assert.deepEqual(result, {
    text: "Laptop repair 25 USDC",
    model: "whisper-large-v3-turbo",
  });
});

test("transcribeRecording rejects empty and too-large clips before calling the server", async () => {
  let calls = 0;
  const fakeFetch = (async () => {
    calls += 1;
    return jsonResponse({ text: "x", model: "m" });
  }) as typeof fetch;

  await assert.rejects(
    () => transcribeRecording(new Blob([], { type: "audio/webm" }), { fetchImpl: fakeFetch }),
    (error: unknown) => error instanceof VoiceError && error.code === "empty_audio",
  );
  const huge = new Blob([new Uint8Array(2 * 1024 * 1024 + 1)], { type: "audio/webm" });
  await assert.rejects(
    () => transcribeRecording(huge, { fetchImpl: fakeFetch }),
    (error: unknown) => error instanceof VoiceError && error.code === "too_large",
  );
  assert.equal(calls, 0);
});

test("transcribeRecording surfaces server errors and network failures honestly", async () => {
  const audio = new Blob([new Uint8Array([1, 2])], { type: "audio/webm" });

  const notConfigured = (async () =>
    jsonResponse(
      {
        error: {
          code: "not_configured",
          message: "Voice transcription is not configured on the server. Add GROQ_API_KEY to server/.env.",
        },
      },
      503,
    )) as typeof fetch;
  await assert.rejects(
    () => transcribeRecording(audio, { fetchImpl: notConfigured }),
    (error: unknown) =>
      error instanceof VoiceError &&
      error.code === "server_error" &&
      error.status === 503 &&
      /GROQ_API_KEY/.test(error.message),
  );

  const unreachable = (async () => {
    throw new TypeError("Failed to fetch");
  }) as typeof fetch;
  await assert.rejects(
    () => transcribeRecording(audio, { fetchImpl: unreachable }),
    (error: unknown) =>
      error instanceof VoiceError &&
      error.code === "unreachable" &&
      /type your message/.test(error.message),
  );

  const timeout = (async () => {
    throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
  }) as typeof fetch;
  await assert.rejects(
    () => transcribeRecording(audio, { fetchImpl: timeout }),
    (error: unknown) => error instanceof VoiceError && error.code === "timeout",
  );
});

test("transcribeRecording rejects malformed or empty success responses", async () => {
  const audio = new Blob([new Uint8Array([1, 2])], { type: "audio/webm" });
  for (const payload of [null, [], {}, { text: "" }, { text: "   " }, { text: 42 }]) {
    const fakeFetch = (async () => jsonResponse(payload)) as typeof fetch;
    await assert.rejects(
      () => transcribeRecording(audio, { fetchImpl: fakeFetch }),
      (error: unknown) => error instanceof VoiceError && error.code === "bad_response",
    );
  }
});
