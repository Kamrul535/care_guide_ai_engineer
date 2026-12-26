import os
import time
from celery import shared_task
from django.db import transaction
from django.utils import timezone
from apps.audit.models import AuditLog
from apps.cross_verification.services import CrossVerificationService
from apps.documents.models import Document, DocumentPage, ExtractedText
from apps.extraction.services import GeminiExtractionProvider
from apps.ingestion.services import CorruptedFileError, PDFExtractionService
from apps.ocr.services import OCRService
from apps.processing.models import ProcessingJob
from apps.search.models import DocumentEmbedding
from apps.search.services import chunk_document_text
from apps.spreadsheets.services import SpreadsheetService
from apps.validation.models import Invoice, InvoiceLineItem, ValidationError
from apps.validation.services import FinancialValidationService


@shared_task(bind=True, max_retries=2, default_retry_delay=10, time_limit=1800)
def process_document_pipeline(self, document_id: str, job_id: str):
    start_ts = time.monotonic()
    doc = Document.objects.select_related("organization").get(id=document_id)
    job = ProcessingJob.objects.get(id=job_id)

    def _set_stage(stage: str, pct: int):
        doc.status = stage
        doc.current_stage = stage
        doc.progress_pct = pct
        doc.save(update_fields=["status", "current_stage", "progress_pct", "updated_at"])
        job.status = stage
        job.stage = stage
        job.progress_pct = pct
        job.save(update_fields=["status", "stage", "progress_pct"])

    job.attempts += 1
    job.started_at = timezone.now()
    job.celery_task_id = self.request.id or ""
    job.is_dead_letter = False
    job.dead_letter_reason = ""
    job.save(update_fields=["attempts", "started_at", "celery_task_id", "is_dead_letter", "dead_letter_reason"])

    try:
        _set_stage("EXTRACTING", 15)
        file_path = doc.stored_file.path
        ext = os.path.splitext(doc.filename)[1].lower()
        warnings = []
        structured_meta = {}
        doc_diagnostics = {"pages": []}
        ocr_used = False
        avg_ocr_conf = None
        full_text = ""
        image_parts = []

        if doc.file_type == "pdf":
            pages = PDFExtractionService.extract_pdf(
                file_path,
                batch_size=doc.organization.pdf_batch_size,
                progress_cb=lambda p: _set_stage("EXTRACTING", p),
            )
            DocumentPage.objects.filter(document=doc).delete()
            page_objs = []
            confs = []
            for pg in pages:
                diag = dict(pg.preprocessing_diagnostics or {})
                if pg.is_scanned:
                    ocr_res = OCRService.ocr_pdf_page(file_path, pg.page_number)
                    pg.text = ocr_res.text
                    pg.ocr_used = True
                    pg.ocr_confidence = ocr_res.confidence
                    pg.quality_notes = ocr_res.quality_notes
                    diag.update(ocr_res.preprocessing_diagnostics)
                    ocr_used = True
                    confs.append(ocr_res.confidence)
                    warnings.extend(ocr_res.quality_notes)
                    if len(image_parts) < 4:
                        image_parts.append((OCRService.render_pdf_page_png(file_path, pg.page_number), "image/png"))
                doc_diagnostics["pages"].append({"page": pg.page_number, **diag})
                page_objs.append(
                    DocumentPage(
                        document=doc,
                        page_number=pg.page_number,
                        is_scanned=pg.is_scanned,
                        ocr_used=pg.ocr_used,
                        ocr_confidence=pg.ocr_confidence,
                        extracted_text=pg.text,
                        quality_notes=pg.quality_notes or [],
                        preprocessing_diagnostics=diag,
                    )
                )
            DocumentPage.objects.bulk_create(page_objs)
            doc.page_count = len(pages)
            avg_ocr_conf = round(sum(confs) / len(confs), 3) if confs else 0.99
            full_text = "\n\n".join(f"[Page {p.page_number}]\n{p.text}" for p in pages)

        elif doc.file_type == "image":
            ocr_res = OCRService.ocr_image_file(file_path)
            ocr_used = True
            avg_ocr_conf = ocr_res.confidence
            warnings.extend(ocr_res.quality_notes)
            doc_diagnostics = {"pages": [{"page": 1, **ocr_res.preprocessing_diagnostics}], **ocr_res.preprocessing_diagnostics}
            full_text = f"[Page 1]\n{ocr_res.text}"
            with open(file_path, "rb") as img_f:
                image_parts.append((img_f.read(), doc.mime_type or "image/jpeg"))
            DocumentPage.objects.filter(document=doc).delete()
            DocumentPage.objects.create(
                document=doc,
                page_number=1,
                is_scanned=True,
                ocr_used=True,
                ocr_confidence=ocr_res.confidence,
                extracted_text=ocr_res.text,
                quality_notes=ocr_res.quality_notes,
                preprocessing_diagnostics=ocr_res.preprocessing_diagnostics,
            )

        else:
            sheet_out = SpreadsheetService.parse_spreadsheet(file_path, ext, filename=doc.filename)
            doc.sheet_count = len(sheet_out.sheets)
            warnings.extend(sheet_out.warnings)
            full_text = sheet_out.full_text
            structured_meta = {
                "sheets": [
                    {"sheet_name": s.sheet_name, "headers": s.headers, "rows": s.rows}
                    for s in sheet_out.sheets
                ]
            }
            doc_diagnostics = {"extraction_mode": "spreadsheet_parser", "sheet_names": [s.sheet_name for s in sheet_out.sheets]}

        ExtractedText.objects.update_or_create(
            document=doc,
            defaults={
                "full_text": full_text,
                "structured_metadata": structured_meta,
                "ocr_used": ocr_used,
                "quality_warnings": warnings,
                "preprocessing_diagnostics": doc_diagnostics,
            },
        )

        _set_stage("AI_PROCESSING", 55)
        provider = GeminiExtractionProvider()
        extraction = provider.extract_invoice(
            full_text,
            doc.filename,
            ocr_confidence=avg_ocr_conf,
            image_parts=image_parts or None,
        )
        payload = extraction["payload"]

        with transaction.atomic():
            inv, _ = Invoice.objects.update_or_create(
                document=doc,
                defaults={
                    "organization": doc.organization,
                    "invoice_number": payload.invoice_number,
                    "invoice_date": payload.invoice_date,
                    "supplier_name": payload.supplier_name,
                    "customer_name": payload.customer_name,
                    "subtotal": payload.subtotal,
                    "tax": payload.tax,
                    "discount": payload.discount or 0,
                    "additional_charges": payload.additional_charges or 0,
                    "total": payload.total,
                    "currency": payload.currency,
                    "confidence_score": extraction["calibrated_confidence"],
                    "model_confidence": payload.confidence,
                    "llm_model": extraction["model"],
                    "prompt_version": extraction["prompt_version"],
                    "missing_fields": payload.missing_fields,
                    "uncertain_fields": payload.uncertain_fields,
                    "evidence": [e.model_dump(mode="json") for e in payload.evidence],
                    "raw_ai_payload": extraction["raw"],
                    "manually_corrected": False,
                },
            )
            inv.line_items.all().delete()
            if doc.file_type != "spreadsheet":
                InvoiceLineItem.objects.bulk_create(
                    [
                        InvoiceLineItem(
                            invoice=inv,
                            line_order=idx,
                            description=item.description,
                            quantity=item.quantity,
                            unit_price=item.unit_price,
                            tax_rate=item.tax_rate,
                            line_total=item.line_total,
                            page_reference=item.page_reference,
                        )
                        for idx, item in enumerate(payload.line_items)
                    ]
                )

        _set_stage("VALIDATING", 78)
        if doc.file_type == "spreadsheet":
            FinancialValidationService.validate_invoice(
                inv, doc.organization.rounding_tolerance, doc.organization.missing_customer_severity
            )
            FinancialValidationService.validate_spreadsheet_ledger(
                doc,
                structured_meta.get("sheets", []),
                doc.organization.rounding_tolerance,
                doc.organization.missing_customer_severity,
            )
            CrossVerificationService.auto_cross_verify_ledger(doc)
        else:
            FinancialValidationService.validate_invoice(
                inv, doc.organization.rounding_tolerance, doc.organization.missing_customer_severity
            )
            CrossVerificationService.auto_cross_verify_invoice(doc)

        _set_stage("INDEXING", 90)
        header_ctx = f"{doc.filename} | {payload.supplier_name or ''} | {payload.invoice_number or ''}"
        chunks = chunk_document_text(header_ctx, full_text, chunk_size=1800, overlap=150, max_chunks=25)
        embedding_rows = []
        for idx, chunk_str in enumerate(chunks):
            vec = provider.embed_text(chunk_str)
            if not vec:
                continue
            embedding_rows.append(
                DocumentEmbedding(
                    document=doc,
                    organization=doc.organization,
                    chunk_index=idx,
                    chunk_text=chunk_str[:2000],
                    embedding=vec,
                    model_name=provider.embedding_model,
                )
            )
        if embedding_rows:
            DocumentEmbedding.objects.filter(document=doc).delete()
            DocumentEmbedding.objects.bulk_create(embedding_rows)

        total_issues = ValidationError.objects.filter(document=doc).count()
        final_status = "NEEDS_REVIEW" if (total_issues > 0 or warnings) else "COMPLETED"
        elapsed_ms = int((time.monotonic() - start_ts) * 1000)
        doc.status = final_status
        doc.current_stage = final_status
        doc.progress_pct = 100
        doc.processing_time_ms = elapsed_ms
        doc.save(update_fields=["status", "current_stage", "progress_pct", "processing_time_ms", "updated_at"])

        job.status = final_status
        job.stage = final_status
        job.progress_pct = 100
        job.completed_at = timezone.now()
        job.save(update_fields=["status", "stage", "progress_pct", "completed_at"])

        AuditLog.objects.create(
            organization=doc.organization,
            action="DOCUMENT_PROCESSED",
            target_type="document",
            target_id=str(doc.id),
            details={"status": final_status, "duration_ms": elapsed_ms, "validation_errors": total_issues},
        )
    except CorruptedFileError as exc:
        elapsed_ms = int((time.monotonic() - start_ts) * 1000)
        reason = str(exc)
        doc.status = "CORRUPTED_FILE"
        doc.current_stage = "CORRUPTED_FILE"
        doc.progress_pct = 100
        doc.error_message = reason
        doc.processing_time_ms = elapsed_ms
        doc.save(update_fields=["status", "current_stage", "progress_pct", "error_message", "processing_time_ms", "updated_at"])

        job.status = "DEAD_LETTER"
        job.stage = "CORRUPTED_FILE"
        job.progress_pct = 100
        job.is_dead_letter = True
        job.dead_letter_reason = f"Permanent structural file corruption: {reason}"
        job.error_message = reason
        job.completed_at = timezone.now()
        job.save(
            update_fields=[
                "status",
                "stage",
                "progress_pct",
                "is_dead_letter",
                "dead_letter_reason",
                "error_message",
                "completed_at",
            ]
        )
        AuditLog.objects.create(
            organization=doc.organization,
            action="DOCUMENT_DEAD_LETTERED",
            target_type="document",
            target_id=str(doc.id),
            details={"status": "CORRUPTED_FILE", "reason": reason},
        )
    except Exception as exc:
        elapsed_ms = int((time.monotonic() - start_ts) * 1000)
        is_final_attempt = job.attempts > job.max_retries
        doc.status = "FAILED"
        doc.current_stage = "FAILED"
        doc.progress_pct = 100
        doc.error_message = str(exc)
        doc.processing_time_ms = elapsed_ms
        doc.save(update_fields=["status", "current_stage", "progress_pct", "error_message", "processing_time_ms", "updated_at"])

        job.status = "DEAD_LETTER" if is_final_attempt else "FAILED"
        job.stage = "DEAD_LETTER" if is_final_attempt else "FAILED"
        job.progress_pct = 100
        job.is_dead_letter = is_final_attempt
        job.dead_letter_reason = f"Retries exhausted ({job.attempts}): {exc}" if is_final_attempt else ""
        job.error_message = str(exc)
        job.completed_at = timezone.now()
        job.save(
            update_fields=[
                "status",
                "stage",
                "progress_pct",
                "is_dead_letter",
                "dead_letter_reason",
                "error_message",
                "completed_at",
            ]
        )
        if not is_final_attempt and self.request.id:
            raise self.retry(exc=exc)
        raise
