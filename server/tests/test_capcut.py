import json
import uuid
from pathlib import Path

import pytest

from app.capcut import VideoInfo, generate_draft

EXTRA_KINDS = [
    "speeds",
    "placeholder_infos",
    "canvases",
    "sound_channel_mappings",
    "material_colors",
    "vocal_separations",
]

TPL_VIDEO_ID = "2F5F4621-684B-439F-B96F-61C48B05F650"
TPL_SEG_ID = "CB3E0005-29D4-4F5E-AC6F-326F398EF35E"


def make_template(tmp_path: Path) -> Path:
    """Minimal draft template mirroring the real CapCut 175.0.0 structure."""
    extra_ids = {kind: str(uuid.uuid4()).upper() for kind in EXTRA_KINDS}
    info = {
        "id": "A9605BDD-2A34-4BA6-9E7C-D70EB0535F04",
        "name": "0704",
        "create_time": 1783127845,
        "update_time": 1783130679,
        "duration": 75200000,
        "fps": 30.0,
        "version": 360000,
        "new_version": "175.0.0",
        "canvas_config": {
            "ratio": "original",
            "width": 1920,
            "height": 1080,
            "background": None,
        },
        "materials": {
            "videos": [
                {
                    "id": TPL_VIDEO_ID,
                    "path": "/old/video.mov",
                    "material_name": "old.mov",
                    "duration": 75200000,
                    "width": 1920,
                    "height": 1080,
                    "type": "video",
                }
            ],
            **{
                kind: [{"id": extra_ids[kind], "type": kind[:-1]}]
                for kind in EXTRA_KINDS
            },
        },
        "tracks": [
            {
                "id": "E19FE34E-63CD-4699-828C-8E3042BAB302",
                "type": "video",
                "attribute": 0,
                "flag": 0,
                "segments": [
                    {
                        "id": TPL_SEG_ID,
                        "material_id": TPL_VIDEO_ID,
                        "extra_material_refs": [
                            extra_ids[k] for k in EXTRA_KINDS
                        ],
                        "source_timerange": {"start": 0, "duration": 75200000},
                        "target_timerange": {"start": 0, "duration": 75200000},
                        "speed": 1.0,
                        "visible": True,
                        "volume": 1.0,
                    }
                ],
            }
        ],
    }
    meta = {
        "draft_id": "A301754F-9795-40FE-89C0-20EC6CAAD492",
        "draft_name": "0704",
        "draft_fold_path": "/old/path/0704",
        "draft_root_path": "/old/path",
        "tm_draft_create": 1783127845588186,
        "tm_draft_modified": 1783130679118886,
        "tm_duration": 75200000,
        "draft_cover": "draft_cover.jpg",
    }
    tpl_dir = tmp_path / "template"
    tpl_dir.mkdir()
    (tpl_dir / "draft_info.json").write_text(json.dumps(info))
    (tpl_dir / "draft_meta_info.json").write_text(json.dumps(meta))
    (tpl_dir / "draft_cover.jpg").write_bytes(b"\xff\xd8fake")
    return tpl_dir


@pytest.fixture
def env(tmp_path):
    tpl = make_template(tmp_path)
    drafts_root = tmp_path / "drafts"
    drafts_root.mkdir()
    src = tmp_path / "uploads" / "abc" / "input.mp4"
    src.parent.mkdir(parents=True)
    src.write_bytes(b"\x00\x01fake video bytes")
    video = VideoInfo(
        path=str(src),
        duration=100.0,
        width=1280,
        height=720,
        fps=24.0,
    )
    return tpl, drafts_root, video


KEEPS = [(0.0, 10.0), (20.0, 50.5), (60.0, 100.0)]


def load_info(draft_dir: Path) -> dict:
    return json.loads((draft_dir / "draft_info.json").read_text())


class TestGenerateDraft:
    def test_creates_folder_with_required_files(self, env):
        tpl, root, video = env
        out = generate_draft(tpl, root, "my-cut", video, KEEPS)
        assert out == root / "my-cut"
        assert (out / "draft_info.json").exists()
        assert (out / "draft_meta_info.json").exists()
        assert (out / "draft_cover.jpg").exists()

    def test_name_collision_gets_suffix(self, env):
        tpl, root, video = env
        generate_draft(tpl, root, "my-cut", video, KEEPS)
        out2 = generate_draft(tpl, root, "my-cut", video, KEEPS)
        assert out2.name != "my-cut"
        assert out2.exists()

    def test_segments_match_keeps_in_microseconds(self, env):
        tpl, root, video = env
        out = generate_draft(tpl, root, "p", video, KEEPS)
        info = load_info(out)
        segs = info["tracks"][0]["segments"]
        assert len(segs) == 3
        assert segs[0]["source_timerange"] == {"start": 0, "duration": 10_000_000}
        assert segs[1]["source_timerange"] == {
            "start": 20_000_000,
            "duration": 30_500_000,
        }
        # target timeline is contiguous
        assert segs[0]["target_timerange"] == {"start": 0, "duration": 10_000_000}
        assert segs[1]["target_timerange"] == {
            "start": 10_000_000,
            "duration": 30_500_000,
        }
        assert segs[2]["target_timerange"] == {
            "start": 40_500_000,
            "duration": 40_000_000,
        }
        assert info["duration"] == 80_500_000

    def test_video_material_points_to_copy_inside_draft(self, env):
        tpl, root, video = env
        out = generate_draft(tpl, root, "p", video, KEEPS)
        v = load_info(out)["materials"]["videos"][0]
        # Media is copied into the draft so sandboxed CapCut can read it
        # without a security-scoped bookmark.
        media = out / "Resources" / "input.mp4"
        assert v["path"] == str(media)
        assert media.exists()
        assert media.read_bytes() == b"\x00\x01fake video bytes"
        assert v["material_name"] == "input.mp4"
        assert v["duration"] == 100_000_000
        assert v["width"] == 1280
        assert v["height"] == 720

    def test_media_copied_into_draft_folder(self, env):
        tpl, root, video = env
        out = generate_draft(tpl, root, "p", video, KEEPS)
        copied = out / "Resources" / "input.mp4"
        assert copied.exists()
        # original upload is left untouched
        assert Path(video.path).exists()
        # every segment resolves to a material whose file lives in the draft
        info = load_info(out)
        for v in info["materials"]["videos"]:
            assert v["path"].startswith(str(out))
            assert Path(v["path"]).exists()

    def test_canvas_and_fps_match_video(self, env):
        tpl, root, video = env
        info = load_info(generate_draft(tpl, root, "p", video, KEEPS))
        assert info["fps"] == 24.0
        assert info["canvas_config"]["width"] == 1280
        assert info["canvas_config"]["height"] == 720

    def test_extra_materials_cloned_per_segment_with_unique_ids(self, env):
        tpl, root, video = env
        info = load_info(generate_draft(tpl, root, "p", video, KEEPS))
        segs = info["tracks"][0]["segments"]
        all_ref_ids = []
        for kind in EXTRA_KINDS:
            mats = info["materials"][kind]
            assert len(mats) == 3
            all_ref_ids += [m["id"] for m in mats]
        assert len(set(all_ref_ids)) == len(all_ref_ids)
        for i, seg in enumerate(segs):
            refs = seg["extra_material_refs"]
            assert len(refs) == len(EXTRA_KINDS)
            for kind_idx, kind in enumerate(EXTRA_KINDS):
                assert refs[kind_idx] == info["materials"][kind][i]["id"]

    def test_ids_are_fresh_uppercase_uuids(self, env):
        tpl, root, video = env
        info = load_info(generate_draft(tpl, root, "p", video, KEEPS))
        assert info["id"] != "A9605BDD-2A34-4BA6-9E7C-D70EB0535F04"
        assert info["id"] == info["id"].upper()
        segs = info["tracks"][0]["segments"]
        assert all(s["id"] != TPL_SEG_ID for s in segs)
        assert len({s["id"] for s in segs}) == len(segs)

    def test_meta_consistent_with_info(self, env):
        tpl, root, video = env
        out = generate_draft(tpl, root, "cutp", video, KEEPS)
        info = load_info(out)
        meta = json.loads((out / "draft_meta_info.json").read_text())
        assert meta["draft_id"] == info["id"]
        assert meta["draft_name"] == "cutp"
        assert meta["draft_fold_path"] == str(out)
        assert meta["draft_root_path"] == str(out.parent)
        assert meta["tm_duration"] == info["duration"]
        assert meta["tm_draft_create"] > 1783127845588186

    def test_polluted_template_yields_single_clean_material(self, tmp_path):
        """A template carrying stale extra video materials (as happens once
        CapCut has opened a prior export, or the tool clones its own output)
        must not leak those into the new draft. The output must contain
        exactly one video material, pointing at the real upload, and every
        segment must reference it."""
        tpl = make_template(tmp_path)
        info = json.loads((tpl / "draft_info.json").read_text())
        # Simulate the real-world polluted template: many video materials,
        # the extras with duration 0 and stale paths, all sharing one id.
        stale = {
            "id": TPL_VIDEO_ID,
            "path": "/gone/old-upload.mov",
            "material_name": "old-upload.mov",
            "duration": 0,
            "width": 1920,
            "height": 1080,
            "type": "video",
        }
        info["materials"]["videos"] += [dict(stale) for _ in range(43)]
        (tpl / "draft_info.json").write_text(json.dumps(info))

        root = tmp_path / "drafts"
        root.mkdir()
        src = tmp_path / "uploads" / "abc" / "input.mp4"
        src.parent.mkdir(parents=True)
        src.write_bytes(b"\x00\x01fake video bytes")
        video = VideoInfo(
            path=str(src),
            duration=100.0,
            width=1280,
            height=720,
            fps=24.0,
        )
        out = generate_draft(tpl, root, "p", video, KEEPS)
        result = load_info(out)
        vids = result["materials"]["videos"]

        assert len(vids) == 1
        assert vids[0]["path"] == str(out / "Resources" / "input.mp4")
        assert vids[0]["duration"] == 100_000_000
        assert all(v["duration"] > 0 for v in vids)
        seg_matids = {s["material_id"] for s in result["tracks"][0]["segments"]}
        assert seg_matids == {vids[0]["id"]}
