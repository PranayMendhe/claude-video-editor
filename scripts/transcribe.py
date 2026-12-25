#!/usr/bin/env python3
"""faster-whisper CLI wrapper producing word-level timestamp transcripts.

Usage:
    python scripts/transcribe.py --input raw/clip.mp4 [--output work/clip/transcript.json] \
        [--model tiny|base|small] [--device cpu] [--compute-type int8]

Writes a JSON file shaped as:
    {
      "language": "en",
      "duration": 123.45,
      "words": [{"word": "Hello", "start": 0.12, "end": 0.45, "probability": 0.98}, ...],
      "segments": [{"id": 0, "start": 0.0, "end": 4.2, "text": "Hello there."}, ...]
    }
"""
import argparse
import json
import os
import subprocess
import sys

import numpy as np


def parse_args():
    parser = argparse.ArgumentParser(description="Transcribe audio/video with word-level timestamps.")
    parser.add_argument("--input", required=True, help="Path to the input audio/video file.")
    parser.add_argument(
        "--output",
        default=None,
        help="Path to write transcript.json (defaults to work/<slug>/transcript.json).",
    )
    parser.add_argument("--model", default="small", choices=["tiny", "base", "small"], help="faster-whisper model size.")
    parser.add_argument("--device", default="cpu", help="Inference device (cpu by default; free/local-only).")
    parser.add_argument("--compute-type", default="int8", help="faster-whisper compute type (e.g. int8, float32).")
    parser.add_argument("--language", default=None, help="Force a language code instead of auto-detecting.")
    return parser.parse_args()


def decode_audio(input_path):
    """Decode to 16kHz mono float32 PCM via ffmpeg, bypassing faster_whisper's
    PyAV-based decode_audio (broken on PyAV >= 15: 'open() got an unexpected
    keyword argument metadata_errors')."""
    proc = subprocess.run(
        ["ffmpeg", "-nostdin", "-i", input_path, "-f", "f32le", "-ac", "1", "-ar", "16000", "-vn", "pipe:1"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg failed to decode {input_path}: {proc.stderr.decode(errors='replace')}")
    return np.frombuffer(proc.stdout, dtype=np.float32)


def default_output_path(input_path):
    slug = os.path.splitext(os.path.basename(input_path))[0]
    return os.path.join("work", slug, "transcript.json")


def main():
    args = parse_args()

    if not os.path.isfile(args.input):
        print(f"error: input file not found: {args.input}", file=sys.stderr)
        return 1

    output_path = args.output or default_output_path(args.input)

    from faster_whisper import WhisperModel

    audio = decode_audio(args.input)

    model = WhisperModel(args.model, device=args.device, compute_type=args.compute_type)
    segments_iter, info = model.transcribe(
        audio,
        language=args.language,
        word_timestamps=True,
        vad_filter=True,
    )

    words = []
    segments = []
    for seg_id, segment in enumerate(segments_iter):
        segments.append(
            {
                "id": seg_id,
                "start": round(segment.start, 3),
                "end": round(segment.end, 3),
                "text": segment.text.strip(),
            }
        )
        for word in segment.words or []:
            words.append(
                {
                    "word": word.word.strip(),
                    "start": round(word.start, 3),
                    "end": round(word.end, 3),
                    "probability": round(float(word.probability), 4),
                }
            )

    transcript = {
        "language": info.language,
        "duration": round(info.duration, 3),
        "words": words,
        "segments": segments,
    }

    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(transcript, f, indent=2)
        f.write("\n")

    print(f"Wrote {len(words)} words across {len(segments)} segments to {output_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
