from app.silence import parse_silencedetect, silences_to_keeps

STDERR_SAMPLE = """\
[silencedetect @ 0x600002f30000] silence_start: 12.512
[silencedetect @ 0x600002f30000] silence_end: 14.203 | silence_duration: 1.691
frame= 1000 fps=0.0 q=-0.0 size=N/A time=00:00:40.00 bitrate=N/A speed= 500x
[silencedetect @ 0x600002f30000] silence_start: 30.1
[silencedetect @ 0x600002f30000] silence_end: 33.5 | silence_duration: 3.4
"""


class TestParseSilencedetect:
    def test_parses_start_end_pairs(self):
        assert parse_silencedetect(STDERR_SAMPLE, duration=60.0) == [
            (12.512, 14.203),
            (30.1, 33.5),
        ]

    def test_no_silence_lines(self):
        assert parse_silencedetect("frame= 1 fps=0.0\n", duration=60.0) == []

    def test_unterminated_silence_extends_to_duration(self):
        stderr = "[silencedetect @ 0x0] silence_start: 55.0\n"
        assert parse_silencedetect(stderr, duration=60.0) == [(55.0, 60.0)]


class TestSilencesToKeeps:
    def test_middle_silence_splits_into_two_keeps(self):
        keeps = silences_to_keeps(
            [(10.0, 20.0)], duration=30.0, padding=0.0, min_keep=0.0
        )
        assert keeps == [(0.0, 10.0), (20.0, 30.0)]

    def test_no_silence_keeps_everything(self):
        keeps = silences_to_keeps([], duration=30.0, padding=0.0, min_keep=0.0)
        assert keeps == [(0.0, 30.0)]

    def test_silence_at_start_and_end(self):
        keeps = silences_to_keeps(
            [(0.0, 5.0), (25.0, 30.0)], duration=30.0, padding=0.0, min_keep=0.0
        )
        assert keeps == [(5.0, 25.0)]

    def test_fully_silent_returns_no_keeps(self):
        keeps = silences_to_keeps(
            [(0.0, 30.0)], duration=30.0, padding=0.0, min_keep=0.0
        )
        assert keeps == []

    def test_padding_expands_keeps_into_silences(self):
        keeps = silences_to_keeps(
            [(10.0, 20.0)], duration=30.0, padding=0.5, min_keep=0.0
        )
        assert keeps == [(0.0, 10.5), (19.5, 30.0)]

    def test_padding_does_not_extend_past_file_bounds(self):
        keeps = silences_to_keeps(
            [(0.0, 5.0), (25.0, 30.0)], duration=30.0, padding=1.0, min_keep=0.0
        )
        assert keeps == [(4.0, 26.0)]

    def test_keeps_merged_when_padding_closes_gap(self):
        # 0.4s silence gap, 0.25s padding each side -> keeps overlap -> merge
        keeps = silences_to_keeps(
            [(10.0, 10.4)], duration=30.0, padding=0.25, min_keep=0.0
        )
        assert keeps == [(0.0, 30.0)]

    def test_short_keeps_dropped(self):
        # 0.1s blip of sound between two silences
        keeps = silences_to_keeps(
            [(0.0, 10.0), (10.1, 30.0)], duration=30.0, padding=0.0, min_keep=0.2
        )
        assert keeps == []
