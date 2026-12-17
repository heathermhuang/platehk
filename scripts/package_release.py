"""Build a complete Plate.hk release archive at its requested path."""

import argparse
import gzip
import shutil
import sys
import tarfile
from datetime import datetime
from fnmatch import fnmatchcase
from pathlib import Path
from uuid import uuid4

from asset_copy import COPY_TEMP_PREFIX, LOCAL_METADATA_PATTERNS, atomic_output_path
from market_snapshot_files import PRIVATE_MARKET_INPUT_DIR
from publish_assets import clean_on_termination

ROOT = Path(__file__).resolve().parents[1]

SMOKE_MEMBERS = (
    "data/all.search.meta.json",
    "data/all.prefix1.top200.json",
    "data/all.tvrm_legacy_overlap.json",
    "data/hot_search/manifest.json",
    "data/hot_search/all_amount_desc/88.json",
    "api/v1/index.json",
    "index.html",
    "favicon.ico",
    "apple-touch-icon.png",
    "apple-touch-icon-precomposed.png",
    "prices.html",
    "discover.html",
    "auctions.html",
    "availability.html",
    "plate.html",
    "shortlist.html",
    "about.html",
    "camera.html",
    "mcp.html",
    "community.html",
    "plates/index.html",
    "plates/directory/index.html",
    "plates/88.html",
    "sitemap.xml",
    "robots.txt",
    "llms.txt",
    "agent.md",
    "sw.js",
)

FULL_MEMBERS = (
    "data",
    "api/v1",
    "index.html",
    "favicon.ico",
    "apple-touch-icon.png",
    "apple-touch-icon-precomposed.png",
    "prices.html",
    "discover.html",
    "auctions.html",
    "availability.html",
    "plate.html",
    "shortlist.html",
    "about.html",
    "camera.html",
    "api.html",
    "audit.html",
    "mcp.html",
    "community.html",
    "landing.html",
    "changelog.html",
    "privacy.html",
    "terms.html",
    "plates",
    "auction-results",
    "sitemap.xml",
    "robots.txt",
    "llms.txt",
    "agent.md",
    "sw.js",
    "assets",
)

FULL_EXCLUSIONS = (
    PRIVATE_MARKET_INPUT_DIR.as_posix(),
    "data/pdfs",
    "data/results.json",
    "data/results.slim.json",
    "data/tvrm_physical/pdfs",
    "data/tvrm_physical/results.json",
    "data/tvrm_physical/results.slim.json",
    "data/tvrm_eauction/results.json",
    "data/tvrm_eauction/results.slim.json",
    "data/tvrm_legacy/results.json",
    "data/tvrm_legacy/results.slim.json",
)


def _add_member(archive: tarfile.TarFile, relative: Path, omitted: set[Path]) -> None:
    if relative in omitted or relative.name.startswith(COPY_TEMP_PREFIX):
        return
    if any(fnmatchcase(relative.name, pattern) for pattern in LOCAL_METADATA_PATTERNS):
        return
    source = ROOT / relative
    # Filter before tarfile registers the inode, so omissions cannot create dangling hardlinks.
    archive.add(source, arcname=relative.as_posix(), recursive=False)
    if not source.is_symlink() and source.is_dir():
        for child in sorted(source.iterdir()):
            _add_member(archive, relative / child.name, omitted)


def package_release(destination: Path, *, smoke: bool) -> None:
    destination = destination.resolve()
    members = tuple(map(Path, SMOKE_MEMBERS if smoke else FULL_MEMBERS))
    omitted = set() if smoke else {Path(path) for path in FULL_EXCLUSIONS}
    if destination.is_relative_to(ROOT):
        relative = destination.relative_to(ROOT)
        if relative in members:
            raise ValueError(f"Release output would overwrite a required input: {relative}")
        omitted.add(relative)
    with clean_on_termination(), atomic_output_path(destination) as pending:
        with (
            pending.open("wb") as output,
            gzip.GzipFile(filename="", fileobj=output, mode="wb", compresslevel=1) as compressed,
        ):
            with tarfile.open(fileobj=compressed, mode="w|") as archive:
                for member in members:
                    _add_member(archive, member, omitted)
        try:
            shutil.copymode(destination, pending)
        except FileNotFoundError:
            pass


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--smoke", action="store_true")
    parser.add_argument("output", nargs="?", metavar="output.tar.gz")
    args = parser.parse_args()

    releases = ROOT / ".tmp" / "releases"
    releases.mkdir(parents=True, exist_ok=True)
    output = args.output
    if not output:
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        profile = "smoke" if args.smoke else "full"
        output = str(releases / f"platehk-release-{stamp}-{profile}-{uuid4().hex[:12]}.tar.gz")
    try:
        package_release(ROOT / output, smoke=args.smoke)
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        return 1
    print(output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
