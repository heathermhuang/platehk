"""Shared text and word-cell parsing for traditional auction PDFs."""

import re
from collections.abc import Iterable, Iterator
from contextlib import ExitStack, contextmanager
from datetime import date
from itertools import chain
from pathlib import Path
from typing import Optional

if __package__:
    from ._vendor import pdfplumber
else:
    from _vendor import pdfplumber

import pypdfium2 as pdfium


DATE_ZH_RE = re.compile(r"(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日")
DATE_EN_RE_DMY = re.compile(r"\b(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})\b")
DATE_EN_RE_MDY = re.compile(r"\b([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})\b")
ENGLISH_MONTHS = {
    month: number for number, month in enumerate((
        "january", "february", "march", "april", "may", "june",
        "july", "august", "september", "october", "november", "december",
    ), start=1)
}
AMOUNT_RE = re.compile(r"@?\$?\s*([0-9][0-9,]*)")
UNSOLD_RE = re.compile(r"^(U/S|UNSOLD|未售出)$", re.IGNORECASE)
TOTAL_EN_RE = re.compile(
    r"Total\s+sale\s+proceeds\s+from\s+today'?s\s+auction\s*[:：]?\s*(?:HK)?\s*\$?\s*([0-9,]+)",
    re.IGNORECASE,
)
TOTAL_ZH_RE = re.compile(r"全日拍賣所得款項\s*[:：]?\s*(?:HK)?\s*\$?\s*([0-9,]+)", re.IGNORECASE)
TOTAL_ZH_PROCEEDS_RE = re.compile(r"拍賣所得\s*\$?\s*([0-9,]+)")
TOTAL_EN_PROCEEDS_RE = re.compile(r"The\s+total\s+proceeds\s+of\s*\$?\s*([0-9,]+)", re.IGNORECASE)
PH_AMOUNT_TOKEN_RE = re.compile(r"^\d{1,3}(?:,\d{3})+$")
_PLATE_PREFIX_RE = re.compile(r"^[A-Z]{1,2}$")
_PLATE_NUMBER_RE = re.compile(r"^\d{1,4}$")
_PHYSICAL_FULL_MARK_RE = re.compile(r"\b\*?\s*([A-Z]{1,2})\s+(\d{1,4})\s+(@?\d{1,3}(?:,\d{3})+|\d{4,9})\b")
_PHYSICAL_LETTERS_ONLY_RE = re.compile(r"\b\*?\s*([A-Z]{1,2})\s+([0-9]{1,3}(?:,[0-9]{3})+)\b")
_PHYSICAL_DIGITS_ONLY_RE = re.compile(r"\b\*?\s*(\d{1,4})\s+([0-9]{1,3}(?:,[0-9]{3})+)\b")
_TRAILING_PREFIX_RE = re.compile(r"[A-Z]{1,2}\s*$")
_EAUCTION_MARK = r"\b([A-Z]{1,2})\s+(\d{1,4})"
_EAUCTION_PAID_AMOUNT = r"@?\d{1,3}(?:,\d{3})*|\d{1,9}"
_EAUCTION_PAID_ROW_RE = re.compile(rf"{_EAUCTION_MARK}\s+({_EAUCTION_PAID_AMOUNT})\b")
_EAUCTION_RESULT_ROW_RE = re.compile(rf"{_EAUCTION_MARK}\s+({_EAUCTION_PAID_AMOUNT}|U/S)\b")
_DATE_RANGE_ZH_RE = re.compile(r"(\d{4})年(\d{1,2})月(\d{1,2})日至(\d{4})年(\d{1,2})月(\d{1,2})日")
_DATE_RANGE_ZH_SAME_YEAR_RE = re.compile(r"(\d{4})年(\d{1,2})月(\d{1,2})日至(\d{1,2})月(\d{1,2})日")
_DATE_RANGE_EN_SAME_MONTH_RE = re.compile(r"\b(\d{1,2})\s*-\s*(\d{1,2})\s+([A-Za-z]+)\s+(20\d{2})\b")
_DATE_RANGE_EN_CROSS_MONTH_RE = re.compile(r"\b(\d{1,2})\s+([A-Za-z]+)\s*-\s*(\d{1,2})\s+([A-Za-z]+)\s+(20\d{2})\b")


def normalize_space(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip()


def _iso_date(year: int, month: int, day: int) -> Optional[str]:
    try:
        return date(year, month, day).isoformat()
    except ValueError:
        return None


def extract_zh_date_from_text(text: str) -> Optional[str]:
    match = DATE_ZH_RE.search(text or "")
    return _iso_date(*map(int, match.groups())) if match else None


def _header_date(raw: str) -> Optional[str]:
    chinese_date = extract_zh_date_from_text(raw) or extract_zh_date_from_text(re.sub(r"\s+", "", raw))
    if chinese_date:
        return chinese_date
    text = normalize_space(raw)
    for pattern, day_first in ((DATE_EN_RE_DMY, True), (DATE_EN_RE_MDY, False)):
        match = pattern.search(text)
        if not match:
            continue
        first, second, year = match.groups()
        day, month_name = (first, second) if day_first else (second, first)
        month = ENGLISH_MONTHS.get(month_name.lower())
        if month is not None:
            candidate = _iso_date(int(year), month, int(day))
            if candidate:
                return candidate
    return None


@contextmanager
def _open_pdf(pdf_path: Path) -> Iterator[pdfium.PdfDocument]:
    document = pdfium.PdfDocument(str(pdf_path))
    try:
        yield document
    finally:
        document.close()


def _page_text(document: pdfium.PdfDocument, index: int) -> str:
    return document[index].get_textpage().get_text_range()


def extract_tvrm_header_date(pdf_path: Path, *, tolerate_open_failure: bool = False) -> Optional[str]:
    with ExitStack() as stack:
        try:
            document = stack.enter_context(_open_pdf(pdf_path))
        except Exception:
            if tolerate_open_failure:
                return None
            raise
        for page_index in range(min(len(document), 3)):
            raw = _page_text(document, page_index) or ""
            candidate = _header_date(raw)
            if candidate:
                return candidate
        return None


def parse_amount_hkd(raw: Optional[str]) -> Optional[int]:
    if raw is None:
        return None
    t = normalize_space(str(raw))
    if not t:
        return None
    if UNSOLD_RE.fullmatch(t):
        return None
    m = AMOUNT_RE.search(t)
    if not m:
        return None
    try:
        return int(m.group(1).replace(",", ""))
    except ValueError:
        return None


def extract_eauction_range_label(text: str, *, full_chinese_range_only: bool = False) -> Optional[str]:
    # PDFium can insert whitespace between digits in the Chinese header.
    compact_text = re.sub(r"\s+", "", text)
    full_chinese = _DATE_RANGE_ZH_RE.search(compact_text)
    if full_chinese:
        y1, m1, d1, y2, m2, d2 = map(int, full_chinese.groups())
        return f"{y1}年{m1}月{d1}日至{y2}年{m2}月{d2}日"
    if full_chinese_range_only:
        return None

    same_year_chinese = _DATE_RANGE_ZH_SAME_YEAR_RE.search(compact_text)
    if same_year_chinese:
        year, m1, d1, m2, d2 = map(int, same_year_chinese.groups())
        return f"{year}年{m1}月{d1}日至{year}年{m2}月{d2}日"

    normalized = normalize_space(text)
    same_month = _DATE_RANGE_EN_SAME_MONTH_RE.search(normalized)
    if same_month:
        d1, d2, month_name, year = same_month.groups()
        month = ENGLISH_MONTHS.get(month_name.lower())
        if month is None:
            return None
        return f"{year}年{month}月{int(d1)}日至{year}年{month}月{int(d2)}日"

    cross_month = _DATE_RANGE_EN_CROSS_MONTH_RE.search(normalized)
    if cross_month:
        d1, month1, d2, month2, year = cross_month.groups()
        m1 = ENGLISH_MONTHS.get(month1.lower())
        m2 = ENGLISH_MONTHS.get(month2.lower())
        if m1 is not None and m2 is not None:
            return f"{year}年{m1}月{int(d1)}日至{year}年{m2}月{int(d2)}日"
    return None


def parse_eauction_text_rows(text: str, *, include_unsold: bool) -> list[dict]:
    pattern = _EAUCTION_RESULT_ROW_RE if include_unsold else _EAUCTION_PAID_ROW_RE
    rows: dict[tuple[str, Optional[int]], dict] = {}
    for match in pattern.finditer(text):
        prefix, number, raw_amount = match.groups()
        amount = parse_amount_hkd(raw_amount)
        if amount is None and not UNSOLD_RE.fullmatch(raw_amount):
            continue
        single_line = f"{prefix} {number}"
        # Repeated rows keep their first position and their last raw evidence.
        rows[single_line, amount] = {
            "single_line": single_line,
            "double_line": None,
            "amount_hkd": amount,
            "amount_raw": raw_amount,
        }
    return list(rows.values())


def iter_physical_table_rows(pdf_path: Path, *, allow_sparse_marks: bool, include_unsold: bool = False) -> Iterator[dict]:
    """Read priced and explicitly unsold rows from adjacent prefix, number and amount cells."""
    with pdfplumber.open(str(pdf_path)) as document:
        for page_no, page in enumerate(document.pages, start=1):
            for table in page.extract_tables() or []:
                for row in table:
                    if not row:
                        continue
                    cells = [normalize_space(cell or "") for cell in row]
                    index = 0
                    while index + 2 < len(cells):
                        prefix, number, raw_amount = cells[index:index + 3]
                        has_prefix = _PLATE_PREFIX_RE.fullmatch(prefix)
                        has_number = _PLATE_NUMBER_RE.fullmatch(number)
                        full_mark = has_prefix and has_number
                        sparse_mark = allow_sparse_marks and (
                            (has_prefix and not number) or (has_number and not prefix)
                        )
                        if not (full_mark or sparse_mark):
                            index += 1
                            continue
                        # A valid mark still consumes three cells when it was unsold.
                        index += 3
                        amount = parse_amount_hkd(raw_amount)
                        if amount is not None or (include_unsold and UNSOLD_RE.fullmatch(raw_amount)):
                            yield {
                                "single_line": f"{prefix} {number}".strip(),
                                "double_line": None,
                                "amount_hkd": amount,
                                "amount_raw": raw_amount,
                                "page": page_no,
                            }


def parse_physical_handout(pdf_path: Path, day: str, url: str, *, include_unsold: bool) -> tuple[list[dict], Optional[int]]:
    rows = [
        {
            "auction_date": day,
            "single_line": table_row["single_line"],
            "double_line": table_row["double_line"],
            "amount_hkd": table_row["amount_hkd"],
            "amount_raw": table_row["amount_raw"],
            "pdf_url": url,
            "page": table_row["page"],
        }
        for table_row in iter_physical_table_rows(pdf_path, allow_sparse_marks=True, include_unsold=include_unsold)
    ]
    total = extract_total_sale_proceeds(pdf_path)
    if total is not None and sum(row["amount_hkd"] or 0 for row in rows) != total:
        # Table extraction can miss rows outside its detected grid. Use the
        # existing positional parser only when it reconciles to the official total.
        word_rows = parse_physical_rows_by_words(pdf_path)
        table_records = {(row["single_line"], row["amount_hkd"]) for row in rows if row["amount_hkd"] is not None}
        word_records = {(row["single_line"], row["amount_hkd"]) for row in word_rows}
        if table_records <= word_records and sum(row["amount_hkd"] for row in word_rows) == total:
            rows = [row for row in rows if row["amount_hkd"] is None] + [
                {
                    **row,
                    "auction_date": day,
                    "pdf_url": url,
                }
                for row in word_rows
            ]
    return rows, total


def parse_physical_rows_by_words(pdf_path: Path) -> list[dict]:
    # Robust for multi-column PDFs; avoids false positives like extracting the "1" from "RR 1 830,000".
    rows: list[dict] = []
    try:
        with pdfplumber.open(str(pdf_path)) as doc:
            for page_no, page in enumerate(doc.pages, start=1):
                words = page.extract_words() or []

                # Bucket words into lines by y coordinate.
                lines: list[dict] = []
                for w in words:
                    txt = (w.get("text") or "").strip()
                    if not txt:
                        continue
                    top = float(w.get("top") or 0.0)
                    x0 = float(w.get("x0") or 0.0)
                    for line in lines:
                        if abs(float(line["y"]) - top) <= 2.0:
                            line["toks"].append((x0, txt))
                            break
                    else:
                        lines.append({"y": top, "toks": [(x0, txt)]})

                for line in lines:
                    toks = [t for _, t in sorted(line["toks"], key=lambda x: x[0])]
                    if not any(PH_AMOUNT_TOKEN_RE.fullmatch(t) for t in toks):
                        continue
                    pending: list[str] = []
                    for t in toks:
                        if t == "$":
                            continue
                        if UNSOLD_RE.fullmatch(t):
                            pending = []
                            continue
                        if PH_AMOUNT_TOKEN_RE.fullmatch(t):
                            if not pending:
                                continue
                            # Normalize mark tokens.
                            cleaned = []
                            for x in pending:
                                x = (x or "").strip()
                                if not x or x in {"*", ".", "$"}:
                                    continue
                                cleaned.append(x.lstrip("*"))
                            # Drop leading item indices like "19." / "19" when followed by real mark tokens.
                            while len(cleaned) > 1 and re.fullmatch(r"\d+\.?", cleaned[0]):
                                cleaned.pop(0)
                            mark = normalize_space(" ".join(cleaned)).upper()
                            pending = []
                            if not mark:
                                continue
                            # Only accept likely TVRM mark patterns.
                            compact = mark.replace(" ", "")
                            if re.fullmatch(r"\d{1,4}", compact):
                                sl = compact
                            else:
                                mm = re.fullmatch(r"([A-Z]{1,2})(\d{1,4})", compact)
                                if mm:
                                    sl = f"{mm.group(1)} {mm.group(2)}"
                                else:
                                    mm2 = re.fullmatch(r"([A-Z]{1,2})\s+(\d{1,4})", mark)
                                    if mm2:
                                        sl = f"{mm2.group(1)} {mm2.group(2)}"
                                    elif re.fullmatch(r"[A-Z]{1,2}", compact):
                                        sl = compact
                                    else:
                                        continue
                            try:
                                amt = int(t.replace(",", ""))
                            except ValueError:
                                continue
                            rows.append({"single_line": sl, "double_line": None, "amount_hkd": amt, "page": page_no})
                            continue
                        pending.append(t)
    except Exception:
        return []

    uniq = {}
    for r in rows:
        uniq[(r["single_line"], r["amount_hkd"])] = r
    return list(uniq.values())


def _is_traditional_header(raw: str) -> bool:
    # Historic result folders contain both traditional and personalized handouts.
    text = normalize_space(raw).lower()
    if "traditional vehicle registration marks" in text:
        return True
    if "personalized vehicle registration marks" in text:
        return False
    return "傳統車輛登記號碼" in raw


def _iter_legacy_physical_text_rows(pages: Iterable[str]) -> Iterator[dict]:
    patterns = (_PHYSICAL_FULL_MARK_RE, _PHYSICAL_LETTERS_ONLY_RE, _PHYSICAL_DIGITS_ONLY_RE)
    for page_no, raw in enumerate(pages, start=1):
        text = raw or ""
        for pattern in patterns:
            for match in pattern.finditer(text):
                if pattern is _PHYSICAL_DIGITS_ONLY_RE:
                    # A regular mark's number must not be emitted as a standalone mark.
                    preceding = text[max(0, match.start() - 6):match.start()]
                    if _TRAILING_PREFIX_RE.search(preceding):
                        continue
                *mark, raw_amount = match.groups()
                amount = parse_amount_hkd(raw_amount)
                if amount is not None:
                    yield {
                        "single_line": " ".join(mark),
                        "double_line": None,
                        "amount_hkd": amount,
                        "page": page_no,
                    }


def parse_legacy_physical_pdf(pdf_path: Path) -> list[dict]:
    """Recover paid rows from a historical traditional physical handout."""
    with ExitStack() as stack:
        try:
            document = stack.enter_context(_open_pdf(pdf_path))
            first_page = _page_text(document, 0) or ""
        except Exception:
            return []
        if not _is_traditional_header(first_page):
            return []

        rows = parse_physical_rows_by_words(pdf_path)
        if rows:
            return rows

        remaining_pages = (_page_text(document, index) for index in range(1, len(document)))
        rows = list(_iter_legacy_physical_text_rows(chain((first_page,), remaining_pages)))

    if not rows:
        try:
            for row in iter_physical_table_rows(pdf_path, allow_sparse_marks=False):
                row.pop("amount_raw")
                rows.append(row)
        except Exception:
            # A failed table page does not invalidate rows extracted from earlier pages.
            pass

    return list({(row["single_line"], row["amount_hkd"]): row for row in rows}.values())


def extract_total_sale_proceeds(pdf_path: Path) -> Optional[int]:
    with _open_pdf(pdf_path) as document:
        for page_index in reversed(range(len(document))):
            text = normalize_space(_page_text(document, page_index))
            match = (
                TOTAL_EN_RE.search(text)
                or TOTAL_ZH_RE.search(text)
                or TOTAL_EN_PROCEEDS_RE.search(text)
                or TOTAL_ZH_PROCEEDS_RE.search(text)
            )
            if match:
                return parse_amount_hkd(match.group(1))
    return None
