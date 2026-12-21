"""The extraction pipeline: workbook bytes in, checked fields out.

1. Find the sheet and the header row.
2. Map columns to the template's fields.
3. Read the value of each field for each part row.
4. Validate: missing values, total against its parts, currency against the RFQ.
"""

import io
import re
from typing import Optional

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter

from .headers import (
    COST_FIELDS,
    CURRENCY_CODES,
    CURRENCY_SYMBOLS,
    PART_NUMBER,
    SURE_THRESHOLD,
    best_field,
    map_columns,
)
from .models import ColumnMatch, CurrencyResult, ExtractionResult, FieldResult, RowResult
from .values import read_cell

# Limits, so a huge or hostile file cannot keep the service busy.
MAX_HEADER_SCAN_ROWS = 30
MAX_DATA_ROWS = 200
MAX_COLUMNS = 40
# A header row must contain at least this many recognisable field names.
MIN_HEADER_MATCHES = 3

COMPONENTS = [f for f in COST_FIELDS if f != "totalUnitPrice"]


class ExtractionError(Exception):
    """The file could not be processed at all. Carries a code the API can show."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


Grid = list[tuple]


def _load_grids(data: bytes) -> dict[str, Grid]:
    """Reads the top-left block of every sheet into memory as plain values."""
    try:
        # read_only: streams the file. data_only: gives a formula's last result, not its text.
        workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception as err:  # openpyxl raises many different errors for bad files
        raise ExtractionError("NOT_A_WORKBOOK", "The file is not a readable .xlsx workbook") from err

    grids = {}
    for sheet in workbook.worksheets:
        rows = sheet.iter_rows(
            max_row=MAX_HEADER_SCAN_ROWS + MAX_DATA_ROWS, max_col=MAX_COLUMNS, values_only=True
        )
        grids[sheet.title] = list(rows)
    workbook.close()
    return grids


def _find_header(grids: dict[str, Grid]) -> tuple[str, int]:
    """Picks the sheet and row whose cells look most like the template's headers."""
    best = (0, "", -1)
    for title, grid in grids.items():
        for index, row in enumerate(grid[:MAX_HEADER_SCAN_ROWS]):
            matched_fields = {best_field(cell)[0] for cell in row if cell is not None}
            matched_fields.discard(None)
            if len(matched_fields) > best[0]:
                best = (len(matched_fields), title, index)

    matches, title, index = best
    if matches < MIN_HEADER_MATCHES:
        raise ExtractionError(
            "HEADER_NOT_FOUND",
            "No row in the workbook looks like the cost breakdown header "
            "(material, process, overhead, tooling, logistics, margin, total unit price)",
        )
    return title, index


def _as_currency(text: object) -> Optional[str]:
    """'eur', 'EUR (Euro)' or '€' -> 'EUR'. None if there is no currency in the text."""
    upper = str(text).upper()
    for code in CURRENCY_CODES:
        if re.search(rf"\b{code}\b", upper):
            return code
    for symbol, code in CURRENCY_SYMBOLS.items():
        if symbol in upper:
            return code
    return None


def _find_currency(grid: Grid, header_index: int) -> Optional[str]:
    """Looks for a 'Currency' label above the header, then for a code in the headers."""
    for row in grid[:header_index]:
        for position, cell in enumerate(row):
            if not isinstance(cell, str) or not re.match(r"^\s*curr(ency)?\b", cell, re.IGNORECASE):
                continue
            # "Currency: EUR" in one cell, or the value in a cell to the right.
            for candidate in [cell.split(":", 1)[-1] if ":" in cell else None, *row[position + 1 :]]:
                if candidate is not None and (code := _as_currency(candidate)):
                    return code
    for cell in grid[header_index]:
        if cell is not None and (code := _as_currency(cell)):
            return code
    return None


def _check_currency(found: Optional[str], rfq_currency: Optional[str]) -> CurrencyResult:
    if found is None:
        return CurrencyResult(
            flag="CURRENCY_NOT_FOUND", reason="No currency was found in the workbook"
        )
    if rfq_currency and found != rfq_currency.upper():
        return CurrencyResult(
            value=found,
            confidence=1.0,
            flag="CURRENCY_MISMATCH",
            reason=f"The workbook is in {found} but the RFQ is in {rfq_currency.upper()}",
        )
    return CurrencyResult(value=found, confidence=1.0)


def _check_total(fields: dict[str, FieldResult]) -> None:
    """Flags the total if it does not equal the sum of its parts, or cannot be checked."""
    total = fields["totalUnitPrice"]
    if total.value is None:
        return  # already flagged as missing or not a number

    missing = [name for name in COMPONENTS if fields[name].value is None]
    if missing:
        total.flag = "TOTAL_UNVERIFIED"
        total.confidence = min(total.confidence, 0.5)
        total.reason = f"The total cannot be checked because these are missing: {', '.join(missing)}"
        return

    parts_sum = round(sum(fields[name].value for name in COMPONENTS), 4)
    # Allow for rounding: 2 cents, or 0.1 percent of the total if that is more.
    tolerance = max(0.02, abs(total.value) * 0.001)
    if abs(parts_sum - total.value) > tolerance:
        total.flag = "TOTAL_MISMATCH"
        total.confidence = min(total.confidence, 0.3)
        total.reason = f"The total {total.value:.2f} does not match the sum of its parts {parts_sum:.2f}"


def extract_workbook(data: bytes, rfq_currency: Optional[str] = None) -> ExtractionResult:
    grids = _load_grids(data)
    sheet, header_index = _find_header(grids)
    grid = grids[sheet]
    headers = list(grid[header_index])

    # --- columns -> fields
    mapping = map_columns(headers)
    columns: dict[str, Optional[ColumnMatch]] = {}
    for field in COST_FIELDS:
        if field in mapping:
            index, score = mapping[field]
            columns[field] = ColumnMatch(
                header=str(headers[index]).strip(),
                column=get_column_letter(index + 1),
                confidence=round(score / 100, 2),
            )
        else:
            columns[field] = None
    used = {index for index, _ in mapping.values()}
    unmapped = [
        str(h).strip() for i, h in enumerate(headers) if h is not None and str(h).strip() and i not in used
    ]

    # --- rows
    rows: list[RowResult] = []
    empty_streak = 0
    for offset, row in enumerate(grid[header_index + 1 : header_index + 1 + MAX_DATA_ROWS]):
        row_number = header_index + 2 + offset  # 1-based, as Excel shows it
        cells = {field: row[index] if index < len(row) else None for field, (index, _) in mapping.items()}

        if all(v is None or str(v).strip() == "" for v in cells.values()):
            empty_streak += 1
            if empty_streak >= 3:
                break  # the table has ended
            continue
        empty_streak = 0

        part_number = cells.get(PART_NUMBER)
        if isinstance(part_number, str) and part_number.strip().lower() in {"total", "sum", "subtotal"}:
            continue  # a summary line, not a part

        fields: dict[str, FieldResult] = {}
        for field in COST_FIELDS:
            match = columns[field]
            if match is None:
                fields[field] = FieldResult(
                    flag="COLUMN_NOT_FOUND", reason=f"No column in the workbook matches '{field}'"
                )
                continue

            cell = cells[field]
            value, confidence, flag, reason = read_cell(cell)
            # A renamed column lowers confidence, and a weak match is flagged for the buyer.
            if match.confidence < 1.0 and flag is None:
                reason = f"Column '{match.header}' was matched to {field}"
                if match.confidence * 100 < SURE_THRESHOLD:
                    flag = "UNSURE_COLUMN"
            fields[field] = FieldResult(
                value=value,
                confidence=round(confidence * match.confidence, 2),
                flag=flag,
                reason=reason,
                raw=None if cell is None else str(cell),
                cell=f"{match.column}{row_number}",
            )

        _check_total(fields)
        rows.append(
            RowResult(
                part_number=None if part_number is None else str(part_number).strip(),
                row=row_number,
                fields=fields,
            )
        )

    if not rows:
        raise ExtractionError("NO_DATA_ROWS", "The header was found but there are no part rows under it")

    currency = _check_currency(_find_currency(grid, header_index), rfq_currency)
    flag_count = sum(1 for r in rows for f in r.fields.values() if f.flag) + (1 if currency.flag else 0)

    return ExtractionResult(
        sheet=sheet,
        header_row=header_index + 1,
        currency=currency,
        columns=columns,
        unmapped_headers=unmapped,
        rows=rows,
        flag_count=flag_count,
    )
