"""Secret scan (`.github/scripts/scan_secrets.py`): provider-shaped tokens, secret-looking
assignments, PEM private keys and forbidden tracked files are caught; the repository is clean."""
import importlib.util
import io
import unittest
from contextlib import redirect_stdout
from pathlib import Path

from tests.base import HermeticTestCase

REPO = Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location("scan_secrets", REPO / ".github" / "scripts" / "scan_secrets.py")
scanner = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(scanner)


def rules_for(text: str) -> list[str]:
    return [rule for _path, rule, _line, _detail in scanner.scan_text(text, "sample.txt")]


class SecretScanTests(HermeticTestCase):
    def test_provider_shaped_tokens_and_private_keys_are_flagged(self):
        anthropic = "sk-ant-" + "api03-" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4"
        github = "ghp_" + "a" * 36
        private = "-----BEGIN RSA " + "PRIVATE KEY-----"
        self.assertEqual(rules_for(f"key = '{anthropic}'"), ["anthropic-key"])
        self.assertEqual(rules_for(f"token {github}"), ["github-token"])
        self.assertEqual(rules_for(private), ["private-key"])

    def test_secret_assignments_are_flagged_but_placeholders_are_not(self):
        secret = "DOL_API_KEY=" + "9f8e7d6c5b4a39281706f5e4d3c2b1a0"
        self.assertEqual(rules_for(secret), ["secret-assignment"])
        self.assertEqual(rules_for("NEWS_KEY=sample" + "x" * 30), [])
        self.assertEqual(rules_for("ANT = \"sk-ant...0000\""), [])

    def test_sentinel_on_the_same_line_does_not_suppress_findings(self):
        token = "ghp_" + "a" * 36
        assignment = "DOL_API_KEY=" + "9f8e7d6c5b4a39281706f5e4d3c2b1a0"
        self.assertEqual(rules_for(f"{token} # SENTINEL"), ["github-token"])
        self.assertEqual(rules_for(f"{assignment} # SENTINEL"), ["secret-assignment"])

    def test_placeholder_before_a_real_secret_on_the_same_line_does_not_hide_it(self):
        line = ("DOL_API_KEY=" + "sample" + "x" * 30
                + " DOL_API_KEY=" + "9f8e7d6c5b4a39281706f5e4d3c2b1a0")
        self.assertEqual(rules_for(line), ["secret-assignment"])

    def test_forbidden_tracked_paths(self):
        self.assertTrue(scanner.forbidden_path("reader/.env"))
        self.assertTrue(scanner.forbidden_path("reader/data/access-token"))
        self.assertTrue(scanner.forbidden_path("reader/data/title-29.sqlite3"))
        self.assertTrue(scanner.forbidden_path("certs/server.key"))
        self.assertFalse(scanner.forbidden_path("reader/.env.example"))
        self.assertFalse(scanner.forbidden_path("reader/app/config.py"))

    def test_the_repository_has_no_findings(self):
        self.assertEqual(scanner.scan_repo(REPO), [])
        out = io.StringIO()
        with redirect_stdout(out):
            self.assertEqual(scanner.main(["--root", str(REPO)]), 0)
        self.assertIn("No secrets found", out.getvalue())


if __name__ == "__main__":
    unittest.main()
