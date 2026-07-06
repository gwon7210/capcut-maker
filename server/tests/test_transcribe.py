import json
import subprocess
from pathlib import Path

import pytest

from app.transcribe import run_transcription, transcribe_audio


@pytest.fixture(scope="session")
def korean_audio(tmp_path_factory) -> Path:
    """Short synthesized Korean speech as mp3 (like the server derivative)."""
    d = tmp_path_factory.mktemp("speech")
    aiff = d / "speech.aiff"
    subprocess.run(
        [
            "say", "-v", "Yuna", "-o", str(aiff),
            "안녕하세요. 음, 어, 오늘은 편집 테스트를 해보겠습니다.",
        ],
        check=True,
        capture_output=True,
    )
    mp3 = d / "audio.mp3"
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", str(aiff), "-ac", "1", str(mp3)],
        check=True,
        capture_output=True,
    )
    return mp3


class TestTranscribeAudio:
    def test_words_with_monotonic_timestamps(self, korean_audio, monkeypatch):
        monkeypatch.setenv("WHISPER_MODEL", "tiny")
        result = transcribe_audio(korean_audio)
        words = result["words"]
        assert len(words) >= 3
        assert result["text"].strip()
        for w in words:
            assert w["end"] >= w["start"] >= 0
            assert w["word"].strip()
        starts = [w["start"] for w in words]
        assert starts == sorted(starts)

    def test_progress_callback_reaches_one(self, korean_audio, monkeypatch):
        monkeypatch.setenv("WHISPER_MODEL", "tiny")
        seen = []
        transcribe_audio(korean_audio, on_progress=seen.append)
        assert seen and 0.0 <= seen[-1] <= 1.0
        assert seen == sorted(seen)


class TestRunTranscription:
    def test_writes_status_and_transcript_files(
        self, korean_audio, tmp_path, monkeypatch
    ):
        monkeypatch.setenv("WHISPER_MODEL", "tiny")
        vdir = tmp_path / "video"
        vdir.mkdir()
        (vdir / "audio.mp3").write_bytes(korean_audio.read_bytes())

        run_transcription(vdir)

        status = json.loads((vdir / "transcript_status.json").read_text())
        assert status["status"] == "done"
        transcript = json.loads((vdir / "transcript.json").read_text())
        assert len(transcript["words"]) >= 3

    def test_missing_audio_writes_error_status(self, tmp_path, monkeypatch):
        monkeypatch.setenv("WHISPER_MODEL", "tiny")
        vdir = tmp_path / "video"
        vdir.mkdir()
        run_transcription(vdir)
        status = json.loads((vdir / "transcript_status.json").read_text())
        assert status["status"] == "error"
        assert status["message"]
