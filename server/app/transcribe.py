"""Local speech-to-text via faster-whisper, with word-level timestamps.

Transcription of a 20-minute video takes minutes, so the server runs it in a
background thread; progress and results are persisted as files next to the
upload so the frontend can poll.
"""

import json
import os
from collections.abc import Callable
from pathlib import Path

_model_cache: dict[str, object] = {}

STATUS_FILE = "transcript_status.json"
TRANSCRIPT_FILE = "transcript.json"


def _get_model(name: str):
    if name not in _model_cache:
        from faster_whisper import WhisperModel

        _model_cache[name] = WhisperModel(name, compute_type="int8")
    return _model_cache[name]


def transcribe_audio(
    audio: Path, on_progress: Callable[[float], None] | None = None
) -> dict:
    """Transcribe an audio file, returning {"words": [...], "text": str}."""
    model_name = os.environ.get("WHISPER_MODEL", "small")
    model = _get_model(model_name)
    segments, info = model.transcribe(str(audio), word_timestamps=True)
    duration = info.duration or 1.0

    words: list[dict] = []
    texts: list[str] = []
    for segment in segments:
        texts.append(segment.text)
        for w in segment.words or []:
            words.append(
                {"word": w.word.strip(), "start": w.start, "end": w.end}
            )
        if on_progress:
            on_progress(min(1.0, segment.end / duration))
    if on_progress:
        on_progress(1.0)
    return {"words": words, "text": "".join(texts).strip()}


def _write_status(vdir: Path, **status) -> None:
    (vdir / STATUS_FILE).write_text(json.dumps(status, ensure_ascii=False))


def transcript_status(vdir: Path) -> dict:
    path = vdir / STATUS_FILE
    if not path.exists():
        return {"status": "none"}
    return json.loads(path.read_text())


def load_transcript(vdir: Path) -> dict | None:
    path = vdir / TRANSCRIPT_FILE
    if not path.exists():
        return None
    return json.loads(path.read_text())


def run_transcription(vdir: Path) -> None:
    """Transcribe <vdir>/audio.mp3, writing status and transcript files.

    Designed to run in a background thread; never raises.
    """
    audio = vdir / "audio.mp3"
    try:
        if not audio.exists():
            raise FileNotFoundError(f"오디오 파일이 없습니다: {audio}")
        _write_status(vdir, status="running", progress=0.0)
        result = transcribe_audio(
            audio,
            on_progress=lambda p: _write_status(
                vdir, status="running", progress=round(p, 3)
            ),
        )
        (vdir / TRANSCRIPT_FILE).write_text(
            json.dumps(result, ensure_ascii=False)
        )
        _write_status(
            vdir, status="done", progress=1.0, word_count=len(result["words"])
        )
    except Exception as e:
        _write_status(vdir, status="error", message=str(e))
