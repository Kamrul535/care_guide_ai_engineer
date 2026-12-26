from decimal import Decimal, InvalidOperation
import re
from typing import Dict, List, Optional
from apps.cross_verification.models import CrossVerification, VerificationResult
from apps.documents.models import Document
from apps.validation.models import ValidationError
from apps.validation.services import _col_lookup


def _norm(val) -> str:
    return re.sub(r"\s+", " ", str(val or "").strip().lower())


def _to_dec(val) -> Optional[Decimal]:
    if val is None or str(val).strip() == "":
        return None
    cleaned = re.sub(r"[^0-9.\-]", "", str(val))
    if not cleaned or cleaned in {"-", ".", "-."}:
        return None
    try:
        return Decimal(cleaned).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError):
        return None


def _emit_cross_document_errors(primary_doc: Document, target_doc: Document, results: List[VerificationResult]) -> int:
    """
    Create explicit CROSS_DOCUMENT_MISMATCH ValidationError findings on the primary invoice
    whenever cross-verification detects conflicting values (e.g., PDF vs XLSX/CSV mismatch).
    """
    p_inv = getattr(primary_doc, "invoice", None)
    # Remove previous mismatch findings for this exact target document pair before inserting fresh ones
    ValidationError.objects.filter(
        document=primary_doc,
        rule_code="CROSS_DOCUMENT_MISMATCH",
        message__contains=f"[{target_doc.filename}]",
    ).delete()

    conflicts = [r for r in results if r.status == "CONFLICT"]
    created_errors: List[ValidationError] = []
    for conflict in conflicts:
        diff_note = f" (diff {conflict.difference_value})" if conflict.difference_value else ""
        created_errors.append(
            ValidationError(
                document=primary_doc,
                invoice=p_inv,
                rule_code="CROSS_DOCUMENT_MISMATCH",
                severity="error",
                field_name=conflict.field_name,
                expected_value=conflict.target_value or "null",
                actual_value=conflict.primary_value or "null",
                difference_value=conflict.difference_value,
                page_reference=1,
                message=(
                    f"Cross-document mismatch against [{target_doc.filename}] on '{conflict.field_name}': "
                    f"{primary_doc.filename}={conflict.primary_value}, {target_doc.filename}={conflict.target_value}{diff_note}."
                ),
            )
        )

    if created_errors:
        ValidationError.objects.bulk_create(created_errors)
        if p_inv:
            p_inv.requires_manual_review = True
            p_inv.review_status = "NEEDS_REVIEW"
            p_inv.save(update_fields=["requires_manual_review", "review_status", "updated_at"])
        if primary_doc.status == "COMPLETED":
            primary_doc.status = "NEEDS_REVIEW"
            primary_doc.current_stage = "NEEDS_REVIEW"
            primary_doc.save(update_fields=["status", "current_stage", "updated_at"])
    return len(created_errors)


def _infer_column_mapping(headers: List[str], sheet_name: str) -> Dict[str, str]:
    mapping: Dict[str, str] = {"sheet_name": sheet_name}
    candidates = {
        "invoice_number": ["invoice_number", "invoice_no", "inv_no", "invoice"],
        "supplier_name": ["supplier_name", "supplier", "vendor", "vendor_name"],
        "invoice_date": ["invoice_date", "date", "issued_date"],
        "currency": ["currency", "curr"],
        "subtotal": ["subtotal", "sub_total", "net_amount"],
        "tax": ["tax", "vat", "gst", "tax_amount"],
        "total": ["total", "grand_total", "amount", "invoice_total"],
    }
    for field, keys in candidates.items():
        found = _col_lookup(headers, keys)
        if found:
            mapping[field] = found
    return mapping


class CrossVerificationService:
    @staticmethod
    def verify_pdf_to_pdf(organization, user, primary_doc: Document, target_docs: List[Document]) -> List[CrossVerification]:
        p_inv = primary_doc.invoice
        created = []
        tolerance = organization.rounding_tolerance

        for target_doc in target_docs:
            if target_doc.id == primary_doc.id:
                continue
            t_inv = target_doc.invoice
            results: List[VerificationResult] = []

            for field in ("invoice_number", "supplier_name", "customer_name", "invoice_date", "currency"):
                pv = getattr(p_inv, field)
                tv = getattr(t_inv, field)
                if not pv or not tv:
                    status = "MISSING"
                elif _norm(pv) == _norm(tv):
                    status = "MATCH"
                else:
                    status = "CONFLICT"
                results.append(
                    VerificationResult(
                        field_name=field,
                        primary_value=str(pv) if pv is not None else None,
                        target_value=str(tv) if tv is not None else None,
                        status=status,
                    )
                )

            for field in ("subtotal", "tax", "total"):
                pv = getattr(p_inv, field)
                tv = getattr(t_inv, field)
                if pv is None or tv is None:
                    results.append(
                        VerificationResult(
                            field_name=field,
                            primary_value=str(pv) if pv is not None else None,
                            target_value=str(tv) if tv is not None else None,
                            status="MISSING",
                        )
                    )
                else:
                    diff = pv - tv
                    results.append(
                        VerificationResult(
                            field_name=field,
                            primary_value=str(pv),
                            target_value=str(tv),
                            difference_value=str(diff),
                            status="MATCH" if abs(diff) <= tolerance else "CONFLICT",
                        )
                    )

            matches = sum(1 for r in results if r.status == "MATCH")
            score = round(matches / max(1, len(results)), 3)
            overall = "MISMATCH" if any(r.status == "CONFLICT" for r in results) else "VERIFIED_MATCH"
            cv = CrossVerification.objects.create(
                organization=organization,
                mode="pdf_pdf",
                primary_document=primary_doc,
                target_document=target_doc,
                status=overall,
                match_score=score,
                summary={"primary_filename": primary_doc.filename, "target_filename": target_doc.filename},
                created_by=user,
            )
            for r in results:
                r.cross_verification = cv
            VerificationResult.objects.bulk_create(results)
            _emit_cross_document_errors(primary_doc, target_doc, results)
            created.append(cv)
        return created

    @staticmethod
    def verify_pdf_to_excel(
        organization,
        user,
        pdf_doc: Document,
        excel_doc: Document,
        column_mapping: Dict[str, str],
    ) -> CrossVerification:
        inv = pdf_doc.invoice
        sheets = (excel_doc.extracted_text.structured_metadata or {}).get("sheets", [])
        if not sheets:
            raise ValueError("Spreadsheet document has no parsed sheets.")
        sheet_name = column_mapping.get("sheet_name")
        target_sheet = next((s for s in sheets if s["sheet_name"] == sheet_name), sheets[0])
        if not column_mapping.get("invoice_number"):
            inferred = _infer_column_mapping(target_sheet.get("headers", []), target_sheet["sheet_name"])
            inferred.update({k: v for k, v in column_mapping.items() if v})
            column_mapping = inferred

        rows = target_sheet.get("rows", [])
        inv_col = column_mapping.get("invoice_number")
        matched = None
        if inv_col and inv.invoice_number:
            matched = next((r for r in rows if _norm(r.get(inv_col)) == _norm(inv.invoice_number)), None)

        results: List[VerificationResult] = []
        if not matched:
            results.append(
                VerificationResult(
                    field_name="record_lookup",
                    primary_value=inv.invoice_number,
                    target_value=None,
                    status="MISSING",
                    notes="No matching row found in spreadsheet.",
                )
            )
        else:
            for field in ("invoice_number", "supplier_name", "invoice_date", "currency"):
                col = column_mapping.get(field)
                if not col:
                    continue
                pv = getattr(inv, field)
                tv = matched.get(col)
                status = "MATCH" if _norm(pv) == _norm(tv) and pv else ("MISSING" if not pv or not tv else "CONFLICT")
                results.append(
                    VerificationResult(
                        field_name=field,
                        primary_value=str(pv) if pv is not None else None,
                        target_value=str(tv) if tv is not None else None,
                        status=status,
                    )
                )

            for field in ("subtotal", "tax", "total"):
                col = column_mapping.get(field)
                if not col:
                    continue
                pv = getattr(inv, field)
                tv = _to_dec(matched.get(col))
                if pv is None or tv is None:
                    results.append(
                        VerificationResult(
                            field_name=field,
                            primary_value=str(pv) if pv is not None else None,
                            target_value=str(tv) if tv is not None else None,
                            status="MISSING",
                        )
                    )
                else:
                    diff = pv - tv
                    results.append(
                        VerificationResult(
                            field_name=field,
                            primary_value=str(pv),
                            target_value=str(tv),
                            difference_value=str(diff),
                            status="MATCH" if abs(diff) <= organization.rounding_tolerance else "CONFLICT",
                        )
                    )

        matches = sum(1 for r in results if r.status == "MATCH")
        score = round(matches / max(1, len(results)), 3)
        overall = (
            "NOT_FOUND_IN_LEDGER"
            if not matched
            else ("MISMATCH" if any(r.status == "CONFLICT" for r in results) else "VERIFIED_MATCH")
        )
        cv = CrossVerification.objects.create(
            organization=organization,
            mode="pdf_excel",
            primary_document=pdf_doc,
            target_document=excel_doc,
            column_mapping=column_mapping,
            status=overall,
            match_score=score,
            summary={"primary_filename": pdf_doc.filename, "target_filename": excel_doc.filename, "sheet": target_sheet["sheet_name"]},
            created_by=user,
        )
        for r in results:
            r.cross_verification = cv
        VerificationResult.objects.bulk_create(results)
        _emit_cross_document_errors(pdf_doc, excel_doc, results)
        return cv

    @staticmethod
    def auto_cross_verify_invoice(pdf_doc: Document) -> List[CrossVerification]:
        """Automatically cross-verify a PDF/image invoice against all processed spreadsheets in the same org."""
        inv = getattr(pdf_doc, "invoice", None)
        if not inv or not inv.invoice_number or pdf_doc.file_type == "spreadsheet":
            return []
        ledgers = Document.objects.filter(
            organization=pdf_doc.organization,
            file_type="spreadsheet",
        ).select_related("extracted_text")
        created: List[CrossVerification] = []
        for ledger in ledgers:
            ext = getattr(ledger, "extracted_text", None)
            sheets = (ext.structured_metadata or {}).get("sheets", []) if ext else []
            if not sheets:
                continue
            target_sheet = next(
                (s for s in sheets if any(k in s.get("sheet_name", "").lower() for k in ("summary", "invoice", "csv"))),
                sheets[0],
            )
            mapping = _infer_column_mapping(target_sheet.get("headers", []), target_sheet["sheet_name"])
            inv_col = mapping.get("invoice_number")
            if not inv_col:
                continue
            if any(_norm(r.get(inv_col)) == _norm(inv.invoice_number) for r in target_sheet.get("rows", [])):
                cv = CrossVerificationService.verify_pdf_to_excel(
                    pdf_doc.organization, pdf_doc.uploaded_by, pdf_doc, ledger, mapping
                )
                created.append(cv)
        return created

    @staticmethod
    def auto_cross_verify_ledger(excel_doc: Document) -> List[CrossVerification]:
        """When a new XLSX/CSV ledger is uploaded, cross-verify all matching PDF/image invoices against it."""
        ext = getattr(excel_doc, "extracted_text", None)
        sheets = (ext.structured_metadata or {}).get("sheets", []) if ext else []
        if not sheets:
            return []
        target_sheet = next(
            (s for s in sheets if any(k in s.get("sheet_name", "").lower() for k in ("summary", "invoice", "csv"))),
            sheets[0],
        )
        mapping = _infer_column_mapping(target_sheet.get("headers", []), target_sheet["sheet_name"])
        inv_col = mapping.get("invoice_number")
        if not inv_col:
            return []
        ledger_inv_nums = {_norm(r.get(inv_col)) for r in target_sheet.get("rows", []) if r.get(inv_col)}
        if not ledger_inv_nums:
            return []

        pdfs = (
            Document.objects.filter(organization=excel_doc.organization)
            .exclude(file_type="spreadsheet")
            .select_related("invoice")
        )
        created: List[CrossVerification] = []
        for pdf_doc in pdfs:
            inv = getattr(pdf_doc, "invoice", None)
            if inv and inv.invoice_number and _norm(inv.invoice_number) in ledger_inv_nums:
                cv = CrossVerificationService.verify_pdf_to_excel(
                    excel_doc.organization, excel_doc.uploaded_by, pdf_doc, excel_doc, mapping
                )
                created.append(cv)
        return created
