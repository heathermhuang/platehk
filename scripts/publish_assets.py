"""Publish complete asset trees and keep each consumer on one generation."""
from __future__ import annotations

from collections.abc import Callable, Iterator, Sequence
from contextlib import AbstractContextManager, contextmanager, nullcontext
import fcntl
import os
from pathlib import Path
import shutil
import signal
import subprocess
import tempfile


@contextmanager
def _publish_lock(target: Path) -> Iterator[None]:
    target.parent.mkdir(parents=True, exist_ok=True)
    with (target.parent / f".{target.name}.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def _generation_prefix(target: Path) -> str:
    return f".{target.name}-generation-"


def _managed_generation(target: Path) -> Path | None:
    if not target.is_symlink():
        return None
    link = target.readlink()
    if len(link.parts) != 2 or link.name != "assets" or not link.parts[0].startswith(_generation_prefix(target)):
        return None
    return target.parent / link.parent


def _publish_generation(
    target: Path, build: Callable[[Path], None], switch_lock: AbstractContextManager[None],
) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    generation = Path(tempfile.mkdtemp(dir=target.parent, prefix=_generation_prefix(target)))
    switched = False
    try:
        assets = generation / "assets"
        assets.mkdir()
        build(assets)

        with switch_lock:
            previous = _managed_generation(target)
            incoming = generation / "incoming"
            incoming.symlink_to(assets.relative_to(target.parent), target_is_directory=True)
            legacy = generation / "legacy"
            try:
                if target.exists() and not target.is_symlink():
                    if not target.is_dir():
                        raise NotADirectoryError(target)
                    target.rename(legacy)
                incoming.replace(target)
            except BaseException:
                if legacy.exists() and _managed_generation(target) != generation:
                    legacy.rename(target)
                raise
            switched = True
        # Readers pin the tree with hard links before releasing the lock.
        if previous is not None:
            shutil.rmtree(previous)
        if legacy.exists():
            shutil.rmtree(legacy)
    finally:
        if not switched and _managed_generation(target) != generation:
            shutil.rmtree(generation, ignore_errors=True)


def publish(target: Path, build: Callable[[Path], None]) -> None:
    _publish_generation(target, build, _publish_lock(target))


def ensure_published(target: Path, build: Callable[[Path], None], is_ready: Callable[[Path], bool]) -> bool:
    """Publish at most one replacement while concurrent callers wait for a usable tree."""
    def build_ready_assets(assets: Path) -> None:
        build(assets)
        if not is_ready(assets):
            raise RuntimeError("Built assets are missing required files")

    with _publish_lock(target):
        if is_ready(target):
            return False
        _publish_generation(target, build_ready_assets, nullcontext())
        return True


def _pin(target: Path, destination: Path) -> None:
    with _publish_lock(target):
        shutil.copytree(target.resolve(strict=True), destination, copy_function=os.link)


def _terminate(signum: int, _frame: object) -> None:
    raise SystemExit(128 + signum)


@contextmanager
def clean_on_termination() -> Iterator[None]:
    previous_handler = signal.signal(signal.SIGTERM, _terminate)
    try:
        yield
    finally:
        signal.signal(signal.SIGTERM, previous_handler)


def run_with_assets(
    target: Path,
    command: Sequence[str],
    *,
    build: Callable[[Path], None] | None = None,
) -> int:
    """Run a tool with one private tree, either freshly built or pinned from the latest publish."""
    target.parent.mkdir(parents=True, exist_ok=True)
    with clean_on_termination(), tempfile.TemporaryDirectory(dir=target.parent, prefix=f".{target.name}-consumer-") as directory:
        assets = Path(directory) / "assets"
        if build is None:
            _pin(target, assets)
        else:
            assets.mkdir()
            build(assets)
        child = subprocess.Popen([*command, "--assets", str(assets)])
        try:
            status = child.wait()
            return status if status >= 0 else 128 - status
        finally:
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()
