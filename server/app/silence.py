"""Rule-based silence detection: ffmpeg silencedetect output parsing and
conversion of silence intervals into "keep" spans."""

import re

Span = tuple[float, float]

_START_RE = re.compile(r"silence_start:\s*(-?[\d.]+)")
_END_RE = re.compile(r"silence_end:\s*(-?[\d.]+)")


def parse_silencedetect(stderr: str, duration: float) -> list[Span]:
    """Extract (start, end) silence intervals from ffmpeg silencedetect stderr.

    A trailing silence_start with no matching silence_end (silence runs to the
    end of the file) is closed at `duration`.
    """
    silences: list[Span] = []
    pending_start: float | None = None
    for line in stderr.splitlines():
        m = _START_RE.search(line)
        if m:
            pending_start = float(m.group(1))
            continue
        m = _END_RE.search(line)
        if m and pending_start is not None:
            silences.append((pending_start, float(m.group(1))))
            pending_start = None
    if pending_start is not None:
        silences.append((pending_start, duration))
    return silences


def silences_to_keeps(
    silences: list[Span], duration: float, padding: float, min_keep: float
) -> list[Span]:
    """Invert silence intervals into spans to keep.

    Each keep span is expanded by `padding` seconds on both sides (eating into
    the adjacent silence) so cuts don't clip speech. Overlapping keeps are
    merged; keeps shorter than `min_keep` are dropped.
    """
    keeps: list[Span] = []
    cursor = 0.0
    for s_start, s_end in sorted(silences):
        if s_start > cursor:
            keeps.append((cursor, s_start))
        cursor = max(cursor, s_end)
    if cursor < duration:
        keeps.append((cursor, duration))

    keeps = [(k[0], k[1]) for k in keeps if k[1] - k[0] >= min_keep]

    padded = [
        (max(0.0, start - padding), min(duration, end + padding))
        for start, end in keeps
    ]

    merged: list[Span] = []
    for start, end in padded:
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged
