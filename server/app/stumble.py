"""Stumble (버벅임) detection: an LLM judges a word-timestamped transcript and
returns spans to cut — filler words, repeats/restarts, retakes, stuttering.

Two judgment providers are supported: Anthropic Claude and Google Gemini.
Only the text transcript is sent to the provider, never audio or video.
"""

import json
import os

Span = dict  # {"start", "end", "type", "text"}

CLAUDE_MODEL = "claude-opus-4-8"
GEMINI_MODEL_DEFAULT = "gemini-3.1-pro-preview"

RESPONSE_SCHEMA = {
    "type": "object",
    "properties": {
        "stumbles": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "start": {"type": "number"},
                    "end": {"type": "number"},
                    "type": {
                        "type": "string",
                        "enum": ["filler", "repeat", "retake", "stutter"],
                    },
                    "text": {"type": "string"},
                },
                "required": ["start", "end", "type", "text"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["stumbles"],
    "additionalProperties": False,
}

# Gemini's response_schema is an OpenAPI subset without additionalProperties.
GEMINI_SCHEMA = {
    "type": "object",
    "properties": {
        "stumbles": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "start": {"type": "number"},
                    "end": {"type": "number"},
                    "type": {
                        "type": "string",
                        "enum": ["filler", "repeat", "retake", "stutter"],
                    },
                    "text": {"type": "string"},
                },
                "required": ["start", "end", "type", "text"],
            },
        }
    },
    "required": ["stumbles"],
}

SYSTEM_PROMPT = """\
당신은 한국어 영상 편집 보조입니다. 단어별 타임스탬프가 붙은 전사를 보고, \
편집에서 잘라내야 할 "버벅임" 구간을 찾아냅니다.

찾아낼 것:
- filler: 의미 없는 추임새 — "음", "어", "그…", "약간", "뭐지" 등. \
단, 문장 안에서 실제 의미를 갖는 경우("그 사람", "약간 큰")는 제외.
- repeat: 같은 단어/구절을 무의식적으로 반복하거나 문장을 끊고 다시 시작한 경우. \
실패한 앞부분을 잘라내고 마지막(완성된) 발화를 남긴다.
- retake: 말을 틀리고 멈췄다가 처음부터 다시 말한 경우(NG). \
앞 테이크 전체를 잘라내고 마지막 테이크를 남긴다.
- stutter: 단어를 더듬거리는 구간("펴- 펴- 편집").

규칙:
- start/end는 반드시 주어진 단어 타임스탬프 경계에 맞춘다. \
잘라낼 첫 단어의 start부터 마지막 단어의 end까지.
- 애매하면 자르지 않는다. 자연스러운 발화까지 자르는 것이 더 나쁘다.
- 잘라낼 것이 없으면 빈 배열을 반환한다.
"""

PADDING_DEFAULT = 0.05


class StumbleAuthError(Exception):
    """LLM 자격증명 문제."""


class StumbleAPIError(Exception):
    """LLM API 호출 실패."""


def available_providers() -> dict:
    return {
        "claude": bool(os.environ.get("ANTHROPIC_API_KEY")),
        "gemini": bool(
            os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
        ),
    }


def format_words(words: list[dict]) -> str:
    return "\n".join(
        f"[{w['start']:.2f}-{w['end']:.2f}] {w['word']}" for w in words
    )


def spans_from_response(
    data: dict, duration: float, padding: float
) -> list[Span]:
    """Validate, clamp, pad and merge the LLM's stumble spans."""
    cleaned = []
    for s in data.get("stumbles", []):
        start = max(0.0, float(s["start"]) - padding)
        end = min(duration, float(s["end"]) + padding)
        if end <= start or start >= duration:
            continue
        cleaned.append(
            {
                "start": start,
                "end": end,
                "type": s.get("type", "stumble"),
                "text": s.get("text", ""),
            }
        )
    cleaned.sort(key=lambda s: s["start"])

    merged: list[Span] = []
    for s in cleaned:
        last = merged[-1] if merged else None
        if last and s["start"] <= last["end"]:
            last["end"] = max(last["end"], s["end"])
            if s["text"] and s["text"] not in last["text"]:
                last["text"] = f"{last['text']} / {s['text']}"
        else:
            merged.append(dict(s))
    return merged


def build_manual_prompt(words: list[dict]) -> str:
    """Prompt the user pastes into their own chat AI (claude.ai, Gemini web).

    Same judgment rules as the API path, but asks for output in the import
    format the frontend understands (JSON cuts or SRT).
    """
    return (
        f"{SYSTEM_PROMPT}\n"
        "응답 형식: 아래 JSON 형식으로만 응답하세요 (설명 없이).\n"
        '{"cuts": [{"start": 초, "end": 초, "text": "잘라내는 이유(짧게)"}]}\n'
        "JSON 대신 SRT 자막 형식으로 응답해도 됩니다 "
        "(각 자막의 시간 범위 = 잘라낼 구간).\n\n"
        "다음은 영상의 단어별 타임스탬프 전사입니다. 잘라낼 버벅임 구간을 "
        f"찾아주세요.\n\n{format_words(words)}"
    )


def _build_prompt(words: list[dict]) -> str:
    return (
        "다음은 영상의 단어별 타임스탬프 전사입니다. 잘라낼 버벅임 구간을 "
        f"찾아주세요.\n\n{format_words(words)}"
    )


def _call_claude(prompt: str, client) -> str:
    if client is None:
        if not os.environ.get("ANTHROPIC_API_KEY"):
            raise StumbleAuthError(
                "ANTHROPIC_API_KEY가 설정되어 있지 않습니다. 프로젝트 루트 "
                ".env 파일에 Anthropic API 키를 설정하세요."
            )
        import anthropic

        client = anthropic.Anthropic()

    import anthropic

    try:
        with client.messages.stream(
            model=CLAUDE_MODEL,
            max_tokens=16000,
            thinking={"type": "adaptive"},
            system=SYSTEM_PROMPT,
            output_config={
                "format": {"type": "json_schema", "schema": RESPONSE_SCHEMA}
            },
            messages=[{"role": "user", "content": prompt}],
        ) as stream:
            message = stream.get_final_message()
    except anthropic.AuthenticationError as e:
        raise StumbleAuthError(
            "Anthropic API 키가 유효하지 않습니다. ANTHROPIC_API_KEY를 "
            "확인하세요."
        ) from e
    except anthropic.APIError as e:
        if "credit balance" in str(e):
            raise StumbleAPIError(
                "Anthropic 계정에 크레딧이 없습니다. "
                "console.anthropic.com → Plans & Billing에서 크레딧을 "
                "충전하거나, Gemini로 전환하세요."
            ) from e
        raise StumbleAPIError(f"Claude API 호출 실패: {e}") from e

    if message.stop_reason == "refusal":
        raise StumbleAPIError("Claude가 요청을 거부했습니다.")
    return "".join(b.text for b in message.content if b.type == "text")


def _call_gemini(prompt: str, client) -> str:
    if client is None:
        if not (
            os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
        ):
            raise StumbleAuthError(
                "GEMINI_API_KEY가 설정되어 있지 않습니다. 프로젝트 루트 "
                ".env 파일에 Gemini API 키를 설정하세요 "
                "(aistudio.google.com에서 무료 발급)."
            )
        from google import genai

        client = genai.Client()

    from google.genai import errors

    try:
        response = client.models.generate_content(
            model=os.environ.get("GEMINI_MODEL", GEMINI_MODEL_DEFAULT),
            contents=prompt,
            config={
                "system_instruction": SYSTEM_PROMPT,
                "response_mime_type": "application/json",
                "response_schema": GEMINI_SCHEMA,
            },
        )
    except errors.APIError as e:
        if e.code in (401, 403):
            raise StumbleAuthError(
                "Gemini API 키가 유효하지 않습니다. GEMINI_API_KEY를 "
                "확인하세요."
            ) from e
        raise StumbleAPIError(f"Gemini API 호출 실패: {e}") from e

    if not response.text:
        raise StumbleAPIError("Gemini가 빈 응답을 반환했습니다.")
    return response.text


_PROVIDERS = {"claude": _call_claude, "gemini": _call_gemini}


def detect_stumbles(
    words: list[dict],
    duration: float,
    padding: float = PADDING_DEFAULT,
    provider: str = "claude",
    client=None,
) -> list[Span]:
    if provider not in _PROVIDERS:
        raise ValueError(f"지원하지 않는 provider: {provider}")
    if not words:
        return []

    text = _PROVIDERS[provider](_build_prompt(words), client)
    try:
        data = json.loads(text)
    except json.JSONDecodeError as e:
        raise StumbleAPIError("LLM 응답을 해석할 수 없습니다.") from e
    return spans_from_response(data, duration=duration, padding=padding)
