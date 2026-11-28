"""Search keys and ranking shared by the aggregate auction builders."""

CURATED_SEARCH_QUERIES = ("88", "8888", "HK", "AA", "AB", "XX", "VV", "A1", "HK88", "HK8")


def search_plate_key(value) -> str:
    if isinstance(value, list):
        raw = "".join(str(part or "") for part in value)
    elif value is None:
        raw = ""
    else:
        raw = str(value)
    return (
        raw.upper()
        .replace(" ", "")
        .replace("I", "1")
        .replace("O", "0")
        .replace("Q", "")
        .strip()
    )


def row_search_key(row: dict) -> str:
    return search_plate_key(row.get("single_line") or row.get("double_line"))


def amount_desc_search_order(row: dict) -> tuple[int, str, str]:
    amount = row.get("amount_hkd")
    return (
        -(int(amount) if amount is not None else -1),
        str(row.get("auction_date") or ""),
        str(row.get("single_line") or ""),
    )
