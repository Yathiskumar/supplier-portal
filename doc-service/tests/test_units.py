"""Small tests of the building blocks: header matching and number parsing."""

import pytest

from app.headers import best_field, map_columns, score_header
from app.values import parse_number_text, read_cell


@pytest.mark.parametrize(
    "header, field",
    [
        ("Material", "material"),
        ("Raw Material Cost (EUR)", "material"),
        ("PROCESS COST", "process"),
        ("Overheads", "overhead"),
        ("OH", "overhead"),
        ("Tooling amortization", "tooling"),
        ("Freight", "logistics"),
        ("Profit", "margin"),
        ("Total Unit Price", "totalUnitPrice"),
        ("Piece price", "totalUnitPrice"),
        ("Part No.", "partNumber"),
    ],
)
def test_known_header_names_are_recognised(header, field):
    assert best_field(header)[0] == field


@pytest.mark.parametrize("header", ["Remarks", "Lead time (weeks)", "MOQ", "Country of origin", ""])
def test_unrelated_headers_are_not_mapped(header):
    assert best_field(header)[0] is None


def test_an_exact_name_always_beats_a_close_one():
    assert score_header("Material", "material") == 100
    assert score_header("Material incl. scrap", "material") < 100


def test_a_misspelt_header_is_matched_but_marked_as_unsure():
    score = score_header("Overhd", "overhead")
    assert 80 <= score < 90


def test_each_column_and_each_field_is_used_once():
    mapping = map_columns(["Part", "Unit Price (net)", "Total Unit Price", "Material"])
    # Both price columns look like the total. The exact name wins it; the other is left out.
    assert mapping["totalUnitPrice"][0] == 2
    assert mapping["material"][0] == 3
    assert 1 not in [index for index, _ in mapping.values()]


@pytest.mark.parametrize(
    "text, expected",
    [
        ("12.50", 12.5),
        ("12,50", 12.5),
        ("1,234.50", 1234.5),
        ("1.234,50", 1234.5),
        ("1,234", 1234.0),
        ("€ 4.20", 4.2),
        ("1.50 USD", 1.5),
        ("TBD", None),
        ("n/a", None),
        ("12 to 14", None),
    ],
)
def test_numbers_typed_as_text(text, expected):
    assert parse_number_text(text) == expected


def test_read_cell_explains_every_kind_of_cell():
    assert read_cell(4.2) == (4.2, 1.0, None, None)
    assert read_cell(None)[2] == "MISSING"
    assert read_cell("   ")[2] == "MISSING"
    assert read_cell("TBD")[2] == "NOT_A_NUMBER"
    assert read_cell(-3)[2] == "NEGATIVE"
    value, confidence, flag, _ = read_cell("12,50")
    assert (value, flag) == (12.5, "PARSED_FROM_TEXT") and confidence < 1.0
