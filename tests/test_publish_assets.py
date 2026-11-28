import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess
import sys
import tempfile
from threading import Event
import time
import unittest


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
from publish_assets import ensure_published, publish, run_with_assets


class PublishAssetsTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name).resolve()
        self.target = self.root / "public"

    def write_version(self, directory, version):
        (directory / "index.html").write_text(version)
        (directory / "index.json").write_text(version)

    def assert_version(self, directory, expected):
        self.assertEqual((directory / "index.html").read_text(), expected)
        self.assertEqual((directory / "index.json").read_text(), expected)

    def test_failed_first_publish_and_failed_rebuild_leave_no_partial_assets(self):
        def fail(directory):
            (directory / "index.html").write_text("partial")
            raise RuntimeError("build failed")

        with self.assertRaisesRegex(RuntimeError, "build failed"):
            publish(self.target, fail)
        self.assertFalse(self.target.exists())

        self.target.mkdir()
        self.write_version(self.target, "legacy")
        with self.assertRaisesRegex(RuntimeError, "build failed"):
            publish(self.target, fail)
        self.assert_version(self.target, "legacy")
        self.assertEqual(list(self.root.glob(".public-generation-*")), [])

    def test_overlapping_builds_publish_only_after_finishing(self):
        self.target.mkdir()
        self.write_version(self.target, "legacy")
        writing = Event()
        finish = Event()

        def slow_build(directory):
            (directory / "index.html").write_text("slow")
            writing.set()
            if not finish.wait(timeout=10):
                raise TimeoutError("writer did not receive release signal")
            (directory / "index.json").write_text("slow")

        with ThreadPoolExecutor(max_workers=1) as pool:
            slow = pool.submit(publish, self.target, slow_build)
            try:
                self.assertTrue(writing.wait(timeout=5))
                self.assert_version(self.target, "legacy")
                publish(self.target, lambda directory: self.write_version(directory, "fast"))
                self.assertTrue(self.target.is_symlink())
                self.assert_version(self.target, "fast")
            finally:
                finish.set()
            slow.result(timeout=5)
        self.assert_version(self.target, "slow")
        self.assertEqual(list(self.root.glob(".public-generation-*")), [self.target.resolve().parent])

    def test_concurrent_local_readiness_checks_build_once(self):
        self.target.mkdir()
        (self.target / "index.html").write_text("incomplete")
        writing = Event()
        second_check = Event()
        finish = Event()

        def ready(directory):
            return (directory / "index.html").is_file() and (directory / "index.json").is_file()

        def build(directory):
            writing.set()
            if not finish.wait(timeout=5):
                raise TimeoutError("build did not receive release signal")
            self.write_version(directory, "ready")

        def concurrent_check():
            second_check.set()
            return ensure_published(self.target, build, ready)

        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(ensure_published, self.target, build, ready)
            try:
                self.assertTrue(writing.wait(timeout=5))
                second = pool.submit(concurrent_check)
                self.assertTrue(second_check.wait(timeout=5))
                self.assertFalse(ready(self.target))
            finally:
                finish.set()
            self.assertTrue(first.result(timeout=5))
            self.assertFalse(second.result(timeout=5))
        self.assert_version(self.target, "ready")
        self.assertEqual(list(self.root.glob(".public-generation-*")), [self.target.resolve().parent])

    def test_incomplete_build_cannot_replace_the_default_tree(self):
        self.target.mkdir()
        (self.target / "index.html").write_text("previous")
        with self.assertRaisesRegex(RuntimeError, "missing required files"):
            ensure_published(
                self.target,
                lambda assets: (assets / "index.html").write_text("unfinished"),
                lambda assets: (assets / "index.json").is_file(),
            )
        self.assertEqual((self.target / "index.html").read_text(), "previous")
        self.assertFalse(list(self.root.glob(".public-generation-*")))

    def test_consumer_retains_both_files_when_default_generation_changes(self):
        publish(self.target, lambda directory: self.write_version(directory, "old"))
        original = self.target.resolve()
        ready = self.root / "ready"
        finish = self.root / "finish"
        consumer = self.root / "consumer.py"
        consumer.write_text("""
from pathlib import Path
import sys
import time

ready, finish = map(Path, sys.argv[1:3])
assets = Path(sys.argv[4])
ready.write_text(str(assets))
for _ in range(500):
    if finish.exists():
        break
    time.sleep(0.01)
else:
    raise TimeoutError("reader did not receive release signal")
print((assets / "index.html").read_text(), (assets / "index.json").read_text())
""")
        with self.launch_consumer([sys.executable, str(consumer), str(ready), str(finish)]) as process:
            try:
                self.wait_until_ready(ready, process)
                publish(self.target, lambda directory: self.write_version(directory, "new"))
                self.assertFalse(original.exists())
                self.assert_version(self.target, "new")
            finally:
                finish.touch()
            stdout, stderr = process.communicate(timeout=10)
        self.assertEqual(process.returncode, 0, stderr)
        self.assertEqual(stdout.strip(), "old old")
        self.assertFalse(Path(ready.read_text()).exists())

    def launch_consumer(self, command):
        return subprocess.Popen(
            [
                sys.executable, "-c",
                "import sys; from pathlib import Path; from publish_assets import run_with_assets; "
                "raise SystemExit(run_with_assets(Path(sys.argv[1]), sys.argv[2:]))",
                str(self.target), *command,
            ],
            env={**os.environ, "PYTHONPATH": str(SCRIPTS)},
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        )

    def wait_until_ready(self, ready, process):
        for _ in range(500):
            if ready.is_file() and ready.stat().st_size:
                return
            if process.poll() is not None:
                break
            time.sleep(0.01)
        self.fail("consumer did not write its readiness file")

    def test_terminated_consumer_releases_its_assets(self):
        publish(self.target, lambda directory: self.write_version(directory, "shared"))
        ready = self.root / "ready"
        command = [
            sys.executable, "-c",
            "from pathlib import Path; import sys, time; "
            "Path(sys.argv[1]).write_text(sys.argv[3]); time.sleep(30)",
            str(ready),
        ]
        with self.launch_consumer(command) as process:
            try:
                self.wait_until_ready(ready, process)
            finally:
                process.terminate()
            _, stderr = process.communicate(timeout=10)
        self.assertEqual(process.returncode, 143, stderr)
        self.assertFalse(Path(ready.read_text()).exists())
        self.assert_version(self.target, "shared")

    def test_fresh_consumer_preserves_shared_publish_and_returns_exit_status(self):
        publish(self.target, lambda directory: self.write_version(directory, "shared"))
        previous = self.target.readlink()
        command = [
            sys.executable, "-c",
            "from pathlib import Path; import sys; "
            "assert (Path(sys.argv[2]) / 'index.json').read_text() == 'fresh'; raise SystemExit(7)",
        ]
        self.assertEqual(
            run_with_assets(self.target, command, build=lambda directory: self.write_version(directory, "fresh")),
            7,
        )
        self.assertEqual(self.target.readlink(), previous)
        self.assert_version(self.target, "shared")
        self.assertEqual(list(self.root.glob(".public-consumer-*")), [])


if __name__ == "__main__":
    unittest.main()
