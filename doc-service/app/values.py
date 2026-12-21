"""Turns one cell of the workbook into a number, or says why it cannot."""

import re
from typing import Optional

from .headers import CURRENCY_CODES, CURRENCY_SYMBOLS

# Confidence for a number that had to be pulled out of text such as "1.50 USD".
TEXT_NUMBER_CONFIDENCE = 0.7


def parse_number_text(text: str) -> Optional[float]:
    """Reads '1,234.50', '12,50', '€ 4.20' or '1.50 USD'. Returns None if it is not a number."""
    cleaned = text.strip().upper()
    for code in CURRENCY_CODES:
        cleaned = cleaned.replace(code, "")
    for symbol in CURRENCY_SYMBOLS:
        cleaned = cleaned.replace(symbol, "")
    cleaned = cleaned.replace(" ", "").replace("\u00a0", "")

    if not re.fullmatch(r"-?\d[\d.,]*", cleaned):
        return None

    if "," in cleaned and "." in cleaned:
        # Both present: the one that comes last is the decimal separator.
        if cleaned.rfind(",") > cleaned.rfind("."):
            cleaned = cleaned.replace(".", "").replace(",", ".")
        else:
            cleaned = cleaned.replace(",", "")
    elif "," in cleaned:
        # "1,234" is a thousands separator; "12,50" is a decimal comma.
        if re.fullmatch(r"-?\d{1,3}(,\d{3})+", cleaned):
            cleaned = cleaned.replace(",", "")
        else:
            cleaned = cleaned.replace(",", ".")
    try:
        return float(cleaned)
    except ValueError:
        return None


def read_cell(cell: object) -> tuple[Optional[float], float, Optional[str], Optional[str]]:
    """Returns (value, confidence, flag, reason) for one cell."""
    if cell is None or (isinstance(cell, str) and cell.strip() == ""):
        return None, 0.0, "MISSING", "The cell is empty"

    if isinstance(cell, bool):
        return None, 0.0, "NOT_A_NUMBER", f"Expected a number, found '{cell}'"

    if isinstance(cell, (int, float)):
        value = float(cell)
        if value < 0:
            return value, 0.5, "NEGATIVE", "A cost should not be negative"
        return value, 1.0, None, None

    text = str(cell).strip()
    value = parse_number_text(text)
    if value is None:
        return None, 0.0, "NOT_A_NUMBER", f"Expected a number, found '{text}'"
    if value < 0:
        return value, 0.5, "NEGATIVE", "A cost should not be negative"
    return (
        value,
        TEXT_NUMBER_CONFIDENCE,
        "PARSED_FROM_TEXT",
        f"The cell holds text ('{text}'), not a number. Read as {value:g}",
    )
