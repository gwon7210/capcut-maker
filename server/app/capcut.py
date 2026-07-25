"""CapCut draft generation by cloning an existing draft as a structure template.

CapCut 175.x stores the timeline in draft_info.json. Segments reference one
video material plus one clone each of six per-segment auxiliary materials.
All time values are microseconds. CapCut discovers new draft folders on
startup and registers them in root_meta_info.json itself, so we only write
into a fresh folder and never touch the registry.
"""

import copy
import json
import shutil
import time
import uuid
from dataclasses import dataclass, replace
from pathlib import Path

Span = tuple[float, float]

# Per-segment auxiliary material kinds, in extra_material_refs order
# (matches the reference draft produced by CapCut 175.0.0).
EXTRA_KINDS = [
    "speeds",
    "placeholder_infos",
    "canvases",
    "sound_channel_mappings",
    "material_colors",
    "vocal_separations",
]


@dataclass
class VideoInfo:
    path: str
    duration: float  # seconds
    width: int
    height: int
    fps: float


def _new_id() -> str:
    return str(uuid.uuid4()).upper()


def _to_us(seconds: float) -> int:
    return round(seconds * 1_000_000)


def _unique_dir(root: Path, name: str) -> Path:
    dest = root / name
    counter = 1
    while dest.exists():
        counter += 1
        dest = root / f"{name} ({counter})"
    return dest


def _build_draft_info(
    template: dict, name: str, video: VideoInfo, keeps: list[Span]
) -> dict:
    d = copy.deepcopy(template)
    now = int(time.time())
    d["id"] = _new_id()
    d["name"] = name
    d["create_time"] = now
    d["update_time"] = now
    d["duration"] = sum(_to_us(e) - _to_us(s) for s, e in keeps)
    d["fps"] = video.fps
    d["canvas_config"] = {
        "ratio": "original",
        "width": video.width,
        "height": video.height,
        "background": None,
    }

    materials = d["materials"]
    # Rebuild the video materials list to exactly one clean material. The
    # template may carry stale extra video materials (CapCut splits a shared
    # material per-segment when it opens a draft, and find_template can pick
    # such a draft — or a prior export — as the template), which would leak in
    # with duration 0 and dead paths and make CapCut report missing/unsupported
    # media. Give it a fresh id so cloned drafts never collide on material_id.
    vid = copy.deepcopy(materials["videos"][0])
    vid["id"] = _new_id()
    vid["path"] = video.path
    vid["material_name"] = Path(video.path).name
    vid["duration"] = _to_us(video.duration)
    vid["width"] = video.width
    vid["height"] = video.height
    materials["videos"] = [vid]

    extra_templates = {kind: materials[kind][0] for kind in EXTRA_KINDS}
    for kind in EXTRA_KINDS:
        materials[kind] = []

    track = d["tracks"][0]
    track["id"] = _new_id()
    seg_template = track["segments"][0]
    track["segments"] = []

    cursor = 0
    for start, end in keeps:
        dur = _to_us(end) - _to_us(start)
        seg = copy.deepcopy(seg_template)
        seg["id"] = _new_id()
        seg["material_id"] = vid["id"]
        seg["source_timerange"] = {"start": _to_us(start), "duration": dur}
        seg["target_timerange"] = {"start": cursor, "duration": dur}
        refs = []
        for kind in EXTRA_KINDS:
            mat = copy.deepcopy(extra_templates[kind])
            mat["id"] = _new_id()
            materials[kind].append(mat)
            refs.append(mat["id"])
        seg["extra_material_refs"] = refs
        track["segments"].append(seg)
        cursor += dur

    return d


def _build_meta(template: dict, info: dict, dest: Path) -> dict:
    m = copy.deepcopy(template)
    now_us = int(time.time() * 1_000_000)
    m["draft_id"] = info["id"]
    m["draft_name"] = info["name"]
    m["draft_fold_path"] = str(dest)
    m["draft_root_path"] = str(dest.parent)
    m["tm_draft_create"] = now_us
    m["tm_draft_modified"] = now_us
    m["tm_duration"] = info["duration"]
    return m


def generate_draft(
    template_dir: Path,
    drafts_root: Path,
    project_name: str,
    video: VideoInfo,
    keeps: list[Span],
) -> Path:
    """Create a new CapCut draft folder with one segment per keep span.

    Returns the created draft directory. Raises FileNotFoundError if the
    template draft is missing.
    """
    info_template = json.loads((template_dir / "draft_info.json").read_text())
    meta_template = json.loads(
        (template_dir / "draft_meta_info.json").read_text()
    )

    dest = _unique_dir(drafts_root, project_name)
    dest.mkdir(parents=True)

    # CapCut is sandboxed: it only opens media it holds a security-scoped
    # bookmark for (granted when you import through its UI). A draft pointing at
    # an arbitrary path — like our upload under ~/Desktop — has no bookmark, so
    # CapCut reports the media as missing / "unsupported". Copying the file into
    # the draft's own folder avoids this entirely: CapCut always has access to
    # its Projects directory, no bookmark required. This also makes the draft
    # self-contained, so clearing uploads no longer breaks it.
    resources = dest / "Resources"
    resources.mkdir(exist_ok=True)
    media_dest = resources / Path(video.path).name
    shutil.copy2(video.path, media_dest)
    video = replace(video, path=str(media_dest))

    info = _build_draft_info(info_template, dest.name, video, keeps)
    meta = _build_meta(meta_template, info, dest)
    (dest / "draft_info.json").write_text(
        json.dumps(info, ensure_ascii=False)
    )
    (dest / "draft_meta_info.json").write_text(
        json.dumps(meta, ensure_ascii=False)
    )
    cover = template_dir / "draft_cover.jpg"
    if cover.exists():
        shutil.copy(cover, dest / "draft_cover.jpg")
    return dest
