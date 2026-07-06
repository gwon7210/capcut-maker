from pathlib import Path

import pytest

from app.media import detect_silences, extract_audio, extract_peaks, probe


class TestProbe:
    def test_reads_duration_dimensions_fps_audio(self, sample_video):
        meta = probe(sample_video)
        assert meta.duration == pytest.approx(3.0, abs=0.2)
        assert meta.width == 320
        assert meta.height == 240
        assert meta.fps == pytest.approx(30.0, abs=0.1)
        assert meta.has_audio is True

    def test_missing_file_raises(self, tmp_path):
        with pytest.raises(Exception):
            probe(tmp_path / "nope.mp4")


class TestExtractAudio:
    def test_produces_playable_mp3(self, sample_video, tmp_path):
        mp3 = tmp_path / "audio.mp3"
        extract_audio(sample_video, mp3)
        assert mp3.exists() and mp3.stat().st_size > 1000
        assert probe(mp3).duration == pytest.approx(3.0, abs=0.3)


class TestExtractPeaks:
    def test_returns_normalized_peaks(self, sample_video):
        peaks = extract_peaks(sample_video, points=300)
        assert len(peaks) == 300
        assert max(peaks) == pytest.approx(1.0, abs=0.01)
        assert all(0.0 <= p <= 1.0 for p in peaks)
        # middle third is silent, first third is loud
        assert max(peaks[110:190]) < 0.1
        assert max(peaks[0:90]) > 0.5


class TestDetectSilences:
    def test_finds_the_middle_silence(self, sample_video):
        silences = detect_silences(
            sample_video, noise_db=-35.0, min_silence=0.5, duration=3.0
        )
        assert len(silences) == 1
        start, end = silences[0]
        assert start == pytest.approx(1.0, abs=0.2)
        assert end == pytest.approx(2.0, abs=0.2)
