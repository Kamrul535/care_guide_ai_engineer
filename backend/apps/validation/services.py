from decimal import Decimal
from typing import List
from apps.validation.models import Invoice, ValidationError


class FinancialValidationService:
    """Deterministic Decimal-exact financial validation engine (never uses float arithmetic)."""

    @staticmethod
    def validate_invoice(invoice: Invoice, tolerance: Decimal = Decimal("0.02")) -> List[ValidationError]:
        issues: List[ValidationError] = []

        required = [
            ("invoice_number", invoice.invoice_number, "error"),
            ("invoice_date", invoice.invoice_date, "error"),
            ("supplier_name", invoice.supplier_name, "error"),
            ("customer_name", invoice.customer_name, "warning"),
            ("currency", invoice.currency, "error"),
            ("subtotal", invoice.subtotal, "error"),
            ("tax", invoice.tax, "warning"),
            ("total", invoice.total, "error"),
        ]
        for field_name, val, severity in required:
            if val is None or (isinstance(val, str) and not val.strip()):
                issues.append(
                    ValidationError(
                        document=invoice.document,
                        invoice=invoice,
                        rule_code="MISSING_REQUIRED_FIELD",
                        severity=severity,
                        field_name=field_name,
                        expected_value="Non-empty value",
                        actual_value="null",
                        page_reference=1,
                        message=f"Required field '{field_name}' is missing.",
                    )
                )

        for field_name in invoice.uncertain_fields or []:
            issues.append(
                ValidationError(
                    document=invoice.document,
                    invoice=invoice,
                    rule_code="UNCERTAIN_EXTRACTION",
                    severity="warning",
                    field_name=field_name,
                    expected_value="High-confidence value",
                    actual_value="Flagged uncertain",
                    page_reference=1,
                    message=f"Field '{field_name}' was marked uncertain by the extractor.",
                )
            )

        for num_field, num_val in [("subtotal", invoice.subtotal), ("tax", invoice.tax), ("total", invoice.total)]:
            if num_val is not None and num_val < Decimal("0"):
                issues.append(
                    ValidationError(
                        document=invoice.document,
                        invoice=invoice,
                        rule_code="NEGATIVE_AMOUNT",
                        severity="error",
                        field_name=num_field,
                        expected_value=">= 0.00",
                        actual_value=str(num_val),
                        difference_value=str(num_val),
                        page_reference=1,
                        message=f"Field '{num_field}' is negative ({num_val}).",
                    )
                )

        lines = list(invoice.line_items.all())
        sum_lines = Decimal("0.00")
        all_lines_valid = len(lines) > 0
        for idx, line in enumerate(lines):
            if line.line_total is None:
                all_lines_valid = False
            else:
                sum_lines += line.line_total

            if line.quantity is not None and line.unit_price is not None and line.line_total is not None:
                expected_line = (line.quantity * line.unit_price).quantize(Decimal("0.01"))
                diff = line.line_total - expected_line
                if abs(diff) > tolerance:
                    issues.append(
                        ValidationError(
                            document=invoice.document,
                            invoice=invoice,
                            rule_code="LINE_ITEM_CALCULATION_MISMATCH",
                            severity="error",
                            field_name=f"line_items[{idx}].line_total",
                            expected_value=str(expected_line),
                            actual_value=str(line.line_total),
                            difference_value=str(diff),
                            page_reference=line.page_reference or 1,
                            message=f"Line #{idx + 1}: qty * unit_price = {expected_line}, extracted {line.line_total}.",
                        )
                    )

        if all_lines_valid and invoice.subtotal is not None:
            sub_diff = invoice.subtotal - sum_lines
            if abs(sub_diff) > tolerance:
                issues.append(
                    ValidationError(
                        document=invoice.document,
                        invoice=invoice,
                        rule_code="SUBTOTAL_LINE_ITEMS_MISMATCH",
                        severity="error",
                        field_name="subtotal",
                        expected_value=str(sum_lines),
                        actual_value=str(invoice.subtotal),
                        difference_value=str(sub_diff),
                        page_reference=1,
                        message=f"Line items sum ({sum_lines}) != subtotal ({invoice.subtotal}).",
                    )
                )

        if invoice.subtotal is not None and invoice.total is not None:
            tax = invoice.tax or Decimal("0.00")
            discount = invoice.discount or Decimal("0.00")
            charges = invoice.additional_charges or Decimal("0.00")
            expected_total = invoice.subtotal + tax - discount + charges
            total_diff = invoice.total - expected_total
            if abs(total_diff) > tolerance:
                issues.append(
                    ValidationError(
                        document=invoice.document,
                        invoice=invoice,
                        rule_code="TOTAL_FORMULA_MISMATCH",
                        severity="error",
                        field_name="total",
                        expected_value=str(expected_total),
                        actual_value=str(invoice.total),
                        difference_value=str(total_diff),
                        page_reference=1,
                        message=f"Expected total {expected_total}, extracted {invoice.total} (diff {total_diff}).",
                    )
                )

        # Duplicate detection (org-isolated, never auto-merged)
        if invoice.invoice_number:
            exact_dup = (
                Invoice.objects.filter(
                    organization=invoice.organization,
                    invoice_number__iexact=invoice.invoice_number.strip(),
                    supplier_name__iexact=(invoice.supplier_name or "").strip(),
                )
                .exclude(id=invoice.id)
                .select_related("document")
                .first()
            )
            if exact_dup:
                issues.append(
                    ValidationError(
                        document=invoice.document,
                        invoice=invoice,
                        rule_code="DUPLICATE_INVOICE_EXACT",
                        severity="error",
                        field_name="invoice_number",
                        expected_value="Unique invoice number per supplier",
                        actual_value=f"{invoice.invoice_number} (matches {exact_dup.document.filename})",
                        page_reference=1,
                        message=f"Duplicate invoice '{invoice.invoice_number}' for supplier '{invoice.supplier_name}'.",
                    )
                )
            elif invoice.supplier_name and invoice.invoice_date and invoice.total is not None:
                pot_dup = (
                    Invoice.objects.filter(
                        organization=invoice.organization,
                        supplier_name__iexact=invoice.supplier_name.strip(),
                        invoice_date=invoice.invoice_date,
                        total=invoice.total,
                    )
                    .exclude(id=invoice.id)
                    .select_related("document")
                    .first()
                )
                if pot_dup:
                    issues.append(
                        ValidationError(
                            document=invoice.document,
                            invoice=invoice,
                            rule_code="DUPLICATE_INVOICE_POTENTIAL",
                            severity="warning",
                            field_name="total",
                            expected_value="Distinct supplier/date/total record",
                            actual_value=f"{invoice.total} on {invoice.invoice_date} (matches {pot_dup.document.filename})",
                            page_reference=1,
                            message="Potential duplicate invoice detected (matching supplier, date, and total).",
                        )
                    )

        ValidationError.objects.filter(document=invoice.document).delete()
        if issues:
            ValidationError.objects.bulk_create(issues)
        invoice.requires_manual_review = len(issues) > 0
        invoice.review_status = "NEEDS_REVIEW" if issues else "AUTO_VERIFIED"
        invoice.save(update_fields=["requires_manual_review", "review_status", "updated_at"])
        return issues
