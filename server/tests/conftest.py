import subprocess
from pathlib import Path

import pytest


@pytest.fixture(scope="session")
def sample_video(tmp_path_factory) -> Path:
    """3s test video: 1s tone, 1s silence, 1s tone (with a video track)."""
    out = tmp_path_factory.mktemp("media") / "sample.mp4"
    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error",
            "-f", "lavfi", "-i", "color=c=black:s=320x240:r=30:d=3",
            "-f", "lavfi",
            "-i",
            "sine=frequency=440:duration=1,"
            "apad=pad_dur=1,"
            "atrim=duration=2 [a1];"
            "sine=frequency=440:duration=1 [a2];"
            "[a1][a2] concat=n=2:v=0:a=1",
            "-map", "0:v", "-map", "1:a",
            "-c:v", "libx264", "-preset", "ultrafast",
            "-c:a", "aac", "-shortest",
            str(out),
        ],
        check=True,
        capture_output=True,
    )
    return out
