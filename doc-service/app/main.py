"""HTTP layer of the document service. The API calls POST /extract with the uploaded file."""

from typing import Optional

from fastapi import FastAPI, File, Form, UploadFile
from fastapi.responses import JSONResponse

from .extract import ExtractionError, extract_workbook
from .models import ExtractionResult

MAX_BYTES = 30 * 1024 * 1024  # the brief says documents are 1 to 30 MB

app = FastAPI(title="Document service", version="0.1.0")


def error(status: int, code: str, message: str) -> JSONResponse:
    # Same error shape as the Express API.
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message}})


@app.get("/health")
def health():
    return {"ok": True}


# A plain `def` (not `async def`): FastAPI runs it in a worker thread, so a
# slow workbook does not block other requests.
@app.post("/extract", response_model=ExtractionResult)
def extract(file: UploadFile = File(...), rfq_currency: Optional[str] = Form(None)):
    data = file.file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        return error(413, "FILE_TOO_LARGE", "The file is larger than 30 MB")
    if len(data) == 0:
        return error(422, "EMPTY_FILE", "The file is empty")
    if data[:5] == b"%PDF-":
        return error(415, "PDF_NOT_SUPPORTED", "PDF files are not read by this build. Upload the .xlsx workbook")

    try:
        return extract_workbook(data, rfq_currency)
    except ExtractionError as err:
        return error(422, err.code, err.message)
