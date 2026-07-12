"""FastAPI app: upload video, detect silences, export CapCut draft."""

import json
import mimetypes
import os
import shutil
import threading
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .capcut import VideoInfo, generate_draft
from .media import detect_silences, extract_audio, extract_peaks, probe
from .silence import silences_to_keeps
from .stumble import (
    StumbleAPIError,
    StumbleAuthError,
    available_providers,
    build_manual_prompt,
    detect_stumbles,
)
from .transcribe import load_transcript, run_transcription, transcript_status

SERVER_DIR = Path(__file__).resolve().parent.parent


def load_dotenv(path: Path) -> None:
    """Minimal .env loader (KEY=value lines); never overrides existing env."""
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        os.environ.setdefault(key.strip(), value.strip().strip("\"'"))


load_dotenv(SERVER_DIR / ".env")
load_dotenv(SERVER_DIR.parent / ".env")
CAPCUT_DRAFTS_ROOT = (
    Path.home() / "Movies/CapCut/User Data/Projects/com.lveditor.draft"
)
MIN_KEEP_SECONDS = 0.2
WEB_DIST = SERVER_DIR.parent / "web" / "dist"


@dataclass
class Settings:
    uploads_dir: Path
    drafts_root: Path
    template_dir: Path | None  # None -> auto-discover in drafts_root


def default_settings() -> Settings:
    return Settings(
        uploads_dir=SERVER_DIR / "data" / "uploads",
        drafts_root=CAPCUT_DRAFTS_ROOT,
        template_dir=None,
    )


def find_template(drafts_root: Path) -> Path:
    """Pick the most recently modified CapCut draft usable as a structure
    template: it must contain a video material and a video-track segment."""
    candidates = []
    for d in drafts_root.iterdir() if drafts_root.exists() else []:
        info_path = d / "draft_info.json"
        if not (info_path.exists() and (d / "draft_meta_info.json").exists()):
            continue
        try:
            info = json.loads(info_path.read_text())
        except (json.JSONDecodeError, OSError):
            continue
        has_video = bool(info.get("materials", {}).get("videos"))
        has_segment = any(
            t.get("type") == "video" and t.get("segments")
            for t in info.get("tracks", [])
        )
        if has_video and has_segment:
            candidates.append((info_path.stat().st_mtime, d))
    if not candidates:
        raise HTTPException(
            500,
            "CapCut 템플릿 드래프트를 찾을 수 없습니다. CapCut에서 영상이 "
            "들어있는 프로젝트를 하나 만든 뒤 다시 시도하세요.",
        )
    return max(candidates)[1]


class DetectRequest(BaseModel):
    noise_db: float = Field(default=-35.0, ge=-90, le=0)
    min_silence: float = Field(default=0.7, gt=0)
    padding: float = Field(default=0.15, ge=0)


class SpanModel(BaseModel):
    start: float
    end: float


class ExportRequest(BaseModel):
    project_name: str = Field(min_length=1, max_length=80)
    keeps: list[SpanModel]


class DetectStumblesRequest(BaseModel):
    padding: float = Field(default=0.05, ge=0, le=1)
    provider: Literal["claude", "gemini"] = "claude"


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or default_settings()
    settings.uploads_dir.mkdir(parents=True, exist_ok=True)
    app = FastAPI(title="capcup maker")

    def video_dir(video_id: str) -> Path:
        d = settings.uploads_dir / video_id
        if not (d / "meta.json").exists():
            raise HTTPException(404, "video not found")
        return d

    def video_meta(video_id: str) -> dict:
        return json.loads((video_dir(video_id) / "meta.json").read_text())

    @app.post("/api/videos")
    def upload_video(file: UploadFile):
        filename = Path(file.filename or "video.mp4").name
        video_id = uuid.uuid4().hex[:12]
        vdir = settings.uploads_dir / video_id
        vdir.mkdir(parents=True)
        src = vdir / filename
        try:
            with src.open("wb") as out:
                shutil.copyfileobj(file.file, out)
            meta = probe(src)
            if not meta.has_audio:
                raise HTTPException(400, "영상에 오디오 트랙이 없습니다.")
            audio = vdir / "audio.mp3"
            extract_audio(src, audio)
            points = int(min(12000, max(2000, meta.duration * 8)))
            peaks = extract_peaks(audio, points=points)
        except HTTPException:
            shutil.rmtree(vdir, ignore_errors=True)
            raise
        except Exception:
            shutil.rmtree(vdir, ignore_errors=True)
            raise HTTPException(
                400, "영상을 처리할 수 없습니다. 파일 형식을 확인하세요."
            )
        (vdir / "peaks.json").write_text(
            json.dumps({"peaks": peaks, "duration": meta.duration})
        )
        (vdir / "meta.json").write_text(
            json.dumps(
                {
                    "video_id": video_id,
                    "filename": filename,
                    "duration": meta.duration,
                    "width": meta.width,
                    "height": meta.height,
                    "fps": meta.fps,
                }
            )
        )
        return {
            "video_id": video_id,
            "filename": filename,
            "duration": meta.duration,
        }

    @app.get("/api/videos/{video_id}/audio")
    def get_audio(video_id: str):
        return FileResponse(
            video_dir(video_id) / "audio.mp3", media_type="audio/mpeg"
        )

    @app.get("/api/videos/{video_id}/video")
    def get_video(video_id: str):
        meta = video_meta(video_id)
        src = video_dir(video_id) / meta["filename"]
        media_type = (
            mimetypes.guess_type(meta["filename"])[0] or "video/mp4"
        )
        return FileResponse(src, media_type=media_type)

    @app.get("/api/videos/{video_id}/peaks")
    def get_peaks(video_id: str):
        return json.loads((video_dir(video_id) / "peaks.json").read_text())

    @app.post("/api/videos/{video_id}/detect")
    def detect(video_id: str, req: DetectRequest):
        meta = video_meta(video_id)
        audio = video_dir(video_id) / "audio.mp3"
        silences = detect_silences(
            audio,
            noise_db=req.noise_db,
            min_silence=req.min_silence,
            duration=meta["duration"],
        )
        keeps = silences_to_keeps(
            silences,
            duration=meta["duration"],
            padding=req.padding,
            min_keep=MIN_KEEP_SECONDS,
        )
        return {
            "silences": [{"start": s, "end": e} for s, e in silences],
            "keeps": [{"start": s, "end": e} for s, e in keeps],
        }

    @app.get("/api/providers")
    def providers():
        return available_providers()

    @app.post("/api/videos/{video_id}/transcribe")
    def transcribe(video_id: str):
        vdir = video_dir(video_id)
        status = transcript_status(vdir)
        if status["status"] not in ("running", "done"):
            (vdir / "transcript_status.json").write_text(
                json.dumps({"status": "running", "progress": 0.0})
            )
            threading.Thread(
                target=run_transcription, args=(vdir,), daemon=True
            ).start()
            status = {"status": "running", "progress": 0.0}
        return JSONResponse(status, status_code=202)

    @app.get("/api/videos/{video_id}/transcript")
    def get_transcript(video_id: str):
        return transcript_status(video_dir(video_id))

    @app.get("/api/videos/{video_id}/words")
    def get_words(video_id: str):
        transcript = load_transcript(video_dir(video_id))
        if transcript is None:
            raise HTTPException(
                409, "전사가 아직 완료되지 않았습니다. 먼저 전사를 실행하세요."
            )
        return {"words": transcript["words"]}

    @app.get("/api/videos/{video_id}/stumble_prompt")
    def stumble_prompt(video_id: str):
        transcript = load_transcript(video_dir(video_id))
        if transcript is None:
            raise HTTPException(
                409, "전사가 아직 완료되지 않았습니다. 먼저 전사를 실행하세요."
            )
        return {"prompt": build_manual_prompt(transcript["words"])}

    @app.post("/api/videos/{video_id}/detect_stumbles")
    def detect_stumbles_route(video_id: str, req: DetectStumblesRequest):
        vdir = video_dir(video_id)
        transcript = load_transcript(vdir)
        if transcript is None:
            raise HTTPException(
                409, "전사가 아직 완료되지 않았습니다. 먼저 전사를 실행하세요."
            )
        meta = video_meta(video_id)
        try:
            stumbles = detect_stumbles(
                transcript["words"],
                duration=meta["duration"],
                padding=req.padding,
                provider=req.provider,
            )
        except StumbleAuthError as e:
            raise HTTPException(401, str(e))
        except StumbleAPIError as e:
            raise HTTPException(502, str(e))
        return {"stumbles": stumbles}

    @app.post("/api/videos/{video_id}/export")
    def export(video_id: str, req: ExportRequest):
        keeps = [
            (k.start, k.end)
            for k in sorted(req.keeps, key=lambda k: k.start)
            if k.end - k.start >= MIN_KEEP_SECONDS
        ]
        if not keeps or any(e <= s for s, e in keeps):
            raise HTTPException(400, "유지할 구간이 없거나 잘못되었습니다.")
        meta = video_meta(video_id)
        src = video_dir(video_id) / meta["filename"]
        cache = settings.uploads_dir.parent / "template_cache"
        template = settings.template_dir
        if template is None:
            try:
                template = find_template(settings.drafts_root)
            except HTTPException:
                # Every CapCut draft was deleted — fall back to the structure
                # cached from the last successful export.
                if not (cache / "draft_info.json").exists():
                    raise
                template = cache
        video = VideoInfo(
            path=str(src.resolve()),
            duration=meta["duration"],
            width=meta["width"],
            height=meta["height"],
            fps=meta["fps"],
        )
        dest = generate_draft(
            template, settings.drafts_root, req.project_name, video, keeps
        )
        if template != cache:
            cache.mkdir(parents=True, exist_ok=True)
            for name in ("draft_info.json", "draft_meta_info.json", "draft_cover.jpg"):
                if (template / name).exists():
                    shutil.copy(template / name, cache / name)
        kept = sum(e - s for s, e in keeps)
        return {
            "draft_path": str(dest),
            "draft_name": dest.name,
            "segment_count": len(keeps),
            "removed_duration": max(0.0, meta["duration"] - kept),
        }

    if WEB_DIST.exists():
        app.mount("/", StaticFiles(directory=WEB_DIST, html=True))

    return app


app = create_app()
