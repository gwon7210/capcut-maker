import json

import pytest
from fastapi.testclient import TestClient

from app.main import Settings, create_app
from tests.test_capcut import make_template


@pytest.fixture
def client(tmp_path):
    template = make_template(tmp_path)
    drafts_root = tmp_path / "drafts"
    drafts_root.mkdir()
    settings = Settings(
        uploads_dir=tmp_path / "uploads",
        drafts_root=drafts_root,
        template_dir=template,
    )
    return TestClient(create_app(settings))


def upload(client, sample_video):
    with open(sample_video, "rb") as f:
        return client.post(
            "/api/videos", files={"file": ("sample.mp4", f, "video/mp4")}
        )


class TestUpload:
    def test_upload_returns_metadata(self, client, sample_video):
        res = upload(client, sample_video)
        assert res.status_code == 200
        body = res.json()
        assert body["duration"] == pytest.approx(3.0, abs=0.2)
        assert body["filename"] == "sample.mp4"
        assert body["video_id"]

    def test_audio_and_peaks_served(self, client, sample_video):
        vid = upload(client, sample_video).json()["video_id"]
        audio = client.get(f"/api/videos/{vid}/audio")
        assert audio.status_code == 200
        assert audio.headers["content-type"] == "audio/mpeg"
        peaks = client.get(f"/api/videos/{vid}/peaks").json()
        assert len(peaks["peaks"]) > 100
        assert peaks["duration"] == pytest.approx(3.0, abs=0.2)

    def test_unknown_video_404(self, client):
        assert client.get("/api/videos/zzz/audio").status_code == 404

    def test_video_file_served_with_range_support(self, client, sample_video):
        vid = upload(client, sample_video).json()["video_id"]
        res = client.get(f"/api/videos/{vid}/video")
        assert res.status_code == 200
        assert res.headers["content-type"] == "video/mp4"

        partial = client.get(
            f"/api/videos/{vid}/video", headers={"Range": "bytes=0-99"}
        )
        assert partial.status_code == 206
        assert len(partial.content) == 100


class TestDetect:
    def test_detects_middle_silence_and_returns_keeps(
        self, client, sample_video
    ):
        vid = upload(client, sample_video).json()["video_id"]
        res = client.post(
            f"/api/videos/{vid}/detect",
            json={"noise_db": -35.0, "min_silence": 0.5, "padding": 0.1},
        )
        assert res.status_code == 200
        body = res.json()
        assert len(body["silences"]) == 1
        assert len(body["keeps"]) == 2
        k0, k1 = body["keeps"]
        assert k0["start"] == 0.0
        assert k0["end"] == pytest.approx(1.1, abs=0.25)
        assert k1["end"] == pytest.approx(3.0, abs=0.2)


class TestExport:
    def test_export_creates_draft(self, client, sample_video, tmp_path):
        vid = upload(client, sample_video).json()["video_id"]
        res = client.post(
            f"/api/videos/{vid}/export",
            json={
                "project_name": "test-cut",
                "keeps": [
                    {"start": 0.0, "end": 1.1},
                    {"start": 1.9, "end": 3.0},
                ],
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["segment_count"] == 2
        assert body["removed_duration"] == pytest.approx(0.8, abs=0.1)
        info = json.loads(
            (tmp_path / "drafts" / "test-cut" / "draft_info.json").read_text()
        )
        assert len(info["tracks"][0]["segments"]) == 2
        # draft references the uploaded file, which must still exist
        video_path = info["materials"]["videos"][0]["path"]
        assert video_path.endswith("sample.mp4")
        import os

        assert os.path.exists(video_path)

    def test_export_drops_tiny_keeps(self, client, sample_video, tmp_path):
        vid = upload(client, sample_video).json()["video_id"]
        res = client.post(
            f"/api/videos/{vid}/export",
            json={
                "project_name": "tiny-keep",
                "keeps": [
                    {"start": 0.0, "end": 1.0},
                    {"start": 1.5, "end": 1.6},  # 0.1s fragment
                    {"start": 2.0, "end": 3.0},
                ],
            },
        )
        assert res.status_code == 200
        assert res.json()["segment_count"] == 2
        info = json.loads(
            (tmp_path / "drafts" / "tiny-keep" / "draft_info.json").read_text()
        )
        assert len(info["tracks"][0]["segments"]) == 2

    def test_export_survives_template_deletion_via_cache(
        self, sample_video, tmp_path
    ):
        import shutil

        from app.main import Settings, create_app

        drafts_root = tmp_path / "drafts"
        drafts_root.mkdir()
        # live template inside the CapCut drafts folder (auto-discovery)
        template = make_template(tmp_path)
        live = drafts_root / "existing-draft"
        shutil.copytree(template, live)
        settings = Settings(
            uploads_dir=tmp_path / "uploads",
            drafts_root=drafts_root,
            template_dir=None,
        )
        client = TestClient(create_app(settings))
        vid = upload(client, sample_video).json()["video_id"]
        keeps = {"keeps": [{"start": 0.0, "end": 1.0}, {"start": 2.0, "end": 3.0}]}

        res = client.post(
            f"/api/videos/{vid}/export", json={"project_name": "a", **keeps}
        )
        assert res.status_code == 200

        # user deletes every draft in CapCut, including our output
        for d in drafts_root.iterdir():
            shutil.rmtree(d)

        res = client.post(
            f"/api/videos/{vid}/export", json={"project_name": "b", **keeps}
        )
        assert res.status_code == 200  # served from the cached template

    def test_export_rejects_empty_keeps(self, client, sample_video):
        vid = upload(client, sample_video).json()["video_id"]
        res = client.post(
            f"/api/videos/{vid}/export",
            json={"project_name": "x", "keeps": []},
        )
        assert res.status_code == 400
