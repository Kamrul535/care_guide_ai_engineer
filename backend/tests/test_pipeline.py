import io
import os
from decimal import Decimal
import cv2
import numpy as np
import pytest
from PIL import Image
from apps.cross_verification.services import CrossVerificationService
from apps.documents.models import Document, ExtractedText
from apps.documents.views import _percentile
from apps.extraction.services import ExtractedInvoiceSchema, GEMINI_RESPONSE_SCHEMA
from apps.ingestion.services import CorruptedFileError, FileValidationService
from apps.ocr.services import ImagePreprocessingService
from apps.spreadsheets.services import SpreadsheetService
from apps.validation.models import Invoice, InvoiceLineItem, ValidationError
from apps.validation.services import FinancialValidationService


def test_file_magic_byte_validation_rejects_corrupt_pdf():
    with pytest.raises(CorruptedFileError, match="Corrupted"):
        FileValidationService.validate_extension_and_magic("bad.pdf", b"NOT_A_PDF_HEADER")


def test_file_magic_byte_validation_accepts_valid_png():
    buf = io.BytesIO()
    Image.new("RGB", (100, 100), color=(255, 255, 255)).save(buf, format="PNG")
    assert FileValidationService.validate_extension_and_magic("scan.png", buf.getvalue()) == "image"


def test_csv_delimiter_sniffing_uses_csv_filename_label(tmp_path):
    csv_file = tmp_path / "invoices.csv"
    csv_file.write_text("invoice_number;supplier;total\nINV-1;Acme Corp;1150.00\n", encoding="utf-8")
    out = SpreadsheetService.parse_spreadsheet(str(csv_file), ".csv", filename="test_docs_07_invoices_export.csv")
    assert len(out.sheets) == 1
    assert out.sheets[0].sheet_name == "CSV (test_docs_07_invoices_export.csv)"
    assert out.sheets[0].rows[0]["invoice_number"] == "INV-1"


def test_opencv_preprocessing_logs_deskew_and_border_crop_separately():
    # Create white document rotated ~3.5 degrees inside a grey scanner border
    canvas = np.full((700, 700, 3), 120, dtype=np.uint8)
    doc_area = np.full((520, 520, 3), 255, dtype=np.uint8)
    cv2.putText(doc_area, "INVOICE 2026-1003", (40, 120), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (15, 15, 15), 2)
    cv2.putText(doc_area, "TOTAL 990.00 USD", (40, 220), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (15, 15, 15), 2)
    canvas[90:610, 90:610] = doc_area
    mat = cv2.getRotationMatrix2D((350, 350), 3.5, 1.0)
    tilted = cv2.warpAffine(canvas, mat, (700, 700), borderValue=(120, 120, 120))

    _, notes, diagnostics = ImagePreprocessingService.preprocess_image_array(tilted)
    assert diagnostics["border_cropped"] is True
    assert diagnostics["crop_box"] is not None
    assert diagnostics["deskew_applied"] is True
    assert abs(diagnostics["skew_angle_deg"]) > 0.35
    assert diagnostics["blur_laplacian_var"] > 60.0
    assert notes == []  # Sharp scan should not mix preprocessing telemetry into warnings


def test_pydantic_schema_allows_null_missing_fields():
    payload = ExtractedInvoiceSchema.model_validate(
        {
            "invoice_number": None,
            "supplier_name": "Test Co",
            "missing_fields": ["invoice_number", "total"],
            "uncertain_fields": ["tax"],
            "line_items": [],
        }
    )
    assert payload.invoice_number is None
    assert "invoice_number" in payload.missing_fields


def test_gemini_response_schema_has_no_defaults():
    def _assert_no_default(node):
        if isinstance(node, dict):
            assert "default" not in node
            for v in node.values():
                _assert_no_default(v)
        elif isinstance(node, list):
            for v in node:
                _assert_no_default(v)

    _assert_no_default(GEMINI_RESPONSE_SCHEMA)


def test_latency_percentile_calculation():
    vals = [100.0, 200.0, 300.0, 400.0, 1000.0]
    assert _percentile(vals, 0.50) == 300.0
    assert _percentile(vals, 0.95) >= 800.0


@pytest.mark.django_db
def test_separate_subtotal_and_total_mismatch_customer_policy_and_cross_doc(db):
    from apps.organizations.models import Organization

    org = Organization.objects.create(name="Test Org", slug="test-org-rules")
    doc1 = Document.objects.create(
        organization=org,
        filename="inv_math.pdf",
        file_type="pdf",
        mime_type="application/pdf",
        file_size=100,
        sha256="a" * 64,
        stored_file="inv_math.pdf",
    )
    inv1 = Invoice.objects.create(
        document=doc1,
        organization=org,
        invoice_number="INV-2026-1002",
        invoice_date="2026-12-01",
        supplier_name="Northwind Supplies",
        customer_name=None,  # Missing customer_name -> ERROR by default org policy
        subtotal=Decimal("950.00"),  # Lines sum to 900.00 -> SUBTOTAL_LINE_ITEMS_MISMATCH
        tax=Decimal("95.00"),
        total=Decimal("1080.00"),  # 950 + 95 = 1045 != 1080 -> TOTAL_MISMATCH
        currency="USD",
    )
    InvoiceLineItem.objects.create(
        invoice=inv1, line_order=0, description="Hardware", quantity=Decimal("2"), unit_price=Decimal("450.00"), line_total=Decimal("900.00")
    )
    issues = FinancialValidationService.validate_invoice(inv1)
    by_code = {i.rule_code: i for i in issues}
    assert "SUBTOTAL_LINE_ITEMS_MISMATCH" in by_code
    assert "TOTAL_MISMATCH" in by_code
    assert by_code["MISSING_REQUIRED_FIELD"].severity == "error"
    assert by_code["MISSING_REQUIRED_FIELD"].actual_value == "null"

    # Cross-document verification against ledger spreadsheet with conflicting INV-2026-1002 values
    sheet_doc = Document.objects.create(
        organization=org,
        filename="Invoices_Summary.xlsx",
        file_type="spreadsheet",
        mime_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        file_size=250,
        sha256="b" * 64,
        stored_file="Invoices_Summary.xlsx",
    )
    ExtractedText.objects.create(
        document=sheet_doc,
        full_text="INV-2026-1002",
        structured_metadata={
            "sheets": [
                {
                    "sheet_name": "Invoices_Summary",
                    "headers": ["invoice_number", "supplier_name", "subtotal", "tax", "total", "currency"],
                    "rows": [
                        {
                            "__row_number": 2,
                            "invoice_number": "INV-2026-1002",
                            "supplier_name": "Northwind Supplies",
                            "subtotal": "900.00",
                            "tax": "90.00",
                            "total": "990.00",
                            "currency": "USD",
                        },
                        {
                            "__row_number": 3,
                            "invoice_number": "INV-2026-1002",
                            "supplier_name": "Northwind Supplies",
                            "subtotal": "900.00",
                            "tax": "90.00",
                            "total": "990.00",
                            "currency": "USD",
                        },
                    ],
                }
            ]
        },
    )
    ledger_issues = FinancialValidationService.validate_spreadsheet_ledger(
        sheet_doc, sheet_doc.extracted_text.structured_metadata["sheets"]
    )
    assert any(i.rule_code == "DUPLICATE_INVOICE_IN_LEDGER" for i in ledger_issues)

    cv = CrossVerificationService.verify_pdf_to_excel(org, None, doc1, sheet_doc, {})
    assert cv.status == "MISMATCH"
    cross_errors = ValidationError.objects.filter(document=doc1, rule_code="CROSS_DOCUMENT_MISMATCH")
    assert cross_errors.count() >= 2  # subtotal + total conflicts

    # Cross-file PDF duplicate detection
    doc2 = Document.objects.create(
        organization=org,
        filename="inv_dup.pdf",
        file_type="pdf",
        mime_type="application/pdf",
        file_size=100,
        sha256="c" * 64,
        stored_file="inv_dup.pdf",
    )
    inv2 = Invoice.objects.create(
        document=doc2,
        organization=org,
        invoice_number="INV-2026-1002",
        invoice_date="2026-12-01",
        supplier_name="Northwind Supplies",
        customer_name="Acme Corp",
        subtotal=Decimal("900.00"),
        tax=Decimal("90.00"),
        total=Decimal("990.00"),
        currency="USD",
    )
    issues2 = FinancialValidationService.validate_invoice(inv2)
    assert any(i.rule_code == "DUPLICATE_INVOICE_CROSS_FILE" for i in issues2)


@pytest.mark.skipif(not os.environ.get("RUN_LIVE_AI_TESTS"), reason="Set RUN_LIVE_AI_TESTS=1 for live Gemini integration tests")
def test_live_gemini_extraction_integration():
    from apps.extraction.services import GeminiExtractionProvider

    provider = GeminiExtractionProvider()
    res = provider.extract_invoice("Invoice Number: LIVE-001\nSupplier: Demo Ltd\nSubtotal: 100.00\nTax: 10.00\nTotal: 110.00 USD", "live.pdf")
    assert res["payload"].invoice_number == "LIVE-001"
