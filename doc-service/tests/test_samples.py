"""Runs the three sample workbooks through the extractor and checks the flags."""

from pathlib import Path

import pytest

from app.extract import extract_workbook
from app.headers import COST_FIELDS

SAMPLES = Path(__file__).resolve().parent.parent / "samples"


def run(name: str, rfq_currency: str = "EUR"):
    return extract_workbook((SAMPLES / name).read_bytes(), rfq_currency)


def flags(row) -> dict:
    """{field: flag} for the fields of one row that have a flag."""
    return {name: f.flag for name, f in row.fields.items() if f.flag}


def values(row) -> dict:
    return {name: f.value for name, f in row.fields.items()}


# ---------------------------------------------------------------- sample 1


def test_clean_sample_has_no_flags_and_full_confidence():
    result = run("sample_1_clean.xlsx")

    assert result.flag_count == 0
    assert result.currency.value == "EUR"
    assert result.currency.flag is None
    assert [r.part_number for r in result.rows] == ["P-1001", "P-1002"]

    first = result.rows[0]
    assert values(first) == {
        "material": 12.40,
        "process": 6.10,
        "overhead": 2.30,
        "tooling": 1.20,
        "logistics": 0.90,
        "margin": 1.85,
        "totalUnitPrice": 24.75,
    }
    for row in result.rows:
        assert flags(row) == {}
        assert all(f.confidence == 1.0 for f in row.fields.values())


def test_clean_sample_reports_where_each_value_came_from():
    result = run("sample_1_clean.xlsx")
    assert result.sheet == "Cost Breakdown"
    assert result.header_row == 7
    assert result.rows[0].fields["material"].cell == "B8"
    assert result.rows[1].fields["totalUnitPrice"].cell == "H9"


# ---------------------------------------------------------------- sample 2


def test_reordered_sample_maps_renamed_columns_to_the_template():
    result = run("sample_2_reordered_renamed.xlsx")

    # It skipped the cover sheet and the rows above the header.
    assert result.sheet == "Quote"
    assert result.header_row == 9

    assert {field: match.header for field, match in result.columns.items()} == {
        "material": "Raw Material Cost",
        "process": "Manufacturing / Process",
        "overhead": "OH",
        "tooling": "Tooling Amortisation",
        "logistics": "Logistics & Packaging",
        "margin": "Profit Margin",
        "totalUnitPrice": "Unit Price (Total)",
    }
    assert result.unmapped_headers == ["Remarks"]


def test_reordered_sample_reads_the_right_values_with_no_flags():
    result = run("sample_2_reordered_renamed.xlsx")

    assert values(result.rows[0]) == {
        "material": 11.80,
        "process": 6.40,
        "overhead": 2.10,
        "tooling": 1.50,
        "logistics": 1.00,
        "margin": 2.00,
        "totalUnitPrice": 24.80,
    }
    assert values(result.rows[1])["totalUnitPrice"] == 15.00
    assert result.flag_count == 0
    assert result.currency.value == "EUR"  # found under the label "Curr."


def test_reordered_sample_gives_a_reason_for_doubt_on_loosely_matched_columns():
    result = run("sample_2_reordered_renamed.xlsx")
    row = result.rows[0]

    # A known name is trusted fully.
    assert row.fields["overhead"].confidence == 1.0
    assert row.fields["overhead"].reason is None

    # A close match is accepted, but with lower confidence and the reason stated.
    for field in ("process", "logistics", "totalUnitPrice"):
        assert 0.8 <= row.fields[field].confidence < 1.0
        assert result.columns[field].header in row.fields[field].reason


# ---------------------------------------------------------------- sample 3


def test_messy_sample_flags_missing_values():
    row = run("sample_3_missing_inconsistent.xlsx").rows[0]  # P-1001

    assert flags(row) == {
        "tooling": "MISSING",
        "margin": "NOT_A_NUMBER",
        "logistics": "PARSED_FROM_TEXT",
        "totalUnitPrice": "TOTAL_UNVERIFIED",
    }
    assert row.fields["tooling"].value is None
    assert row.fields["margin"].value is None
    assert "TBD" in row.fields["margin"].reason

    # Text that holds a number is read, but not trusted fully.
    assert row.fields["logistics"].value == 1.5
    assert row.fields["logistics"].confidence < 1.0

    # The total is kept, but the buyer is told it could not be checked, and why.
    assert row.fields["totalUnitPrice"].value == 24.00
    assert "tooling" in row.fields["totalUnitPrice"].reason
    assert "margin" in row.fields["totalUnitPrice"].reason


def test_messy_sample_flags_a_total_that_does_not_match_its_parts():
    row = run("sample_3_missing_inconsistent.xlsx").rows[1]  # P-1002

    assert flags(row) == {"totalUnitPrice": "TOTAL_MISMATCH"}
    total = row.fields["totalUnitPrice"]
    assert total.value == 17.50
    assert "17.50" in total.reason and "15.20" in total.reason
    assert total.confidence < 0.5


def test_messy_sample_flags_a_currency_that_differs_from_the_rfq():
    result = run("sample_3_missing_inconsistent.xlsx", rfq_currency="EUR")

    assert result.currency.value == "USD"
    assert result.currency.flag == "CURRENCY_MISMATCH"
    assert "USD" in result.currency.reason and "EUR" in result.currency.reason
    assert result.flag_count == 6  # 4 on P-1001, 1 on P-1002, 1 for the currency


def test_messy_sample_has_no_currency_flag_when_the_rfq_is_in_the_same_currency():
    result = run("sample_3_missing_inconsistent.xlsx", rfq_currency="USD")
    assert result.currency.flag is None


@pytest.mark.parametrize(
    "name", ["sample_1_clean.xlsx", "sample_2_reordered_renamed.xlsx", "sample_3_missing_inconsistent.xlsx"]
)
def test_every_sample_returns_all_seven_fields_for_every_part(name):
    for row in run(name).rows:
        assert list(row.fields) == COST_FIELDS
        for field in row.fields.values():
            assert 0.0 <= field.confidence <= 1.0
            # Every doubt comes with a reason the buyer can read.
            if field.flag or field.confidence < 1.0:
                assert field.reason
