import io
import os
from decimal import Decimal
from unittest.mock import MagicMock
import cv2
import fitz
import numpy as np
import openpyxl
import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from PIL import Image
from rest_framework.test import APIClient
from apps.cross_verification.services import CrossVerificationService
from apps.documents.models import Document, ExtractedText
from apps.documents.views import _percentile
from apps.extraction.services import ExtractedInvoiceSchema, GEMINI_RESPONSE_SCHEMA, GeminiExtractionProvider
from apps.ingestion.services import CorruptedFileError, FileValidationService, PDFExtractionService
from apps.ocr.services import ImagePreprocessingService
from apps.spreadsheets.services import SpreadsheetService
from apps.validation.models import Invoice, InvoiceLineItem, ValidationError
from apps.validation.services import FinancialValidationService


def test_file_magic_byte_validation_rejects_corrupt_pdf():
    with pytest.raises(CorruptedFileError, match="Corrupted"):
        FileValidationService.validate_extension_and_magic("bad.pdf", b"NOT_A_PDF_HEADER")


def test_file_magic_byte_validation_rejects_missing_pdf_eof():
    with pytest.raises(CorruptedFileError, match="EOF"):
        FileValidationService.validate_extension_and_magic("trunc.pdf", b"%PDF-1.4\nGARBAGE_NO_TRAILER")


def test_file_magic_byte_validation_accepts_valid_png():
    buf = io.BytesIO()
    Image.new("RGB", (100, 100), color=(255, 255, 255)).save(buf, format="PNG")
    assert FileValidationService.validate_extension_and_magic("scan.png", buf.getvalue()) == "image"


def test_pdf_batch_extraction_handles_multipage_pdf(tmp_path):
    pdf_path = tmp_path / "multipage.pdf"
    doc = fitz.open()
    for idx in range(1, 6):
        page = doc.new_page()
        page.insert_text((72, 72), f"INVOICE PAGE {idx}\nInvoice Number: INV-MP-{idx}\nTotal: 100.00 USD")
    doc.save(str(pdf_path))
    doc.close()

    progress_ticks = []
    pages = PDFExtractionService.extract_pdf(str(pdf_path), batch_size=2, progress_cb=progress_ticks.append)
    assert len(pages) == 5
    assert pages[0].page_number == 1
    assert "INV-MP-1" in pages[0].text
    assert pages[4].page_number == 5
    assert len(progress_ticks) == 3  # batches of 2, 2, 1


def test_csv_delimiter_sniffing_uses_csv_filename_label(tmp_path):
    csv_file = tmp_path / "invoices.csv"
    csv_file.write_text("invoice_number;supplier;total\nINV-1;Acme Corp;1150.00\n", encoding="utf-8")
    out = SpreadsheetService.parse_spreadsheet(str(csv_file), ".csv", filename="test_docs_07_invoices_export.csv")
    assert len(out.sheets) == 1
    assert out.sheets[0].sheet_name == "CSV (test_docs_07_invoices_export.csv)"
    assert out.sheets[0].rows[0]["invoice_number"] == "INV-1"


def test_xlsx_multisheet_parsing(tmp_path):
    xlsx_path = tmp_path / "multi.xlsx"
    wb = openpyxl.Workbook()
    ws1 = wb.active
    ws1.title = "Invoices_Summary"
    ws1.append(["invoice_number", "supplier_name", "total"])
    ws1.append(["INV-2026-1002", "Northwind Supplies", "990.00"])
    ws2 = wb.create_sheet("LineItems")
    ws2.append(["description", "line_total"])
    ws2.append(["Server Rack", "900.00"])
    wb.save(str(xlsx_path))

    out = SpreadsheetService.parse_spreadsheet(str(xlsx_path), ".xlsx", filename="multi.xlsx")
    assert len(out.sheets) == 2
    assert [s.sheet_name for s in out.sheets] == ["Invoices_Summary", "LineItems"]
    assert out.sheets[0].rows[0]["invoice_number"] == "INV-2026-1002"


def test_opencv_preprocessing_logs_deskew_and_border_crop_separately():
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
    assert notes == []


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


def test_ai_extraction_retry_failure_raises_runtime_error(monkeypatch):
    with override_settings(GEMINI_API_KEY="test-key", GEMINI_MODEL="gemini-helium", GEMINI_FALLBACK_MODEL="gemini-3.5-flash-lite"):
        provider = GeminiExtractionProvider()
        mock_client = MagicMock()
        mock_client.models.generate_content.side_effect = RuntimeError("Upstream 503 unavailable")
        provider.client = mock_client
        monkeypatch.setattr("apps.extraction.services.time.sleep", lambda _s: None)

        with pytest.raises(RuntimeError, match="Gemini extraction failed after retries"):
            provider.extract_invoice("Invoice Number: ERR-1", "err.pdf")
        assert mock_client.models.generate_content.call_count == 3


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
        customer_name=None,
        subtotal=Decimal("950.00"),
        tax=Decimal("95.00"),
        total=Decimal("1080.00"),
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
    assert cross_errors.count() >= 2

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


@pytest.mark.django_db
def test_api_endpoints_end_to_end_and_org_isolation(tmp_path, monkeypatch):
    monkeypatch.setattr("apps.documents.views.process_document_pipeline.delay", lambda *_args, **_kwargs: None)

    with override_settings(MEDIA_ROOT=str(tmp_path)):
        client_a = APIClient()
        reg_a = client_a.post(
            "/api/auth/register/",
            {
                "email": "alice@acme-ops.com",
                "password": "StrongPassword123!",
                "full_name": "Alice Ops",
                "organization_name": "Acme Ops",
            },
            format="json",
        )
        assert reg_a.status_code == 201
        client_a.credentials(HTTP_AUTHORIZATION=f"Bearer {reg_a.data['access']}")

        me_res = client_a.get("/api/auth/me/")
        assert me_res.status_code == 200
        assert me_res.data["organization"]["name"] == "Acme Ops"

        # Upload 1 valid PDF + 1 corrupted PDF simultaneously
        pdf_buf = io.BytesIO()
        pdf_doc = fitz.open()
        pdf_doc.new_page().insert_text((72, 72), "Invoice INV-API-1\nTotal: 110.00 USD")
        pdf_doc.save(pdf_buf)
        pdf_doc.close()

        valid_file = SimpleUploadedFile("valid_invoice.pdf", pdf_buf.getvalue(), content_type="application/pdf")
        corrupt_file = SimpleUploadedFile("corrupt.pdf", b"%PDF-1.4\nGARBAGE_NO_EOF", content_type="application/pdf")
        up_res = client_a.post("/api/documents/upload/", {"files": [valid_file, corrupt_file]}, format="multipart")
        assert up_res.status_code == 202
        uploaded = up_res.data["uploaded"]
        assert uploaded[0]["accepted"] is True
        assert uploaded[0]["status"] == "QUEUED"
        assert uploaded[1]["accepted"] is False
        assert uploaded[1]["status"] == "CORRUPTED_FILE"
        assert uploaded[1]["dead_letter"] is True

        valid_doc_id = uploaded[0]["document_id"]
        dlq_job_id = uploaded[1]["job_id"]

        # Verify DLQ listing + retry + discard endpoints
        jobs_res = client_a.get("/api/processing/")
        assert jobs_res.status_code == 200
        assert jobs_res.data["dead_letter_count"] >= 1

        retry_res = client_a.post(f"/api/processing/{dlq_job_id}/retry/")
        assert retry_res.status_code == 202
        discard_res = client_a.post(f"/api/processing/{dlq_job_id}/discard/")
        assert discard_res.status_code == 200
        assert discard_res.data["status"] == "DISCARDED"

        # Attach Invoice to valid document, test manual correction + audit log + approve + keyword search
        doc_obj = Document.objects.get(id=valid_doc_id)
        inv = Invoice.objects.create(
            document=doc_obj,
            organization=doc_obj.organization,
            invoice_number="INV-API-1",
            invoice_date="2026-12-20",
            supplier_name="Acme Vendor",
            customer_name=None,
            subtotal=Decimal("100.00"),
            tax=Decimal("10.00"),
            total=Decimal("110.00"),
            currency="USD",
        )
        InvoiceLineItem.objects.create(
            invoice=inv, line_order=0, description="License", quantity=Decimal("1"), unit_price=Decimal("100.00"), line_total=Decimal("100.00")
        )

        patch_res = client_a.patch(
            f"/api/reviews/{valid_doc_id}/correct/",
            {"customer_name": "Acme Ops", "reason": "Filled blank customer field from PO"},
            format="json",
        )
        assert patch_res.status_code == 200
        assert patch_res.data["requires_manual_review"] is False
        assert patch_res.data["issues_count"] == 0
        val_res = client_a.get(f"/api/documents/{valid_doc_id}/validation/")
        assert val_res.status_code == 200
        assert val_res.data["issues"] == []

        approve_res = client_a.post(f"/api/reviews/{valid_doc_id}/approve/")
        assert approve_res.status_code == 200
        assert approve_res.data["status"] == "APPROVED"

        search_res = client_a.get("/api/search/keyword/?q=INV-API-1")
        assert search_res.status_code == 200
        assert search_res.data["count"] == 1

        audit_res = client_a.get("/api/audit-logs/")
        assert audit_res.status_code == 200
        actions = {a["action"] for a in audit_res.data["results"]}
        assert {"DOCUMENT_UPLOADED", "DOCUMENT_CORRUPTED", "INVOICE_MANUALLY_CORRECTED", "INVOICE_APPROVED"}.issubset(actions)

        # Organization isolation check: User B in Org B must get 404 for Org A's document
        client_b = APIClient()
        reg_b = client_b.post(
            "/api/auth/register/",
            {
                "email": "bob@other-org.com",
                "password": "StrongPassword123!",
                "full_name": "Bob Other",
                "organization_name": "Other Org",
            },
            format="json",
        )
        assert reg_b.status_code == 201
        client_b.credentials(HTTP_AUTHORIZATION=f"Bearer {reg_b.data['access']}")
        iso_res = client_b.get(f"/api/documents/{valid_doc_id}/")
        assert iso_res.status_code == 404


@pytest.mark.django_db
def test_evaluation_endpoint_computes_metrics_with_mocked_ai(monkeypatch):
    class _FakeProvider:
        def extract_invoice(self, raw_text, _filename):
            if "INV-2026-101" in raw_text:
                data = {
                    "invoice_number": "INV-2026-101",
                    "invoice_date": "2026-11-15",
                    "supplier_name": "Horizon Cloud Ltd",
                    "customer_name": "Acme Financial Ops",
                    "subtotal": 1200.0,
                    "tax": 180.0,
                    "total": 1380.0,
                    "currency": "USD",
                }
            elif "VTX-9004" in raw_text:
                data = {
                    "invoice_number": "VTX-9004",
                    "invoice_date": "2026-11-20",
                    "supplier_name": "Vertex Hardware Corp",
                    "customer_name": "Acme Financial Ops",
                    "subtotal": 2000.0,
                    "tax": 200.0,
                    "total": 2500.0,
                    "currency": "USD",
                }
            elif "CSV-4410" in raw_text:
                data = {
                    "invoice_number": "CSV-4410",
                    "invoice_date": "2026-12-01",
                    "supplier_name": "Nordic Logistics AS",
                    "customer_name": None,
                    "subtotal": 1200.0,
                    "tax": None,
                    "total": 1200.0,
                    "currency": "EUR",
                }
            else:
                data = {
                    "invoice_number": "XLS-772",
                    "invoice_date": "2026-12-05",
                    "supplier_name": "Apex Paper Co",
                    "customer_name": "Acme Financial Ops",
                    "subtotal": 500.0,
                    "tax": 50.0,
                    "total": 550.0,
                    "currency": "USD",
                }
            return {"payload": ExtractedInvoiceSchema.model_validate(data)}

    monkeypatch.setattr("apps.documents.views.GeminiExtractionProvider", _FakeProvider)

    client = APIClient()
    reg = client.post(
        "/api/auth/register/",
        {
            "email": "eval@acme.com",
            "password": "StrongPassword123!",
            "full_name": "Eval User",
            "organization_name": "Eval Org",
        },
        format="json",
    )
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {reg.data['access']}")
    res = client.post("/api/evaluation/run/")
    assert res.status_code == 201
    assert res.data["sample_count"] == 5
    assert res.data["precision"] == 1.0
    assert res.data["recall"] == 1.0
    assert res.data["validation_accuracy"] == 1.0
    assert res.data["success_rate"] == 1.0
    assert "n=5" in res.data["sample_limitation_note"]


def test_multi_chunk_document_text_handles_large_documents():
    from apps.search.services import chunk_document_text

    large_text = ("Page entry line item details. " * 400).strip()
    chunks = chunk_document_text("inv.pdf | Supplier | INV-1", large_text, chunk_size=1800, overlap=150, max_chunks=25)
    assert 2 <= len(chunks) <= 25
    assert chunks[0].startswith("inv.pdf | Supplier | INV-1\n")

    huge_text = "A" * 100000
    capped = chunk_document_text("hdr", huge_text, chunk_size=1800, overlap=150, max_chunks=25)
    assert len(capped) == 25


@pytest.mark.django_db
def test_semantic_search_returns_empty_gracefully_when_embedding_unavailable(monkeypatch):
    from apps.organizations.models import Organization
    from apps.search.services import SearchService

    org = Organization.objects.create(name="Search Org", slug="search-org")
    monkeypatch.setattr("apps.extraction.services.GeminiExtractionProvider.embed_text", lambda _self, _t: None)
    assert SearchService.semantic_search(org, "workstation invoice") == []


@pytest.mark.skipif(not os.environ.get("RUN_LIVE_AI_TESTS"), reason="Set RUN_LIVE_AI_TESTS=1 for live Gemini integration tests")
def test_live_gemini_extraction_integration():
    provider = GeminiExtractionProvider()
    res = provider.extract_invoice("Invoice Number: LIVE-001\nSupplier: Demo Ltd\nSubtotal: 100.00\nTax: 10.00\nTotal: 110.00 USD", "live.pdf")
    assert res["payload"].invoice_number == "LIVE-001"
