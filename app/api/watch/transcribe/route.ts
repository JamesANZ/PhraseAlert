/**
 * @title POST /api/watch/transcribe
 * @notice Transcribes recorded voice audio into an alert phrase using Hugging Face Whisper.
 * @dev Accepts multipart/form-data with an `audio` Blob up to 4 MB.
 */
import { NextResponse } from "next/server";
import { transcribeAudio } from "@/lib/inference";

const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

/**
 * @notice Transcribe an uploaded audio file or blob.
 * @return 200 { text: string } | 400 validation or transcription error
 */
export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const audio = formData.get("audio");

    if (!(audio instanceof Blob) || audio.size === 0) {
      return NextResponse.json(
        { error: "No audio recording was received." },
        { status: 400 },
      );
    }

    if (audio.size > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        {
          error:
            "Recording is too large. Please keep voice alerts under 30 seconds.",
        },
        { status: 400 },
      );
    }

    const mime = audio.type.split(";")[0]?.trim().toLowerCase() ?? "";
    if (
      mime &&
      !mime.startsWith("audio/") &&
      mime !== "application/octet-stream"
    ) {
      return NextResponse.json(
        { error: "Unsupported audio format." },
        { status: 400 },
      );
    }

    const { text } = await transcribeAudio(audio);
    if (!text) {
      return NextResponse.json(
        { error: "Could not hear any speech. Please try speaking again." },
        { status: 400 },
      );
    }

    return NextResponse.json({ text });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to transcribe voice alert";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
