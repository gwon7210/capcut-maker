"""ffmpeg/ffprobe wrappers: metadata, playback audio, waveform peaks,
silence detection."""

import array
import json
import subprocess
from dataclasses import dataclass
from pathlib import Path

from .silence import Span, parse_silencedetect

PEAK_SAMPLE_RATE = 8000


@dataclass
class MediaMeta:
    duration: float
    width: int
    height: int
    fps: float
    has_audio: bool


def probe(path: Path) -> MediaMeta:
    out = subprocess.run(
        [
            "ffprobe", "-v", "error",
            "-print_format", "json",
            "-show_format", "-show_streams",
            str(path),
        ],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    data = json.loads(out)
    duration = float(data["format"]["duration"])
    video = next(
        (s for s in data["streams"] if s["codec_type"] == "video"), None
    )
    has_audio = any(s["codec_type"] == "audio" for s in data["streams"])
    width = height = 0
    fps = 30.0
    if video:
        width = int(video.get("width", 0))
        height = int(video.get("height", 0))
        num, _, den = video.get("avg_frame_rate", "30/1").partition("/")
        if den and float(den) != 0:
            fps = float(num) / float(den)
    return MediaMeta(duration, width, height, fps, has_audio)


def extract_audio(src: Path, dst_mp3: Path) -> None:
    """Mono 128k mp3 used for both browser playback and silence detection."""
    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error",
            "-i", str(src),
            "-vn", "-ac", "1", "-b:a", "128k",
            str(dst_mp3),
        ],
        check=True,
        capture_output=True,
    )


def extract_peaks(src: Path, points: int) -> list[float]:
    """Downsampled max-abs waveform peaks, normalized to 0..1."""
    raw = subprocess.run(
        [
            "ffmpeg", "-v", "error",
            "-i", str(src),
            "-vn", "-ac", "1", "-ar", str(PEAK_SAMPLE_RATE),
            "-f", "f32le", "-",
        ],
        check=True,
        capture_output=True,
    ).stdout
    samples = array.array("f")
    samples.frombytes(raw[: len(raw) - len(raw) % 4])
    n = len(samples)
    if n == 0:
        return [0.0] * points

    peaks = [0.0] * points
    bucket_size = max(1, n // points)
    for i, s in enumerate(samples):
        b = min(i // bucket_size, points - 1)
        a = abs(s)
        if a > peaks[b]:
            peaks[b] = a
    top = max(peaks)
    if top > 0:
        peaks = [p / top for p in peaks]
    return peaks


def detect_silences(
    audio: Path, noise_db: float, min_silence: float, duration: float
) -> list[Span]:
    stderr = subprocess.run(
        [
            "ffmpeg", "-v", "info", "-nostats",
            "-i", str(audio),
            "-vn",
            "-af", f"silencedetect=noise={noise_db}dB:d={min_silence}",
            "-f", "null", "-",
        ],
        check=True,
        capture_output=True,
        text=True,
    ).stderr
    return parse_silencedetect(stderr, duration)
