"""Tests of the HTTP layer, including the broken files a supplier might upload."""

import io
from pathlib import Path

from fastapi.testclient import TestClient
from openpyxl import Workbook

from app.main import app

client = TestClient(app)
SAMPLES = Path(__file__).resolve().parent.parent / "samples"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def post(data: bytes, name: str = "quote.xlsx", currency: str = "EUR"):
    return client.post("/extract", files={"file": (name, data, XLSX)}, data={"rfq_currency": currency})


def workbook_bytes(rows: list) -> bytes:
    wb = Workbook()
    for row in rows:
        wb.active.append(row)
    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


def test_health():
    assert client.get("/health").json() == {"ok": True}


def test_extract_returns_camel_case_json():
    res = post((SAMPLES / "sample_3_missing_inconsistent.xlsx").read_bytes())
    assert res.status_code == 200
    body = res.json()

    assert body["flagCount"] == 6
    assert body["currency"]["flag"] == "CURRENCY_MISMATCH"
    first = body["rows"][0]
    assert first["partNumber"] == "P-1001"
    assert first["fields"]["tooling"] == {
        "value": None,
        "confidence": 0.0,
        "flag": "MISSING",
        "reason": "The cell is empty",
        "raw": None,
        "cell": "E8",
    }
    assert first["fields"]["totalUnitPrice"]["flag"] == "TOTAL_UNVERIFIED"


def test_a_file_that_is_not_a_workbook_is_rejected_with_a_clear_error():
    res = post(b"this is not an excel file at all")
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "NOT_A_WORKBOOK"


def test_a_truncated_workbook_is_rejected():
    good = (SAMPLES / "sample_1_clean.xlsx").read_bytes()
    res = post(good[: len(good) // 2])
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "NOT_A_WORKBOOK"


def test_an_empty_file_is_rejected():
    res = post(b"")
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "EMPTY_FILE"


def test_a_pdf_is_rejected_with_its_own_message():
    res = post(b"%PDF-1.7 scanned quote", name="quote.pdf")
    assert res.status_code == 415
    assert res.json()["error"]["code"] == "PDF_NOT_SUPPORTED"


def test_a_workbook_without_the_cost_table_is_rejected():
    res = post(workbook_bytes([["Hello"], ["Name", "Address", "Phone"], ["Acme", "Pune", "123"]]))
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "HEADER_NOT_FOUND"


def test_a_header_with_no_rows_under_it_is_rejected():
    res = post(workbook_bytes([["Part Number", "Material", "Process", "Overhead", "Total Unit Price"]]))
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "NO_DATA_ROWS"


def test_a_missing_column_is_flagged_on_every_row():
    data = workbook_bytes(
        [
            ["Currency", "EUR"],
            ["Part Number", "Material", "Process", "Overhead", "Logistics", "Margin", "Total Unit Price"],
            ["P-1001", 10, 5, 2, 1, 2, 20],
        ]
    )
    body = post(data).json()
    fields = body["rows"][0]["fields"]
    assert body["columns"]["tooling"] is None
    assert fields["tooling"]["flag"] == "COLUMN_NOT_FOUND"
    assert fields["totalUnitPrice"]["flag"] == "TOTAL_UNVERIFIED"
