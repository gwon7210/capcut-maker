import json
import time

import pytest
from fastapi.testclient import TestClient

import app.main as main_module
from app.main import Settings, create_app
from app.stumble import StumbleAuthError
from tests.test_api import upload
from tests.test_capcut import make_template


@pytest.fixture
def env(tmp_path, monkeypatch):
    template = make_template(tmp_path)
    drafts_root = tmp_path / "drafts"
    drafts_root.mkdir()
    settings = Settings(
        uploads_dir=tmp_path / "uploads",
        drafts_root=drafts_root,
        template_dir=template,
    )
    client = TestClient(create_app(settings))
    return client, settings, monkeypatch


def fake_run_transcription(vdir):
    (vdir / "transcript.json").write_text(
        json.dumps(
            {
                "words": [
                    {"word": "안녕하세요", "start": 0.2, "end": 0.9},
                    {"word": "음", "start": 1.2, "end": 1.5},
                ],
                "text": "안녕하세요 음",
            },
            ensure_ascii=False,
        )
    )
    (vdir / "transcript_status.json").write_text(
        json.dumps({"status": "done", "progress": 1.0, "word_count": 2})
    )


class TestTranscribeRoutes:
    def test_transcribe_starts_and_completes(self, env, sample_video):
        client, settings, monkeypatch = env
        monkeypatch.setattr(
            main_module, "run_transcription", fake_run_transcription
        )
        vid = upload(client, sample_video).json()["video_id"]

        assert client.get(f"/api/videos/{vid}/transcript").json()["status"] == "none"

        res = client.post(f"/api/videos/{vid}/transcribe")
        assert res.status_code == 202

        for _ in range(50):
            status = client.get(f"/api/videos/{vid}/transcript").json()
            if status["status"] == "done":
                break
            time.sleep(0.1)
        assert status["status"] == "done"
        assert status["word_count"] == 2

    def test_transcribe_unknown_video_404(self, env):
        client, _, _ = env
        assert client.post("/api/videos/zzz/transcribe").status_code == 404


class TestStumblePromptRoute:
    def test_conflict_when_transcript_missing(self, env, sample_video):
        client, _, _ = env
        vid = upload(client, sample_video).json()["video_id"]
        assert client.get(f"/api/videos/{vid}/stumble_prompt").status_code == 409

    def test_prompt_contains_rules_transcript_and_format(self, env, sample_video):
        client, settings, _ = env
        vid = upload(client, sample_video).json()["video_id"]
        fake_run_transcription(settings.uploads_dir / vid)
        res = client.get(f"/api/videos/{vid}/stumble_prompt")
        assert res.status_code == 200
        prompt = res.json()["prompt"]
        assert "[0.20-0.90] 안녕하세요" in prompt  # word timestamps
        assert "filler" in prompt  # judgment rules
        assert '"cuts"' in prompt  # output format instruction
        assert "SRT" in prompt


class TestWordsRoute:
    def test_conflict_when_transcript_missing(self, env, sample_video):
        client, _, _ = env
        vid = upload(client, sample_video).json()["video_id"]
        assert client.get(f"/api/videos/{vid}/words").status_code == 409

    def test_returns_words(self, env, sample_video):
        client, settings, _ = env
        vid = upload(client, sample_video).json()["video_id"]
        fake_run_transcription(settings.uploads_dir / vid)
        res = client.get(f"/api/videos/{vid}/words")
        assert res.status_code == 200
        words = res.json()["words"]
        assert words[0]["word"] == "안녕하세요"
        assert words[0]["start"] == 0.2


class TestProvidersRoute:
    def test_reports_key_availability(self, env):
        client, _, monkeypatch = env
        monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
        monkeypatch.delenv("GEMINI_API_KEY", raising=False)
        monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
        assert client.get("/api/providers").json() == {
            "claude": True,
            "gemini": False,
        }


class TestDetectStumblesProvider:
    def test_provider_forwarded(self, env, sample_video):
        client, settings, monkeypatch = env
        vid = upload(client, sample_video).json()["video_id"]
        fake_run_transcription(settings.uploads_dir / vid)
        seen = {}

        def fake_detect(words, duration, padding=0.05, provider="claude", client=None):
            seen["provider"] = provider
            return []

        monkeypatch.setattr(main_module, "detect_stumbles", fake_detect)
        res = client.post(
            f"/api/videos/{vid}/detect_stumbles",
            json={"padding": 0.05, "provider": "gemini"},
        )
        assert res.status_code == 200
        assert seen["provider"] == "gemini"

    def test_invalid_provider_rejected(self, env, sample_video):
        client, settings, _ = env
        vid = upload(client, sample_video).json()["video_id"]
        fake_run_transcription(settings.uploads_dir / vid)
        res = client.post(
            f"/api/videos/{vid}/detect_stumbles",
            json={"provider": "gpt"},
        )
        assert res.status_code == 422


class TestDetectStumblesRoute:
    def test_conflict_when_transcript_missing(self, env, sample_video):
        client, settings, _ = env
        vid = upload(client, sample_video).json()["video_id"]
        res = client.post(
            f"/api/videos/{vid}/detect_stumbles", json={"padding": 0.05}
        )
        assert res.status_code == 409

    def test_returns_stumble_cuts(self, env, sample_video):
        client, settings, monkeypatch = env
        vid = upload(client, sample_video).json()["video_id"]
        fake_run_transcription(settings.uploads_dir / vid)

        def fake_detect(words, duration, padding=0.05, provider="claude", client=None):
            assert len(words) == 2
            return [
                {"start": 1.15, "end": 1.55, "type": "filler", "text": "음"}
            ]

        monkeypatch.setattr(main_module, "detect_stumbles", fake_detect)
        res = client.post(
            f"/api/videos/{vid}/detect_stumbles", json={"padding": 0.05}
        )
        assert res.status_code == 200
        body = res.json()
        assert body["stumbles"] == [
            {"start": 1.15, "end": 1.55, "type": "filler", "text": "음"}
        ]

    def test_auth_error_maps_to_401(self, env, sample_video):
        client, settings, monkeypatch = env
        vid = upload(client, sample_video).json()["video_id"]
        fake_run_transcription(settings.uploads_dir / vid)

        def fake_detect(*args, **kwargs):
            raise StumbleAuthError("ANTHROPIC_API_KEY가 설정되어 있지 않습니다.")

        monkeypatch.setattr(main_module, "detect_stumbles", fake_detect)
        res = client.post(
            f"/api/videos/{vid}/detect_stumbles", json={"padding": 0.05}
        )
        assert res.status_code == 401
        assert "ANTHROPIC_API_KEY" in res.json()["detail"]
