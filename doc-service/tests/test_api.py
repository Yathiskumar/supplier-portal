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


# ------------------------------------------------------------ async + callback

import app.main as main  # noqa: E402

JOB_ID = "0123456789abcdef01234567"


def post_async(monkeypatch, data: bytes, token: str = "test-token", job_id: str = JOB_ID):
    """Posts to /extract/async and returns (response, the reports posted back)."""
    reports = []
    monkeypatch.setattr(main, "SERVICE_TOKEN", "test-token")
    monkeypatch.setattr(main, "post_callback", lambda job, report: reports.append((job, report)) or True)
    res = client.post(
        "/extract/async",
        files={"file": ("quote.xlsx", data, XLSX)},
        data={"job_id": job_id, "rfq_currency": "EUR"},
        headers={"x-service-token": token},
    )
    return res, reports


def test_async_answers_202_at_once_and_posts_the_result_back(monkeypatch):
    res, reports = post_async(monkeypatch, (SAMPLES / "sample_3_missing_inconsistent.xlsx").read_bytes())

    assert res.status_code == 202
    assert res.json() == {"jobId": JOB_ID, "status": "accepted"}

    assert len(reports) == 1
    job, report = reports[0]
    assert job == JOB_ID
    assert report["status"] == "done"
    assert report["result"]["flagCount"] == 6
    assert report["result"]["rows"][0]["fields"]["tooling"]["flag"] == "MISSING"


def test_async_reports_a_broken_file_as_failed_instead_of_crashing(monkeypatch):
    res, reports = post_async(monkeypatch, b"not a workbook")

    assert res.status_code == 202  # the file was accepted; the failure is the result
    assert reports[0][1] == {
        "status": "failed",
        "error": {"code": "NOT_A_WORKBOOK", "message": "The file is not a readable .xlsx workbook"},
    }


def test_async_refuses_a_wrong_or_missing_service_token(monkeypatch):
    res, reports = post_async(monkeypatch, b"x", token="wrong")
    assert res.status_code == 401
    assert reports == []


def test_async_refuses_a_job_id_that_is_not_an_id(monkeypatch):
    res, reports = post_async(monkeypatch, b"x", job_id="../../etc/passwd")
    assert res.status_code == 422
    assert reports == []


def test_sync_extract_refuses_a_currency_that_is_not_a_code():
    res = post((SAMPLES / "sample_1_clean.xlsx").read_bytes(), currency="STRINGEUR")
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "INVALID_CURRENCY"
