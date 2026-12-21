"""Creates the template and the three filled sample workbooks in samples/.

Run it again after changing a sample:  python scripts/make_samples.py
"""

from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill

OUT = Path(__file__).resolve().parent.parent / "samples"
BOLD = Font(bold=True)
HEADER_FILL = PatternFill("solid", fgColor="DDE6F5")

TEMPLATE_HEADERS = [
    "Part Number",
    "Material",
    "Process",
    "Overhead",
    "Tooling",
    "Logistics",
    "Margin",
    "Total Unit Price",
]


def template_sheet(wb: Workbook, supplier: str, currency: str):
    """The client's template layout: a few labelled cells, then one row per part."""
    ws = wb.active
    ws.title = "Cost Breakdown"
    ws["A1"] = "Cost Breakdown Template"
    ws["A1"].font = Font(bold=True, size=14)
    ws["A3"], ws["B3"] = "RFQ", "Bracket RFQ"
    ws["A4"], ws["B4"] = "Supplier", supplier
    ws["A5"], ws["B5"] = "Currency", currency
    for label in ("A3", "A4", "A5"):
        ws[label].font = BOLD
    for column, header in enumerate(TEMPLATE_HEADERS, start=1):
        cell = ws.cell(row=7, column=column, value=header)
        cell.font, cell.fill = BOLD, HEADER_FILL
        ws.column_dimensions[cell.column_letter].width = 18
    return ws


def make_template():
    wb = Workbook()
    ws = template_sheet(wb, supplier="", currency="")
    ws["B3"] = ""
    ws["A12"] = "Fill one row per part. All amounts are per unit, in the currency given above."
    wb.save(OUT / "cost_breakdown_template.xlsx")


def make_clean():
    """Sample 1: the template filled in correctly."""
    wb = Workbook()
    ws = template_sheet(wb, supplier="Borealis Forge", currency="EUR")
    rows = [
        ["P-1001", 12.40, 6.10, 2.30, 1.20, 0.90, 1.85, 24.75],
        ["P-1002", 8.00, 3.50, 1.25, 0.75, 0.60, 1.10, 15.20],
    ]
    for offset, row in enumerate(rows):
        for column, value in enumerate(row, start=1):
            ws.cell(row=8 + offset, column=column, value=value)
    wb.save(OUT / "sample_1_clean.xlsx")


def make_reordered_renamed():
    """Sample 2: the supplier rebuilt the sheet. Extra sheet, extra rows on top,
    columns in another order with other names, and one column we do not know."""
    wb = Workbook()
    cover = wb.active
    cover.title = "Cover"
    cover["A1"] = "Cobalt Precision Co., Ltd."
    cover["A2"] = "Quotation for Bracket RFQ"
    cover["A4"] = "Please see the next sheet for the price breakdown."

    ws = wb.create_sheet("Quote")
    ws["A1"] = "Cobalt Precision Co., Ltd."
    ws["A1"].font = Font(bold=True, size=14)
    ws["A2"] = "Quotation ref: CP-2027-0142"
    ws["A3"] = "Valid for 60 days"
    ws["D5"], ws["E5"] = "Curr.", "EUR"
    ws["A6"] = "Prices are per piece, delivered to plant."

    headers = [
        "Item No.",
        "Unit Price (Total)",
        "Raw Material Cost",
        "Logistics & Packaging",
        "Manufacturing / Process",
        "Remarks",
        "Tooling Amortisation",
        "OH",
        "Profit Margin",
    ]
    for column, header in enumerate(headers, start=1):
        cell = ws.cell(row=9, column=column, value=header)
        cell.font, cell.fill = BOLD, HEADER_FILL
        ws.column_dimensions[cell.column_letter].width = 24
    rows = [
        # item, total, material, logistics, process, remarks, tooling, overhead, margin
        ["P-1001", 24.80, 11.80, 1.00, 6.40, "MOQ 500", 1.50, 2.10, 2.00],
        ["P-1002", 15.00, 7.60, 0.55, 3.80, "", 0.70, 1.30, 1.05],
    ]
    for offset, row in enumerate(rows):
        for column, value in enumerate(row, start=1):
            ws.cell(row=10 + offset, column=column, value=value)
    wb.save(OUT / "sample_2_reordered_renamed.xlsx")


def make_messy():
    """Sample 3: missing and inconsistent values, and the wrong currency.

    P-1001: tooling left empty, margin is 'TBD', logistics typed as text.
    P-1002: every figure is there, but the total does not add up.
    The workbook is in USD; the RFQ it answers is in EUR.
    """
    wb = Workbook()
    ws = template_sheet(wb, supplier="Borealis Forge", currency="USD")
    rows = [
        ["P-1001", 13.10, 5.90, 2.20, None, "1.50 USD", "TBD", 24.00],
        ["P-1002", 8.20, 3.40, 1.20, 0.80, 0.60, 1.00, 17.50],  # parts add up to 15.20
    ]
    for offset, row in enumerate(rows):
        for column, value in enumerate(row, start=1):
            ws.cell(row=8 + offset, column=column, value=value)
    wb.save(OUT / "sample_3_missing_inconsistent.xlsx")


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    make_template()
    make_clean()
    make_reordered_renamed()
    make_messy()
    print("Wrote", ", ".join(sorted(p.name for p in OUT.glob("*.xlsx"))))
