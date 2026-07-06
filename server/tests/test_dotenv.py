from app.main import load_dotenv


class TestLoadDotenv:
    def test_sets_vars_without_overriding_existing(self, tmp_path, monkeypatch):
        monkeypatch.delenv("CAPCUP_TEST_A", raising=False)
        monkeypatch.setenv("CAPCUP_TEST_B", "original")
        env = tmp_path / ".env"
        env.write_text(
            "# comment\n"
            "CAPCUP_TEST_A=hello\n"
            'CAPCUP_TEST_B="ignored"\n'
            "malformed line\n"
        )
        import os

        load_dotenv(env)
        assert os.environ["CAPCUP_TEST_A"] == "hello"
        assert os.environ["CAPCUP_TEST_B"] == "original"

    def test_missing_file_is_noop(self, tmp_path):
        load_dotenv(tmp_path / "nope.env")
