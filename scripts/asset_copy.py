"""Copy generated assets without exposing a partial replacement."""

from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory


COPY_TEMP_PREFIX = ".asset-copy-"
LOCAL_METADATA_PATTERNS = (".DS_Store", "._*")


@contextmanager
def atomic_output_path(target: Path) -> Iterator[Path]:
    target.parent.mkdir(parents=True, exist_ok=True)
    # Keep the unfinished file out of the published tree and on the same filesystem.
    with TemporaryDirectory(dir=target.parent, prefix=COPY_TEMP_PREFIX) as directory:
        pending = Path(directory) / "contents"
        yield pending
        pending.replace(target)


def copy_file_bytes(src: str | Path, dst: str | Path) -> str:
    source = Path(src)
    target = Path(dst)
    with atomic_output_path(target) as pending:
        try:
            subprocess.run(
                ["cp", "-c", str(source), str(pending)],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=10,
            )
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError(f"Timed out clone-copying {source}; the file may be cloud-evicted.") from exc
        except (OSError, subprocess.CalledProcessError):
            with source.open("rb") as input_file, pending.open("wb") as output_file:
                shutil.copyfileobj(input_file, output_file, length=1024 * 1024)
    return str(target)
