"""HTTP layer of the document service.

POST /extract/async  what the API uses: accept the file, answer 202 at once,
                     read it in the background, post the result back to the API.
POST /extract        the same extraction, answered directly. For trying a file by hand.
"""

import hmac
import json
import os
import re
import time
import urllib.error
import urllib.request
from typing import Optional

from fastapi import BackgroundTasks, FastAPI, File, Form, Header, UploadFile
from fastapi.responses import JSONResponse

from .extract import ExtractionError, extract_workbook
from .models import ExtractionResult

MAX_BYTES = 30 * 1024 * 1024  # the brief says documents are 1 to 30 MB

# The secret shared with the API, and the only place results are ever sent.
# The callback address comes from configuration, never from a request, so a
# caller cannot make this service post data somewhere else.
SERVICE_TOKEN = os.environ.get("SERVICE_TOKEN", "")
API_CALLBACK_BASE = os.environ.get("API_CALLBACK_BASE", "")

app = FastAPI(title="Document service", version="0.1.0")


def error(status: int, code: str, message: str) -> JSONResponse:
    # Same error shape as the Express API.
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message}})


def check_file(data: bytes) -> Optional[tuple[int, str, str]]:
    """Problems that can be seen without opening the workbook: (http status, code, message)."""
    if len(data) > MAX_BYTES:
        return 413, "FILE_TOO_LARGE", "The file is larger than 30 MB"
    if len(data) == 0:
        return 422, "EMPTY_FILE", "The file is empty"
    if data[:5] == b"%PDF-":
        return 415, "PDF_NOT_SUPPORTED", "PDF files are not read by this build. Upload the .xlsx workbook"
    return None


@app.get("/health")
def health():
    return {"ok": True}


# A plain `def` (not `async def`): FastAPI runs it in a worker thread, so a
# slow workbook does not block other requests.
@app.post("/extract", response_model=ExtractionResult)
def extract(file: UploadFile = File(...), rfq_currency: Optional[str] = Form(None)):
    if rfq_currency is not None and not re.fullmatch(r"[A-Za-z]{3}", rfq_currency):
        return error(422, "INVALID_CURRENCY", "rfq_currency must be a 3-letter code such as EUR")
    data = file.file.read(MAX_BYTES + 1)
    if problem := check_file(data):
        return error(*problem)
    try:
        return extract_workbook(data, rfq_currency)
    except ExtractionError as err:
        return error(422, err.code, err.message)


def build_report(data: bytes, rfq_currency: Optional[str]) -> dict:
    """Runs the extraction and returns the body that is posted back to the API."""
    if problem := check_file(data):
        _, code, message = problem
        return {"status": "failed", "error": {"code": code, "message": message}}
    try:
        result = extract_workbook(data, rfq_currency)
    except ExtractionError as err:
        return {"status": "failed", "error": {"code": err.code, "message": err.message}}
    except Exception as err:  # a bug here must still reach the API as a failed job
        return {"status": "failed", "error": {"code": "EXTRACTION_CRASHED", "message": str(err)}}
    return {"status": "done", "result": result.model_dump(by_alias=True)}


def post_callback(job_id: str, report: dict) -> bool:
    """Posts the report to the API. Tries three times, then gives up: the API
    notices the missing report after a minute and sends the file again."""
    request = urllib.request.Request(
        f"{API_CALLBACK_BASE}/internal/extractions/{job_id}",
        data=json.dumps(report).encode(),
        headers={"content-type": "application/json", "x-service-token": SERVICE_TOKEN},
        method="POST",
    )
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=10):
                return True
        except urllib.error.HTTPError as err:
            if err.code < 500:
                return False  # the API refused it; trying again will not help
        except OSError:
            pass  # the API is not reachable right now
        time.sleep(2**attempt)
    return False


def process_and_report(job_id: str, data: bytes, rfq_currency: Optional[str]) -> None:
    post_callback(job_id, build_report(data, rfq_currency))


@app.post("/extract/async", status_code=202)
def extract_async(
    background: BackgroundTasks,
    file: UploadFile = File(...),
    job_id: str = Form(...),
    rfq_currency: Optional[str] = Form(None),
    x_service_token: Optional[str] = Header(None),
):
    if not SERVICE_TOKEN or not hmac.compare_digest(x_service_token or "", SERVICE_TOKEN):
        return error(401, "BAD_SERVICE_TOKEN", "Service token is missing or wrong")
    if not re.fullmatch(r"[0-9a-f]{24}", job_id):
        return error(422, "INVALID_JOB_ID", "job_id is not valid")

    data = file.file.read(MAX_BYTES + 1)
    # Runs after the 202 response has been sent.
    background.add_task(process_and_report, job_id, data, rfq_currency)
    return {"jobId": job_id, "status": "accepted"}
