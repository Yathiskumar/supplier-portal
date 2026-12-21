"""Maps the column headers of a supplier's workbook to the template's fields.

Suppliers rename and re-order columns, so headers are compared to a list of
known names for each field. An exact match is trusted fully; a close match is
accepted with lower confidence.
"""

import re
from typing import Optional

from rapidfuzz import fuzz

COST_FIELDS = ["material", "process", "overhead", "tooling", "logistics", "margin", "totalUnitPrice"]
PART_NUMBER = "partNumber"

# The names each field is known by. The first one is the template's own header.
ALIASES: dict[str, list[str]] = {
    PART_NUMBER: ["part number", "part no", "part", "part id", "item number", "item no", "item", "pn"],
    "material": ["material", "materials", "raw material", "material price"],
    "process": ["process", "processing", "manufacturing", "conversion", "labour", "labor"],
    "overhead": ["overhead", "overheads", "oh", "indirect"],
    "tooling": ["tooling", "tooling amortisation", "tooling amortization", "tool", "tools"],
    "logistics": ["logistics", "freight", "transport", "shipping", "logistics and packaging"],
    "margin": ["margin", "profit", "profit margin", "markup"],
    "totalUnitPrice": ["total unit price", "unit price", "total price", "total", "piece price", "price"],
}

# A header must score at least this (0 to 100) to be accepted as a field.
MATCH_THRESHOLD = 80
# Below this, the match is accepted but the buyer is asked to check it.
SURE_THRESHOLD = 90

CURRENCY_CODES = {"EUR", "USD", "GBP", "JPY", "CNY", "KRW", "INR", "CHF", "SEK", "MXN", "THB"}
CURRENCY_SYMBOLS = {"€": "EUR", "$": "USD", "£": "GBP", "¥": "JPY", "₹": "INR", "₩": "KRW"}

# Words that say nothing about which field a header is.
_NOISE = {"cost", "costs", "amount", "per", "in", "the", "of"} | {c.lower() for c in CURRENCY_CODES}


def normalise(text: object) -> str:
    """Lower-case, drop punctuation and noise words: 'Raw Material Cost (EUR)' -> 'raw material'."""
    words = re.sub(r"[^a-z0-9]+", " ", str(text).lower()).split()
    return " ".join(w for w in words if w not in _NOISE)


_NORMALISED_ALIASES = {field: [normalise(a) for a in names] for field, names in ALIASES.items()}


def score_header(header: object, field: str) -> float:
    """How well a header matches a field, from 0 to 100. 100 means an exact known name."""
    text = normalise(header)
    if not text:
        return 0.0
    best = 0.0
    for alias in _NORMALISED_ALIASES[field]:
        if text == alias:
            return 100.0
        # Very short strings ("oh", "pn") are only trusted on an exact match.
        if len(text) < 4 or len(alias) < 4:
            continue
        # token_set_ratio ignores word order and extra words. Capped at 95 so
        # an exact match always wins over a close one.
        best = max(best, min(fuzz.token_set_ratio(text, alias), 95.0))
    return best


def best_field(header: object) -> tuple[Optional[str], float]:
    """The field a header most looks like, with its score."""
    scored = [(score_header(header, field), field) for field in ALIASES]
    score, field = max(scored)
    return (field, score) if score >= MATCH_THRESHOLD else (None, score)


def map_columns(headers: list[object]) -> dict[str, tuple[int, float]]:
    """Assigns columns to fields: {field: (column index, score)}.

    Best matches are assigned first, and each column and each field is used once.
    """
    candidates = []
    for index, header in enumerate(headers):
        if header is None or str(header).strip() == "":
            continue
        for field in ALIASES:
            score = score_header(header, field)
            if score >= MATCH_THRESHOLD:
                candidates.append((score, index, field))

    mapping: dict[str, tuple[int, float]] = {}
    used_columns: set[int] = set()
    # Highest score first; on a tie the left-most column wins.
    for score, index, field in sorted(candidates, key=lambda c: (-c[0], c[1])):
        if field in mapping or index in used_columns:
            continue
        mapping[field] = (index, score)
        used_columns.add(index)
    return mapping
