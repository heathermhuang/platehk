from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "check_cloudflare_worker_secrets.mjs"


def json_loads(output: str) -> dict[str, object]:
    return json.loads(output)


class CloudflareSecretCheckTests(unittest.TestCase):
    def inspect_secret_output(self, stdout: str) -> dict[str, object]:
        env = {
            **os.environ,
            "SECRET_CHECK_OUTPUT": stdout,
        }
        result = subprocess.run(
            [
                "node",
                "--input-type=module",
                "--eval",
                (
                    "import { missingRequiredSecrets, parseSecretNames } "
                    "from './scripts/check_cloudflare_worker_secrets.mjs';"
                    "const output = process.env.SECRET_CHECK_OUTPUT || '';"
                    "console.log(JSON.stringify({"
                    "names: [...parseSecretNames(output)].sort(),"
                    "missing: missingRequiredSecrets(output)"
                    "}));"
                ),
            ],
            cwd=ROOT,
            env=env,
            check=False,
            encoding="utf-8",
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=10,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        return json_loads(result.stdout)

    @unittest.skipUnless(shutil.which("node"), "node is not available")
    def test_accepts_clean_json_secret_list(self) -> None:
        result = self.inspect_secret_output(
            '[{"name":"APP_SECURITY_TOKEN_SECRET","type":"secret_text"}]'
        )

        self.assertIn("APP_SECURITY_TOKEN_SECRET", result["names"])
        self.assertEqual(result["missing"], [])

    @unittest.skipUnless(shutil.which("node"), "node is not available")
    def test_accepts_noisy_wrangler_json_output(self) -> None:
        result = self.inspect_secret_output(
            """
            wrangler 4.x
            Listing secrets for platehk-cloudflare-worker
            [{"name":"APP_SECURITY_TOKEN_SECRET","type":"secret_text"}]
            """
        )

        self.assertIn("APP_SECURITY_TOKEN_SECRET", result["names"])
        self.assertEqual(result["missing"], [])

    @unittest.skipUnless(shutil.which("node"), "node is not available")
    def test_accepts_table_output_when_secret_name_is_visible(self) -> None:
        result = self.inspect_secret_output(
            """
            Name
            APP_SECURITY_TOKEN_SECRET
            """
        )

        self.assertIn("APP_SECURITY_TOKEN_SECRET", result["names"])
        self.assertEqual(result["missing"], [])

    @unittest.skipUnless(shutil.which("node"), "node is not available")
    def test_fails_when_required_secret_is_missing(self) -> None:
        result = self.inspect_secret_output('[{"name":"OTHER_SECRET","type":"secret_text"}]')

        self.assertNotIn("APP_SECURITY_TOKEN_SECRET", result["names"])
        self.assertEqual(result["missing"], ["APP_SECURITY_TOKEN_SECRET"])

    @unittest.skipUnless(shutil.which("node"), "node is not available")
    def test_custom_jsonc_requirements_apply_to_table_fallback(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "worker.jsonc"
            path.write_text(
                '{"name":"fixture","secrets":{/* Required by the Worker */"required":["FIXTURE_TOKEN"]}}',
                encoding="utf-8",
            )
            result = subprocess.run(
                ["node", "--input-type=module", "--eval",
                 "import {readRequiredSecrets, missingRequiredSecrets} "
                 "from './scripts/check_cloudflare_worker_secrets.mjs';"
                 "const names = readRequiredSecrets(process.argv[1]);"
                 "console.log(JSON.stringify([names, missingRequiredSecrets('Name\\nFIXTURE_TOKEN', names)]));",
                 str(path)],
                cwd=ROOT, check=True, capture_output=True, text=True, timeout=10,
            )
        self.assertEqual(json.loads(result.stdout), [["FIXTURE_TOKEN"], []])

    @unittest.skipUnless(shutil.which("node"), "node is not available")
    def test_cli_lists_secrets_for_the_same_config_that_defines_requirements(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            binary = Path(directory) / "wrangler-fixture"
            binary.write_text(r"""#!/bin/sh
printf '%s
' "$@" > "$FIXTURE_ARGS"
printf '%s
' "$FIXTURE_NAMES"
""", encoding="utf-8")
            binary.chmod(0o755)
            args = Path(directory) / "args"
            config = ROOT / "wrangler.jsonc"
            names = json.loads(config.read_text())["secrets"]["required"]
            result = subprocess.run(
                ["node", str(SCRIPT)], cwd=directory, capture_output=True, text=True, timeout=10,
                env={**os.environ, "WRANGLER_BIN": str(binary), "FIXTURE_ARGS": str(args),
                     "FIXTURE_NAMES": json.dumps([{"name": name} for name in names])},
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(args.read_text().splitlines(),
                             ["secret", "list", "--format", "json", "--config", str(config)])


if __name__ == "__main__":
    unittest.main()
