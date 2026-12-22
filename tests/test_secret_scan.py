from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from scripts import scan_repo_secrets as scanner


class ScannerTests(unittest.TestCase):
    def test_worker_configs_are_in_scope(self):
        self.assertIn(scanner.ROOT / "wrangler.jsonc", scanner.tracked_files())

    def test_provider_shapes_and_redacted_diagnostics(self):
        samples = [
            ("stripe_key", "sk_live_" + "A" * 24),
            ("stripe_key", "rk_test_" + "B" * 24),
            ("stripe_webhook", "whsec_" + "C" * 32),
            ("github_token", "ghp_" + "D" * 36),
            ("github_token", "github_pat_" + "E" * 82),
            ("cloudflare_token", "cfat_" + "G" * 40),
            ("cloudflare_token", ' "CLOUDFLARE_API_TOKEN": "' + "F" * 40 + '"'),
        ]
        with TemporaryDirectory() as directory:
            path = Path(directory) / "fixture.jsonc"
            path.write_text("\n".join(value for _, value in samples), encoding="utf-8")
            output = StringIO()
            with patch.object(scanner, "ROOT", path.parent), patch.object(scanner, "tracked_files", return_value=[path]), redirect_stdout(output):
                status = scanner.main()
            self.assertEqual(status, 1)
            for line, (name, value) in enumerate(samples, 1):
                self.assertIn(f"fixture.jsonc:{line} [{name}]", output.getvalue())
                self.assertNotIn(value, output.getvalue())
