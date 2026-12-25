from decimal import Decimal, InvalidOperation
import re
from typing import Dict, List
from apps.cross_verification.models import CrossVerification, VerificationResult
from apps.documents.models import Document


def _norm(val) -> str:
    return re.sub(r"\s+", " ", str(val or "").strip().lower())


def _to_dec(val) -> Decimal | None:
    if val is None or str(val).strip() == "":
        return None
    cleaned = re.sub(r"[^0-9.\-]", "", str(val))
    try:
        return Decimal(cleaned).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError):
        return None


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
                    results.append(VerificationResult(field_name=field, primary_value=str(pv), target_value=str(tv), status="MISSING"))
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
            raise ValueError("Excel document has no parsed sheets.")
        sheet_name = column_mapping.get("sheet_name")
        target_sheet = next((s for s in sheets if s["sheet_name"] == sheet_name), sheets[0])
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
                results.append(VerificationResult(field_name=field, primary_value=str(pv), target_value=str(tv), status=status))

            for field in ("subtotal", "tax", "total"):
                col = column_mapping.get(field)
                if not col:
                    continue
                pv = getattr(inv, field)
                tv = _to_dec(matched.get(col))
                if pv is None or tv is None:
                    results.append(VerificationResult(field_name=field, primary_value=str(pv), target_value=str(tv), status="MISSING"))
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
        return cv
