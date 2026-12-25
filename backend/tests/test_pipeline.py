import io
import os
from decimal import Decimal
import pytest
from PIL import Image
from apps.cross_verification.services import CrossVerificationService
from apps.documents.models import Document, ExtractedText
from apps.extraction.services import ExtractedInvoiceSchema
from apps.ingestion.services import FileValidationService
from apps.spreadsheets.services import SpreadsheetService
from apps.validation.models import Invoice, InvoiceLineItem
from apps.validation.services import FinancialValidationService


def test_file_magic_byte_validation_rejects_corrupt_pdf():
    with pytest.raises(ValueError, match="Corrupted"):
        FileValidationService.validate_extension_and_magic("bad.pdf", b"NOT_A_PDF_HEADER")


def test_file_magic_byte_validation_accepts_valid_png():
    buf = io.BytesIO()
    Image.new("RGB", (100, 100), color=(255, 255, 255)).save(buf, format="PNG")
    assert FileValidationService.validate_extension_and_magic("scan.png", buf.getvalue()) == "image"


def test_csv_delimiter_sniffing_and_parsing(tmp_path):
    csv_file = tmp_path / "invoices.csv"
    csv_file.write_text("invoice_number;supplier;total\nINV-1;Acme Corp;1150.00\n", encoding="utf-8")
    out = SpreadsheetService.parse_spreadsheet(str(csv_file), ".csv")
    assert len(out.sheets) == 1
    assert out.sheets[0].rows[0]["invoice_number"] == "INV-1"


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


@pytest.mark.django_db
def test_decimal_validation_catches_math_mismatch_and_duplicates(db):
    from apps.organizations.models import Organization

    org = Organization.objects.create(name="Test Org", slug="test-org")
    doc1 = Document.objects.create(
        organization=org,
        filename="inv1.pdf",
        file_type="pdf",
        mime_type="application/pdf",
        file_size=100,
        sha256="a" * 64,
        stored_file="inv1.pdf",
    )
    inv1 = Invoice.objects.create(
        document=doc1,
        organization=org,
        invoice_number="INV-100",
        invoice_date="2026-12-01",
        supplier_name="Horizon Cloud",
        customer_name="Test Org",
        subtotal=Decimal("100.00"),
        tax=Decimal("15.00"),
        total=Decimal("140.00"),  # Intentional mismatch (expected 115.00)
        currency="USD",
    )
    InvoiceLineItem.objects.create(
        invoice=inv1, line_order=0, description="Cloud", quantity=Decimal("2"), unit_price=Decimal("50.00"), line_total=Decimal("100.00")
    )
    issues = FinancialValidationService.validate_invoice(inv1)
    codes = {i.rule_code for i in issues}
    assert "TOTAL_FORMULA_MISMATCH" in codes

    # Duplicate invoice test
    doc2 = Document.objects.create(
        organization=org,
        filename="inv2.pdf",
        file_type="pdf",
        mime_type="application/pdf",
        file_size=100,
        sha256="b" * 64,
        stored_file="inv2.pdf",
    )
    inv2 = Invoice.objects.create(
        document=doc2,
        organization=org,
        invoice_number="INV-100",
        invoice_date="2026-12-01",
        supplier_name="Horizon Cloud",
        customer_name="Test Org",
        subtotal=Decimal("100.00"),
        tax=Decimal("15.00"),
        total=Decimal("115.00"),
        currency="USD",
    )
    issues2 = FinancialValidationService.validate_invoice(inv2)
    assert any(i.rule_code == "DUPLICATE_INVOICE_EXACT" for i in issues2)


@pytest.mark.skipif(not os.environ.get("RUN_LIVE_AI_TESTS"), reason="Set RUN_LIVE_AI_TESTS=1 for live Gemini integration tests")
def test_live_gemini_extraction_integration():
    from apps.extraction.services import GeminiExtractionProvider

    provider = GeminiExtractionProvider()
    res = provider.extract_invoice("Invoice Number: LIVE-001\nSupplier: Demo Ltd\nSubtotal: 100.00\nTax: 10.00\nTotal: 110.00 USD", "live.pdf")
    assert res["payload"].invoice_number == "LIVE-001"
