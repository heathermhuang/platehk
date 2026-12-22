"""Build versioned browser asset references and the service-worker precache."""
from __future__ import annotations

import argparse
from collections.abc import Iterator
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import unquote, urljoin, urlsplit

from auction_datasets import render_dataset_module, render_openapi_dataset_enums
from auction_event_rules import render_auction_event_module


ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "https://publish.invalid"
VERSIONED_REFERENCE = re.compile(r"""(/assets/([^/?"'\s>]+)\?v=)[^"'\s>]+""")
CACHE_VERSION = re.compile(r"""^const CACHE_VERSION = ['"][^'"]+['"];""", re.M)
STAMPED_ASSETS = (
    "analytics.js", "listing-watch.mjs", "ledger.css", "ux.css", "ux.js", "info-shell.js", "index.browser.css",
    "index.browser.js", "decision.css", "index.js", "index.state.js", "index.home.js", "index.webmcp.js",
    "index.config.js", "index.data.js", "index.issue.js", "index.present.js", "index.share.js", "decision.js",
    "auction-outcomes.js", "camera.js", "audit.js", "api-page.js", "search-key.js", "auction-tools.js",
    "auction-datasets.js", "index.preferences.js", "index.market.js", "plate.market.js", "contact-unlock.js",
    "request-deadline.js", "auction-event-range.js", "auction-event-feed.js", "auction-result-page.js",
    "changelog.js", "auction-source.js",
)


# The raw homepage uses these classic scripts in both HTTP and file mode.
HOMEPAGE_SCRIPT_DEPENDENCIES = {
    "index.present.js": ("auction-source.js",),
    "index.browser.js": ("index.config.js",),
    "index.config.js": ("auction-datasets.js",),
    "index.state.js": ("auction-datasets.js",),
    "index.data.js": ("auction-datasets.js", "request-deadline.js", "auction-event-feed.js", "auction-result-page.js"),
    "index.home.js": ("auction-event-range.js",),
    "index.webmcp.js": ("auction-datasets.js", "auction-tools.js"),
    "index.js": (
        "auction-outcomes.js",
        "index.config.js",
        "index.data.js",
        "index.home.js",
        "index.issue.js",
        "index.market.js",
        "index.offline-data.js",
        "index.preferences.js",
        "index.present.js",
        "index.share.js",
        "index.state.js",
        "search-key.js",
        "vendor/qrcode-generator.js",
    ),
}


CLASSIC_MODULES = {
    "auction-source": ("PlateAuctionSource", ("trustedAuctionSource",)),
    "auction-datasets": (
        "PlateAuctionDatasets", ("CHILD_DATASETS", "DATASET_KEYS", "composeAuctionKey", "canonicalIssue", "issueLookupKey", "issueShardPath", "validIssueId"),
    ),
    "search-key": ("PlateSearchKey", ("normalize", "normalizeSearchInput", "validSearchKey", "describePlateMark")),
    "auction-tools": ("PlateAuctionTools", ("createAuctionTools", "readAuctionToolResponse")),
    "request-deadline": ("PlateRequestDeadline", ("withRequestDeadline",)),
    "auction-event-feed": ("PlateAuctionEventFeed", ("EVENT_FEED_TIMEOUT_MS", "readAuctionEventFeed")),
    "auction-result-page": ("PlateAuctionResultPage", ("readResultRows", "readResultPage", "lastResultPage", "loadResultPage")),
    "auction-event-range": (
        "PlateAuctionEventRange",
        ("HK_TIMEZONE", "readAuctionEventRange", "isEstimatedAuctionEvent", "pvrmRegistrationWindow", "trustedAuctionEventUrl"),
    ),
}


def classic_module(source: str, body: str, global_name: str, exports: tuple[str, ...]) -> str:
    body = re.sub(r"^export (?=(?:async )?function |const )", "", body, flags=re.M)
    return (
        f"// Generated from {source} by scripts/browser_assets.py.\n"
        '(() => {\n  "use strict";\n'
        + "".join(f"  {line}\n" if line else "\n" for line in body.rstrip().splitlines())
        + f"  window.{global_name} = Object.freeze({{{', '.join(exports)}}});\n"
        + "})();\n"
    )


def generated_scripts(target: Path) -> Iterator[tuple[Path, str]]:
    modules = {
        "assets/auction-datasets.mjs": render_dataset_module(),
        "assets/auction-event-range.mjs": render_auction_event_module(),
    }
    for source, body in modules.items():
        yield target / source, body
    for name, (global_name, exports) in CLASSIC_MODULES.items():
        source = f"assets/{name}.mjs"
        body = modules[source] if source in modules else (target / source).read_text(encoding="utf-8")
        yield target / f"assets/{name}.js", classic_module(source, body, global_name, exports)


class ShellDependencies(HTMLParser):
    def __init__(self, page: str):
        super().__init__()
        self.base = urljoin(ORIGIN, page)
        self.assets: set[str] = set()
        self.modules: set[str] = set()
        self.scripts: list[tuple[str, dict[str, str | None]]] = []
        self.inert_depth = 0

    def handle_starttag(self, tag, attrs):
        if tag in {"template", "noscript"}:
            self.inert_depth += 1
        attributes = dict(attrs)
        is_module = False
        if tag == "script":
            reference = attributes.get("src")
            is_module = attributes.get("type") == "module"
        elif tag == "link":
            rel = (attributes.get("rel") or "").lower().split()
            if "stylesheet" not in rel and "modulepreload" not in rel:
                return
            reference = attributes.get("href")
            is_module = "modulepreload" in rel
        else:
            return
        if not reference:
            return
        url = urlsplit(urljoin(self.base, reference))
        if url.scheme != "https" or url.netloc != "publish.invalid" or not url.path.startswith("/assets/"):
            return
        if Path(url.path).suffix not in (".js", ".mjs", ".css"):
            return
        asset = "." + url.path + ("?" + url.query if url.query else "")
        self.assets.add(asset)
        if tag == "script" and not self.inert_depth:
            self.scripts.append((url.path.removeprefix("/assets/"), attributes))
        if is_module:
            self.modules.add(asset)


    def handle_endtag(self, tag):
        if tag in {"template", "noscript"} and self.inert_depth:
            self.inert_depth -= 1


def validate_homepage_scripts(scripts: list[tuple[str, dict[str, str | None]]]) -> None:
    dependencies = HOMEPAGE_SCRIPT_DEPENDENCIES
    required = set(dependencies)
    for providers in dependencies.values():
        required.update(providers)

    positions: dict[str, tuple[bool, int]] = {}
    for position, (name, attributes) in enumerate(scripts):
        if name not in required:
            continue
        script_type = (attributes.get("type") or "").strip().lower()
        if "async" in attributes or "nomodule" in attributes or script_type not in {"", "text/javascript", "application/javascript"}:
            raise ValueError(f"Homepage bootstrap requires a synchronous or deferred classic script for {name}")
        if name in positions:
            raise ValueError(f"Duplicate homepage bootstrap script: {name}")
        # Classic blocking scripts execute before deferred ones. Within each
        # group the HTML order is preserved.
        positions[name] = ("defer" in attributes, position)

    missing = sorted(required - positions.keys())
    if missing:
        raise ValueError(f"Missing homepage bootstrap scripts: {', '.join(missing)}")
    for consumer, providers in dependencies.items():
        for provider in providers:
            if positions[provider] >= positions[consumer]:
                raise ValueError(f"Homepage bootstrap needs {provider} to execute before {consumer}")


def _array_pattern(name: str) -> re.Pattern:
    return re.compile(rf"^const {name} = \[.*?\];", re.M | re.S)


def render_precache(target: Path, source: str, *, server_only_roots: tuple[str, ...] = ()) -> str:
    declaration = _array_pattern("SHELL_PAGES").search(source)
    if declaration is None:
        raise ValueError("Service worker is missing SHELL_PAGES")
    pages = json.loads(declaration.group().removeprefix("const SHELL_PAGES = ").removesuffix(";"))
    runtime = _array_pattern("RUNTIME_ASSETS").search(source)
    runtime_paths = json.loads(runtime.group().removeprefix("const RUNTIME_ASSETS = ").removesuffix(";")) if runtime else []
    for reference in (*pages, *runtime_paths):
        url = urlsplit(urljoin(ORIGIN, reference))
        root = unquote(url.path).lstrip("/").partition("/")[0]
        if url.netloc == urlsplit(ORIGIN).netloc and root in server_only_roots:
            raise ValueError(f"Server-only asset in browser precache: {reference}")

    for reference in runtime_paths:
        url = urlsplit(urljoin(ORIGIN, reference))
        if url.netloc == urlsplit(ORIGIN).netloc:
            relative = Path(unquote(url.path).lstrip("/"))
            if ".." in relative.parts or not (target / relative).is_file():
                raise FileNotFoundError(f"Missing runtime asset: {reference}")

    assets: set[str] = set()
    modules: set[str] = set()
    for page in pages:
        parser = ShellDependencies(page)
        filename = "index.html" if page == "./" else page
        parser.feed((target / filename).read_text(encoding="utf-8"))
        if filename == "index.html":
            validate_homepage_scripts(parser.scripts)
        assets.update(parser.assets)
        modules.update(parser.modules)
    modules.update(path for path in runtime_paths if urlsplit(path).path.endswith(".mjs"))
    if modules:
        result = subprocess.run(
            ["node", "--experimental-vm-modules", "--disable-warning=ExperimentalWarning",
             str(ROOT / "scripts/browser_module_assets.mjs"), str(target)],
            input=json.dumps(sorted(modules)), capture_output=True, text=True,
        )
        if result.returncode:
            raise ValueError(f"Invalid offline module graph: {result.stderr.strip()}")
        assets.update(json.loads(result.stdout))
    for asset in assets:
        if not (target / unquote(urlsplit(asset).path)).is_file():
            raise FileNotFoundError(f"Missing shell asset: {asset}")
    block = "const SHELL_ASSETS = " + json.dumps(sorted(assets), indent=2) + ";"
    rendered, count = _array_pattern("SHELL_ASSETS").subn(lambda _: block, source, count=1)
    if count != 1:
        raise ValueError("Service worker is missing SHELL_ASSETS")
    return rendered


def _version_references(source: str, versions: dict[str, str]) -> str:
    return VERSIONED_REFERENCE.sub(
        lambda match: match[1] + versions[match[2]] if match[2] in versions else match[0],
        source,
    )


def _cache_fingerprint(target: Path, public_files: list[Path], source: str) -> str:
    digest = hashlib.sha256()
    for path in public_files:
        if path == target / "sw.js":
            continue
        digest.update(path.relative_to(target).as_posix().encode("utf-8"))
        digest.update(b"\0")
        with path.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
        digest.update(b"\0")
    digest.update(b"sw.js\0")
    digest.update(CACHE_VERSION.sub('const CACHE_VERSION = "";', source, count=1).encode("utf-8"))
    return digest.hexdigest()[:12]


def stamp_browser_assets(target: Path, *, server_only_roots: tuple[str, ...] = ()) -> None:
    for path, content in generated_scripts(target):
        path.write_text(content, encoding="utf-8")
    versions = {
        asset: hashlib.sha256((target / "assets" / asset).read_bytes()).hexdigest()[:12]
        for asset in STAMPED_ASSETS
    }
    public_files = sorted(
        path for path in target.rglob("*")
        if path.relative_to(target).parts[0] not in server_only_roots and path.is_file()
    )
    for page in public_files:
        if page.suffix != ".html" or page == target / "community.html":
            continue
        content = page.read_text(encoding="utf-8")
        if "/assets/analytics.js?" not in content:
            content = content.replace(
                "</head>", '<script defer src="/assets/analytics.js?v=20260915-01"></script>\n</head>'
            )
        page.write_text(_version_references(content, versions), encoding="utf-8")

    sw = target / "sw.js"
    if sw.exists():
        source = _version_references(sw.read_text(encoding="utf-8"), versions)
        source = render_precache(target, source, server_only_roots=server_only_roots)
        fingerprint = _cache_fingerprint(target, public_files, source)
        source, count = CACHE_VERSION.subn(f"const CACHE_VERSION = '{fingerprint}';", source, count=1)
        if count != 1:
            raise ValueError("Service worker is missing CACHE_VERSION")
        sw.write_text(source, encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Check generated scripts, OpenAPI dataset enums and precache")
    args = parser.parse_args()
    openapi = ROOT / "api/openapi.yaml"
    generated = [
        *generated_scripts(ROOT),
        (openapi, render_openapi_dataset_enums(openapi.read_text(encoding="utf-8"))),
    ]
    for path, content in generated:
        if args.check:
            if not path.is_file() or path.read_text(encoding="utf-8") != content:
                parser.exit(1, f"{path.relative_to(ROOT)} changed; run python3 scripts/browser_assets.py\n")
        else:
            path.write_text(content, encoding="utf-8")

    service_worker = ROOT / "sw.js"
    source = service_worker.read_text(encoding="utf-8")
    rendered = render_precache(ROOT, source)
    if args.check:
        if rendered != source:
            parser.exit(1, "Service worker shell changed; run python3 scripts/browser_assets.py\n")
    else:
        service_worker.write_text(rendered, encoding="utf-8")
