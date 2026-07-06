import json

import pytest

from app.stumble import detect_stumbles, format_words, spans_from_response

WORDS = [
    {"word": "안녕하세요", "start": 0.5, "end": 1.2},
    {"word": "음", "start": 1.8, "end": 2.1},
    {"word": "오늘은", "start": 2.5, "end": 3.0},
]


class TestFormatWords:
    def test_one_line_per_word_with_timestamps(self):
        text = format_words(WORDS)
        lines = text.splitlines()
        assert len(lines) == 3
        assert lines[0] == "[0.50-1.20] 안녕하세요"
        assert lines[1] == "[1.80-2.10] 음"


class TestSpansFromResponse:
    def test_sorts_clamps_and_pads(self):
        data = {
            "stumbles": [
                {"start": 8.0, "end": 9.0, "type": "repeat", "text": "b"},
                {"start": -0.5, "end": 1.0, "type": "filler", "text": "a"},
            ]
        }
        spans = spans_from_response(data, duration=10.0, padding=0.1)
        assert spans[0]["start"] == 0.0
        assert spans[0]["end"] == pytest.approx(1.1)
        assert spans[1]["start"] == pytest.approx(7.9)
        assert spans[1]["type"] == "repeat"

    def test_merges_overlapping_spans(self):
        data = {
            "stumbles": [
                {"start": 1.0, "end": 2.0, "type": "filler", "text": "음"},
                {"start": 1.9, "end": 3.0, "type": "repeat", "text": "그 그"},
            ]
        }
        spans = spans_from_response(data, duration=10.0, padding=0.0)
        assert len(spans) == 1
        assert spans[0]["start"] == 1.0
        assert spans[0]["end"] == 3.0
        assert "음" in spans[0]["text"] and "그 그" in spans[0]["text"]

    def test_drops_invalid_spans(self):
        data = {
            "stumbles": [
                {"start": 5.0, "end": 5.0, "type": "filler", "text": "x"},
                {"start": 12.0, "end": 13.0, "type": "filler", "text": "y"},
                {"start": 2.0, "end": 1.0, "type": "filler", "text": "z"},
            ]
        }
        assert spans_from_response(data, duration=10.0, padding=0.0) == []


class FakeStream:
    def __init__(self, message):
        self._message = message

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def get_final_message(self):
        return self._message


class FakeMessage:
    def __init__(self, text):
        self.stop_reason = "end_turn"
        self.content = [
            type("Block", (), {"type": "text", "text": text})()
        ]


class FakeMessages:
    def __init__(self, reply):
        self.reply = reply
        self.kwargs = None

    def stream(self, **kwargs):
        self.kwargs = kwargs
        return FakeStream(FakeMessage(self.reply))


class FakeClient:
    def __init__(self, reply):
        self.messages = FakeMessages(reply)


class FakeGeminiModels:
    def __init__(self, reply):
        self.reply = reply
        self.kwargs = None

    def generate_content(self, **kwargs):
        self.kwargs = kwargs
        return type("Resp", (), {"text": self.reply})()


class FakeGeminiClient:
    def __init__(self, reply):
        self.models = FakeGeminiModels(reply)


class TestDetectStumblesGemini:
    def test_parses_reply_and_sends_transcript(self):
        reply = json.dumps(
            {
                "stumbles": [
                    {"start": 1.8, "end": 2.1, "type": "filler", "text": "음"}
                ]
            }
        )
        client = FakeGeminiClient(reply)
        spans = detect_stumbles(
            WORDS, duration=5.0, padding=0.0, provider="gemini", client=client
        )
        assert len(spans) == 1
        assert spans[0]["type"] == "filler"

        kwargs = client.models.kwargs
        assert "gemini" in kwargs["model"]
        config = kwargs["config"]
        assert config["response_mime_type"] == "application/json"
        assert "stumbles" in str(config["response_schema"])
        assert "[1.80-2.10] 음" in kwargs["contents"]

    def test_unknown_provider_raises(self):
        with pytest.raises(ValueError):
            detect_stumbles(WORDS, duration=5.0, provider="gpt", client=object())


class TestDetectStumbles:
    def test_parses_reply_and_sends_transcript(self):
        reply = json.dumps(
            {
                "stumbles": [
                    {"start": 1.8, "end": 2.1, "type": "filler", "text": "음"}
                ]
            }
        )
        client = FakeClient(reply)
        spans = detect_stumbles(
            WORDS, duration=5.0, padding=0.05, client=client
        )
        assert len(spans) == 1
        assert spans[0]["start"] == pytest.approx(1.75)
        assert spans[0]["end"] == pytest.approx(2.15)

        kwargs = client.messages.kwargs
        assert kwargs["model"] == "claude-opus-4-8"
        assert kwargs["thinking"] == {"type": "adaptive"}
        assert kwargs["output_config"]["format"]["type"] == "json_schema"
        prompt = kwargs["messages"][0]["content"]
        assert "[1.80-2.10] 음" in prompt
