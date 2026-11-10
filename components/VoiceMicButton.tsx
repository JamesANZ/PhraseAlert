"use client";

/**
 * @title VoiceMicButton
 * @notice Records microphone audio, converts it to 16 kHz mono WAV, and transcribes via /api/watch/transcribe.
 */
import { useEffect, useRef, useState } from "react";
import { MicIcon } from "@/components/BellIcons";

type VoiceState = "idle" | "requesting" | "recording" | "transcribing";

const MAX_RECORDING_MS = 30_000;
const TARGET_SAMPLE_RATE = 16_000;

interface VoiceMicButtonProps {
  onTranscript: (text: string) => void;
  onStart?: () => void;
  onError?: (message: string) => void;
  disabled?: boolean;
  className?: string;
}

/**
 * @notice Encode Float32 PCM samples into a 16-bit mono WAV Blob.
 */
function encodeWavMono16Bit(samples: Float32Array, sampleRate: number): Blob {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  function writeAscii(offset: number, str: string) {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  }

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + numSamples * 2, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format = 1
  view.setUint16(22, 1, true); // Mono = 1 channel
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(36, "data");
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(
      offset,
      clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff,
      true,
    );
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

/**
 * @notice Convert a recorded MediaRecorder Blob into a 16 kHz mono WAV Blob.
 * @dev Falls back to the original blob if AudioContext decoding is unavailable.
 */
async function toWavBlob(rawBlob: Blob): Promise<Blob> {
  if (typeof window === "undefined") return rawBlob;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return rawBlob;

  const ctx = new AudioCtx();
  try {
    const arrayBuffer = await rawBlob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuffer);
    const offlineLength = Math.max(
      1,
      Math.ceil(decoded.duration * TARGET_SAMPLE_RATE),
    );
    const offline = new OfflineAudioContext(
      1,
      offlineLength,
      TARGET_SAMPLE_RATE,
    );
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    const pcm = rendered.getChannelData(0);
    return encodeWavMono16Bit(pcm, TARGET_SAMPLE_RATE);
  } catch {
    return rawBlob;
  } finally {
    void ctx.close().catch(() => {});
  }
}

export function VoiceMicButton({
  onTranscript,
  onStart,
  onError,
  disabled = false,
  className = "",
}: VoiceMicButtonProps) {
  const [state, setState] = useState<VoiceState>("idle");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function cleanupStream() {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    recorderRef.current = null;
  }

  useEffect(() => {
    return () => {
      cleanupStream();
    };
  }, []);

  async function sendForTranscription(rawBlob: Blob) {
    setState("transcribing");
    try {
      const wavBlob = await toWavBlob(rawBlob);
      const formData = new FormData();
      const ext = wavBlob.type.includes("wav") ? "wav" : "webm";
      formData.append("audio", wavBlob, `voice-alert.${ext}`);

      const res = await fetch("/api/watch/transcribe", {
        method: "POST",
        body: formData,
      });
      const data = (await res.json()) as { text?: string; error?: string };
      if (!res.ok || !data.text) {
        throw new Error(data.error ?? "Failed to transcribe voice alert");
      }
      onTranscript(data.text);
    } catch (err) {
      onError?.(
        err instanceof Error ? err.message : "Failed to transcribe voice alert",
      );
    } finally {
      setState("idle");
    }
  }

  async function startRecording() {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      onError?.("Voice recording is not supported in this browser.");
      return;
    }

    onError?.("");
    onStart?.();
    setState("requesting");

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const mimeType = recorder.mimeType || "audio/webm";
        const recordedBlob = new Blob(chunksRef.current, { type: mimeType });
        chunksRef.current = [];
        cleanupStream();
        if (recordedBlob.size === 0) {
          setState("idle");
          onError?.("Could not hear any speech. Please try speaking again.");
          return;
        }
        void sendForTranscription(recordedBlob);
      };

      recorder.start();
      setState("recording");

      timeoutRef.current = setTimeout(() => {
        if (recorderRef.current && recorderRef.current.state === "recording") {
          recorderRef.current.stop();
        }
      }, MAX_RECORDING_MS);
    } catch (err) {
      cleanupStream();
      setState("idle");
      const isDenied =
        err instanceof DOMException &&
        (err.name === "NotAllowedError" ||
          err.name === "PermissionDeniedError");
      onError?.(
        isDenied
          ? "Microphone access was denied. Enable microphone permission in your browser to dictate an alert."
          : "Could not access microphone.",
      );
    }
  }

  function stopRecording() {
    if (recorderRef.current && recorderRef.current.state === "recording") {
      recorderRef.current.stop();
    } else {
      cleanupStream();
      setState("idle");
    }
  }

  function handleClick() {
    if (state === "requesting" || state === "transcribing" || disabled) return;
    if (state === "recording") {
      stopRecording();
    } else {
      void startRecording();
    }
  }

  const label =
    state === "recording"
      ? "Stop recording and transcribe"
      : state === "requesting"
        ? "Requesting microphone access…"
        : state === "transcribing"
          ? "Transcribing voice alert…"
          : "Dictate alert with voice";

  return (
    <button
      type="button"
      className={`voice-mic-btn${state === "recording" ? " is-recording" : ""}${state === "transcribing" ? " is-transcribing" : ""}${className ? ` ${className}` : ""}`}
      onClick={handleClick}
      disabled={disabled || state === "requesting" || state === "transcribing"}
      aria-label={label}
      aria-pressed={state === "recording"}
      title={label}
    >
      {state === "transcribing" ? (
        <span className="voice-mic-spinner" aria-hidden="true" />
      ) : (
        <MicIcon size={18} recording={state === "recording"} />
      )}
      {state === "recording" && (
        <span className="voice-mic-status">Listening…</span>
      )}
      {state === "transcribing" && (
        <span className="voice-mic-status">Transcribing…</span>
      )}
    </button>
  );
}
