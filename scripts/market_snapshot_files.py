"""Location of local private market snapshots and their contact companions."""

import json
from pathlib import Path


_FILES = json.loads(Path(__file__).with_suffix(".json").read_text(encoding="utf-8"))
MARKET_SNAPSHOT_PATH = Path(_FILES["signals"])
PRIVATE_MARKET_INPUT_DIR = MARKET_SNAPSHOT_PATH.parent


def market_contacts_path(snapshot: Path) -> Path:
    return snapshot.with_name(snapshot.stem + _FILES["contacts_suffix"])
