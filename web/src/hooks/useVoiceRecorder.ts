import { useCallback, useEffect, useRef, useState } from "react";
import {
  MAX_RECORDING_SECONDS,
  VoiceError,
  micErrorMessage,
  pickRecorderMimeType,
  transcribeRecording,
} from "../lib/audio";

export type VoiceState = "idle" | "starting" | "recording" | "transcribing";

export interface VoiceRecorder {
  state: VoiceState;
  busy: boolean;
  elapsedSeconds: number;
  error: string | null;
  start: () => void;
  stop: () => void;
  clearError: () => void;
}

/**
 * Records a short voice clip in the browser with MediaRecorder, auto-stops at
 * MAX_RECORDING_SECONDS, releases the microphone immediately, and sends the
 * clip to the Vouch server for Groq transcription. It only returns text to
 * the callback; it never parses, creates, signs or moves anything.
 */
export function useVoiceRecorder(options: {
  onTranscript: (text: string) => void;
  disabled: boolean;
}): VoiceRecorder {
  const { disabled } = options;
  const [state, setState] = useState<VoiceState>("idle");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const onTranscriptRef = useRef(options.onTranscript);
  onTranscriptRef.current = options.onTranscript;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const releaseStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const stopRecording = useCallback(() => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== "recording") return;
    clearTimer();
    setState("transcribing");
    recorder.stop();
  }, [clearTimer]);

  const start = useCallback(async () => {
    if (disabled || state !== "idle") return;
    setError(null);

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function" ||
      typeof MediaRecorder === "undefined"
    ) {
      setError(
        "Voice input is not supported in this browser, or the page is not on HTTPS/localhost. Type your message instead.",
      );
      return;
    }

    setState("starting");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch (permissionError) {
      if (mountedRef.current) {
        setError(micErrorMessage(permissionError));
        setState("idle");
      }
      return;
    }

    if (!mountedRef.current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    streamRef.current = stream;
    chunksRef.current = [];

    let recorder: MediaRecorder;
    try {
      const mimeType = pickRecorderMimeType((type) =>
        MediaRecorder.isTypeSupported(type),
      );
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    } catch {
      releaseStream();
      setError(
        "Could not start audio recording in this browser. Type your message instead.",
      );
      setState("idle");
      return;
    }

    recorderRef.current = recorder;
    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onerror = () => {
      clearTimer();
      releaseStream();
      recorder.onstop = null;
      recorderRef.current = null;
      chunksRef.current = [];
      if (mountedRef.current) {
        setError(
          "Recording failed in the browser. Try again or type your message.",
        );
        setState("idle");
      }
    };
    recorder.onstop = () => {
      clearTimer();
      releaseStream();
      recorderRef.current = null;
      if (!mountedRef.current) return;

      const audio = new Blob(chunksRef.current, {
        type: recorder.mimeType || "audio/webm",
      });
      chunksRef.current = [];
      if (audio.size === 0) {
        setError(
          "No audio was recorded. Try again and speak after recording starts.",
        );
        setState("idle");
        return;
      }

      setState("transcribing");
      void transcribeRecording(audio)
        .then((result) => {
          if (!mountedRef.current) return;
          onTranscriptRef.current(result.text);
          setState("idle");
        })
        .catch((transcribeError: unknown) => {
          if (!mountedRef.current) return;
          setError(
            transcribeError instanceof VoiceError
              ? transcribeError.message
              : "Voice transcription failed. Try again or type your message.",
          );
          setState("idle");
        });
    };

    try {
      recorder.start();
    } catch {
      recorderRef.current = null;
      releaseStream();
      setError(
        "Could not start audio recording in this browser. Type your message instead.",
      );
      setState("idle");
      return;
    }

    startedAtRef.current = Date.now();
    setElapsedSeconds(0);
    setState("recording");
    timerRef.current = window.setInterval(() => {
      const seconds = Math.floor((Date.now() - startedAtRef.current) / 1000);
      if (!mountedRef.current) return;
      setElapsedSeconds(Math.min(seconds, MAX_RECORDING_SECONDS));
      if (seconds >= MAX_RECORDING_SECONDS) {
        stopRecording();
      }
    }, 250);
  }, [clearTimer, disabled, releaseStream, state, stopRecording]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
      const recorder = recorderRef.current;
      if (recorder) {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;
        if (recorder.state !== "inactive") {
          try {
            recorder.stop();
          } catch {
            // The recorder may already be stopping.
          }
        }
        recorderRef.current = null;
      }
      releaseStream();
      chunksRef.current = [];
    };
  }, [clearTimer, releaseStream]);

  const clearError = useCallback(() => setError(null), []);

  return {
    state,
    busy: state !== "idle",
    elapsedSeconds,
    error,
    start: () => void start(),
    stop: stopRecording,
    clearError,
  };
}
