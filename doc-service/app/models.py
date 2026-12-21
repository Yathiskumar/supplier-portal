"""The JSON shapes this service returns. The API stores them as they are."""

from typing import Optional

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel


class CamelModel(BaseModel):
    # Python code uses snake_case; the JSON uses camelCase like the rest of the system.
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class FieldResult(CamelModel):
    """One cost figure read from the workbook."""

    value: Optional[float] = None
    # 0.0 to 1.0: how sure the service is that `value` is what the supplier meant.
    confidence: float = 0.0
    # Set when the buyer must look at this field. None means no doubt.
    flag: Optional[str] = None
    # A sentence for the buyer: why the field is flagged or why confidence is below 1.
    reason: Optional[str] = None
    # What the cell actually contained, and where, so the buyer can check the file.
    raw: Optional[str] = None
    cell: Optional[str] = None


class CurrencyResult(CamelModel):
    value: Optional[str] = None
    confidence: float = 0.0
    flag: Optional[str] = None
    reason: Optional[str] = None


class ColumnMatch(CamelModel):
    """Which column of the workbook was taken for a field."""

    header: str
    column: str
    confidence: float


class RowResult(CamelModel):
    part_number: Optional[str] = None
    row: int
    fields: dict[str, FieldResult]


class ExtractionResult(CamelModel):
    sheet: str
    header_row: int
    currency: CurrencyResult
    columns: dict[str, Optional[ColumnMatch]]
    unmapped_headers: list[str]
    rows: list[RowResult]
    flag_count: int
