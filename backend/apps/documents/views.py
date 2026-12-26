import json
import os
from pathlib import Path
import time
from django.db import transaction
from django.db.models import Avg, Count, Q
from django.http import FileResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.audit.models import AuditLog, ManualCorrection
from apps.cross_verification.models import CrossVerification
from apps.cross_verification.services import CrossVerificationService
from apps.documents.models import Document
from apps.extraction.services import GeminiExtractionProvider
from apps.ingestion.services import CorruptedFileError, FileValidationService
from apps.processing.models import ProcessingJob
from apps.processing.tasks import process_document_pipeline
from apps.search.services import SearchService
from apps.validation.models import EvaluationRun, Invoice, InvoiceLineItem, ValidationError
from apps.validation.services import FinancialValidationService
from common.permissions.org import IsOrganizationMember


def _percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = (len(ordered) - 1) * pct
    lo = int(idx)
    hi = min(len(ordered) - 1, lo + 1)
    frac = idx - lo
    return round(ordered[lo] + (ordered[hi] - ordered[lo]) * frac, 2)


class DocumentUploadView(APIView):
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser]

    def post(self, request):
        files = request.FILES.getlist("files")
        if not files:
            return Response({"detail": "No files provided."}, status=status.HTTP_400_BAD_REQUEST)

        org = request.user.organization
        results = []
        for f in files:
            raw = f.read()
            f.seek(0)
            sha = FileValidationService.compute_sha256(raw)
            try:
                file_type = FileValidationService.validate_extension_and_magic(f.name, raw, org.max_upload_mb)
            except CorruptedFileError as exc:
                ext = os.path.splitext(f.name)[1].lower()
                inferred_type = "pdf" if ext == ".pdf" else ("image" if ext in {".jpg", ".jpeg", ".png", ".tif", ".tiff"} else "spreadsheet")
                doc = Document.objects.create(
                    organization=org,
                    uploaded_by=request.user,
                    filename=f.name,
                    file_type=inferred_type,
                    mime_type=f.content_type or "application/octet-stream",
                    file_size=f.size,
                    sha256=sha,
                    stored_file=f,
                    status="CORRUPTED_FILE",
                    current_stage="CORRUPTED_FILE",
                    progress_pct=100,
                    error_message=str(exc),
                )
                job = ProcessingJob.objects.create(
                    document=doc,
                    organization=org,
                    status="DEAD_LETTER",
                    stage="CORRUPTED_FILE",
                    progress_pct=100,
                    attempts=1,
                    is_dead_letter=True,
                    dead_letter_reason=str(exc),
                    error_message=str(exc),
                    completed_at=timezone.now(),
                )
                ValidationError.objects.create(
                    document=doc,
                    invoice=None,
                    rule_code="CORRUPTED_FILE",
                    severity="error",
                    field_name="file_structure",
                    expected_value="Valid document header & structure",
                    actual_value=str(exc),
                    page_reference=1,
                    message=str(exc),
                )
                AuditLog.objects.create(
                    organization=org,
                    user=request.user,
                    action="DOCUMENT_CORRUPTED",
                    target_type="document",
                    target_id=str(doc.id),
                    details={"filename": f.name, "reason": str(exc), "dead_letter": True},
                )
                results.append(
                    {
                        "accepted": False,
                        "document_id": str(doc.id),
                        "job_id": str(job.id),
                        "filename": f.name,
                        "status": "CORRUPTED_FILE",
                        "dead_letter": True,
                        "error": str(exc),
                    }
                )
                continue
            except ValueError as exc:
                results.append({"filename": f.name, "accepted": False, "status": "REJECTED", "error": str(exc)})
                continue

            dup = Document.objects.filter(organization=org, sha256=sha).first()
            doc = Document.objects.create(
                organization=org,
                uploaded_by=request.user,
                filename=f.name,
                file_type=file_type,
                mime_type=f.content_type or "application/octet-stream",
                file_size=f.size,
                sha256=sha,
                stored_file=f,
                status="QUEUED",
                current_stage="QUEUED",
                progress_pct=5,
                is_duplicate_upload=bool(dup),
                duplicate_of=dup,
            )
            job = ProcessingJob.objects.create(document=doc, organization=org, status="QUEUED", stage="QUEUED", progress_pct=5)
            process_document_pipeline.delay(str(doc.id), str(job.id))
            AuditLog.objects.create(
                organization=org,
                user=request.user,
                action="DOCUMENT_UPLOADED",
                target_type="document",
                target_id=str(doc.id),
                details={"filename": doc.filename, "file_type": doc.file_type},
            )
            results.append(
                {
                    "accepted": True,
                    "document_id": str(doc.id),
                    "job_id": str(job.id),
                    "filename": doc.filename,
                    "status": "QUEUED",
                }
            )
        return Response({"uploaded": results}, status=status.HTTP_202_ACCEPTED)


class DocumentListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        qs = SearchService.keyword_search(request.user.organization, request.query_params)
        data = [
            {
                "id": str(d.id),
                "filename": d.filename,
                "file_type": d.file_type,
                "status": d.status,
                "error_message": d.error_message,
                "page_count": d.page_count,
                "sheet_count": d.sheet_count,
                "processing_time_ms": d.processing_time_ms,
                "created_at": d.created_at,
                "invoice_number": getattr(getattr(d, "invoice", None), "invoice_number", None),
                "supplier_name": getattr(getattr(d, "invoice", None), "supplier_name", None),
                "customer_name": getattr(getattr(d, "invoice", None), "customer_name", None),
                "total": str(d.invoice.total) if hasattr(d, "invoice") and d.invoice.total is not None else None,
                "currency": getattr(getattr(d, "invoice", None), "currency", None),
                "issues_count": d.validation_errors.count(),
            }
            for d in qs[:100]
        ]
        return Response({"count": len(data), "results": data})


class DocumentDetailView(APIView):
    permission_classes = [IsAuthenticated, IsOrganizationMember]

    def get(self, request, pk):
        doc = get_object_or_404(Document, pk=pk, organization=request.user.organization)
        self.check_object_permissions(request, doc)
        pages = list(
            doc.pages.values(
                "page_number",
                "is_scanned",
                "ocr_used",
                "ocr_confidence",
                "extracted_text",
                "quality_notes",
                "preprocessing_diagnostics",
            )
        )
        ext_text = getattr(doc, "extracted_text", None)
        corrections = [
            {
                "id": str(c.id),
                "field_name": c.field_name,
                "old_value": c.old_value,
                "new_value": c.new_value,
                "reason": c.reason,
                "corrected_by": c.corrected_by.email if c.corrected_by else "system",
                "created_at": c.created_at,
            }
            for c in doc.manual_corrections.select_related("corrected_by")[:50]
        ]
        jobs = [
            {
                "id": str(j.id),
                "status": j.status,
                "stage": j.stage,
                "progress_pct": j.progress_pct,
                "attempts": j.attempts,
                "is_dead_letter": j.is_dead_letter,
                "dead_letter_reason": j.dead_letter_reason,
                "error_message": j.error_message,
                "created_at": j.created_at,
                "completed_at": j.completed_at,
            }
            for j in doc.processing_jobs.all()[:20]
        ]
        return Response(
            {
                "document": {
                    "id": str(doc.id),
                    "filename": doc.filename,
                    "file_type": doc.file_type,
                    "mime_type": doc.mime_type,
                    "file_size": doc.file_size,
                    "sha256": doc.sha256,
                    "page_count": doc.page_count,
                    "sheet_count": doc.sheet_count,
                    "status": doc.status,
                    "progress_pct": doc.progress_pct,
                    "processing_time_ms": doc.processing_time_ms,
                    "error_message": doc.error_message,
                    "created_at": doc.created_at,
                },
                "pages": pages,
                "extracted_text": {
                    "full_text": ext_text.full_text,
                    "structured": ext_text.structured_metadata,
                    "ocr_used": ext_text.ocr_used,
                    "quality_warnings": ext_text.quality_warnings,
                    "preprocessing_diagnostics": ext_text.preprocessing_diagnostics,
                }
                if ext_text
                else None,
                "validation_errors": list(doc.validation_errors.values()),
                "manual_corrections": corrections,
                "processing_jobs": jobs,
            }
        )

    def delete(self, request, pk):
        doc = get_object_or_404(Document, pk=pk, organization=request.user.organization)
        self.check_object_permissions(request, doc)
        AuditLog.objects.create(
            organization=request.user.organization,
            user=request.user,
            action="DOCUMENT_DELETED",
            target_type="document",
            target_id=str(doc.id),
            details={"filename": doc.filename},
        )
        doc.stored_file.delete(save=False)
        doc.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class DocumentPreviewView(APIView):
    permission_classes = [IsAuthenticated, IsOrganizationMember]

    def get(self, request, pk):
        doc = get_object_or_404(Document, pk=pk, organization=request.user.organization)
        self.check_object_permissions(request, doc)
        if not doc.stored_file:
            return Response({"detail": "Source file not found."}, status=status.HTTP_404_NOT_FOUND)
        response = FileResponse(doc.stored_file.open("rb"), content_type=doc.mime_type or "application/octet-stream")
        response["Content-Disposition"] = f'inline; filename="{doc.filename}"'
        return response


class DocumentReprocessView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        doc = get_object_or_404(Document, pk=pk, organization=request.user.organization)
        job = ProcessingJob.objects.create(document=doc, organization=doc.organization, status="QUEUED", stage="QUEUED", progress_pct=5)
        doc.status = "QUEUED"
        doc.current_stage = "QUEUED"
        doc.error_message = ""
        doc.save(update_fields=["status", "current_stage", "error_message", "updated_at"])
        process_document_pipeline.delay(str(doc.id), str(job.id))
        AuditLog.objects.create(
            organization=doc.organization,
            user=request.user,
            action="DOCUMENT_REPROCESSED",
            target_type="document",
            target_id=str(doc.id),
            details={"job_id": str(job.id)},
        )
        return Response({"document_id": str(doc.id), "job_id": str(job.id), "status": "QUEUED"}, status=status.HTTP_202_ACCEPTED)


class ProcessingJobListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        base_qs = ProcessingJob.objects.filter(organization=request.user.organization).select_related("document")
        dlq_count = base_qs.filter(Q(is_dead_letter=True) | Q(status="DEAD_LETTER") | Q(document__status="CORRUPTED_FILE")).count()
        qs = base_qs
        if request.query_params.get("dead_letter") == "true":
            qs = qs.filter(Q(is_dead_letter=True) | Q(status="DEAD_LETTER") | Q(document__status="CORRUPTED_FILE"))
        if st := request.query_params.get("status"):
            qs = qs.filter(status=st)
        return Response(
            {
                "dead_letter_count": dlq_count,
                "results": [
                    {
                        "id": str(j.id),
                        "document_id": str(j.document_id),
                        "filename": j.document.filename,
                        "document_status": j.document.status,
                        "status": j.status,
                        "stage": j.stage,
                        "progress_pct": j.progress_pct,
                        "attempts": j.attempts,
                        "max_retries": j.max_retries,
                        "is_dead_letter": j.is_dead_letter,
                        "dead_letter_reason": j.dead_letter_reason,
                        "error_message": j.error_message,
                        "created_at": j.created_at,
                        "completed_at": j.completed_at,
                    }
                    for j in qs[:100]
                ],
            }
        )


class ProcessingJobStatusView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, job_id):
        j = get_object_or_404(ProcessingJob, pk=job_id, organization=request.user.organization)
        return Response(
            {
                "id": str(j.id),
                "document_id": str(j.document_id),
                "status": j.status,
                "stage": j.stage,
                "progress_pct": j.progress_pct,
                "is_dead_letter": j.is_dead_letter,
                "dead_letter_reason": j.dead_letter_reason,
                "error_message": j.error_message,
            }
        )


class ProcessingJobRetryView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, job_id):
        old_job = get_object_or_404(ProcessingJob, pk=job_id, organization=request.user.organization)
        doc = old_job.document
        new_job = ProcessingJob.objects.create(document=doc, organization=doc.organization, status="QUEUED", stage="QUEUED", progress_pct=5)
        doc.status = "QUEUED"
        doc.current_stage = "QUEUED"
        doc.error_message = ""
        doc.save(update_fields=["status", "current_stage", "error_message", "updated_at"])
        process_document_pipeline.delay(str(doc.id), str(new_job.id))
        AuditLog.objects.create(
            organization=doc.organization,
            user=request.user,
            action="JOB_RETRIED",
            target_type="processing_job",
            target_id=str(new_job.id),
            details={"previous_job_id": str(old_job.id), "document_id": str(doc.id)},
        )
        return Response({"job_id": str(new_job.id), "document_id": str(doc.id), "status": "QUEUED"}, status=status.HTTP_202_ACCEPTED)


class ProcessingJobDiscardView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, job_id):
        job = get_object_or_404(ProcessingJob, pk=job_id, organization=request.user.organization)
        job.is_dead_letter = False
        job.status = "DISCARDED"
        job.stage = "DISCARDED"
        job.save(update_fields=["is_dead_letter", "status", "stage"])
        AuditLog.objects.create(
            organization=job.organization,
            user=request.user,
            action="DEAD_LETTER_DISCARDED",
            target_type="processing_job",
            target_id=str(job.id),
            details={"document_id": str(job.document_id)},
        )
        return Response({"id": str(job.id), "status": "DISCARDED"})


class ExtractionDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        doc = get_object_or_404(Document, pk=pk, organization=request.user.organization)
        inv = Invoice.objects.filter(document=doc).first()
        if not inv:
            return Response({"invoice": None, "status": doc.status, "error_message": doc.error_message})
        return Response(
            {
                "invoice": {
                    "id": str(inv.id),
                    "invoice_number": inv.invoice_number,
                    "invoice_date": inv.invoice_date,
                    "supplier_name": inv.supplier_name,
                    "customer_name": inv.customer_name,
                    "subtotal": str(inv.subtotal) if inv.subtotal is not None else None,
                    "tax": str(inv.tax) if inv.tax is not None else None,
                    "discount": str(inv.discount) if inv.discount is not None else "0.00",
                    "additional_charges": str(inv.additional_charges) if inv.additional_charges is not None else "0.00",
                    "total": str(inv.total) if inv.total is not None else None,
                    "currency": inv.currency,
                    "confidence_score": inv.confidence_score,
                    "llm_model": inv.llm_model,
                    "prompt_version": inv.prompt_version,
                    "missing_fields": inv.missing_fields,
                    "uncertain_fields": inv.uncertain_fields,
                    "evidence": inv.evidence,
                    "requires_manual_review": inv.requires_manual_review,
                    "review_status": inv.review_status,
                    "manually_corrected": inv.manually_corrected,
                    "line_items": list(inv.line_items.values("description", "quantity", "unit_price", "tax_rate", "line_total", "page_reference")),
                }
            }
        )

    def patch(self, request, pk):
        inv = get_object_or_404(Invoice, document_id=pk, organization=request.user.organization)
        changed_fields = []
        with transaction.atomic():
            for field in ("invoice_number", "invoice_date", "supplier_name", "customer_name", "currency", "subtotal", "tax", "total"):
                if field in request.data:
                    old = getattr(inv, field)
                    new = request.data[field]
                    norm_old = None if old is None else str(old)
                    norm_new = None if new in (None, "") else str(new)
                    if norm_old != norm_new:
                        ManualCorrection.objects.create(
                            document=inv.document,
                            invoice=inv,
                            field_name=field,
                            old_value=norm_old,
                            new_value=norm_new,
                            reason=request.data.get("reason", "Manual correction"),
                            corrected_by=request.user,
                        )
                        changed_fields.append({"field": field, "old": norm_old, "new": norm_new})
                    setattr(inv, field, None if new == "" else new)
            inv.manually_corrected = True
            inv.save()
            if "line_items" in request.data and isinstance(request.data["line_items"], list):
                inv.line_items.all().delete()
                InvoiceLineItem.objects.bulk_create(
                    [
                        InvoiceLineItem(
                            invoice=inv,
                            line_order=idx,
                            description=li.get("description"),
                            quantity=li.get("quantity"),
                            unit_price=li.get("unit_price"),
                            tax_rate=li.get("tax_rate"),
                            line_total=li.get("line_total"),
                        )
                        for idx, li in enumerate(request.data["line_items"])
                    ]
                )
        org = request.user.organization
        issues = FinancialValidationService.validate_invoice(inv, org.rounding_tolerance, org.missing_customer_severity)
        AuditLog.objects.create(
            organization=org,
            user=request.user,
            action="INVOICE_MANUALLY_CORRECTED",
            target_type="document",
            target_id=str(inv.document_id),
            details={"changes": changed_fields, "reason": request.data.get("reason", "Manual correction")},
        )
        return Response({"requires_manual_review": bool(issues), "issues_count": len(issues)})


class ValidationDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        doc = get_object_or_404(Document, pk=pk, organization=request.user.organization)
        return Response({"issues": list(doc.validation_errors.values())})


class ValidationTriggerView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        inv = get_object_or_404(Invoice, document_id=pk, organization=request.user.organization)
        org = request.user.organization
        issues = FinancialValidationService.validate_invoice(inv, org.rounding_tolerance, org.missing_customer_severity)
        return Response({"requires_manual_review": bool(issues), "issues_count": len(issues)})


class VerificationListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        cvs = (
            CrossVerification.objects.filter(organization=request.user.organization)
            .select_related("primary_document", "target_document")
            .prefetch_related("results")
            .order_by("-created_at")[:50]
        )
        return Response(
            {
                "results": [
                    {
                        "id": str(c.id),
                        "mode": c.mode,
                        "status": c.status,
                        "match_score": c.match_score,
                        "primary_document_id": str(c.primary_document_id),
                        "target_document_id": str(c.target_document_id),
                        "summary": c.summary,
                        "created_at": c.created_at,
                        "results": list(c.results.values()),
                    }
                    for c in cvs
                ]
            }
        )


class PdfPdfVerificationView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        primary = get_object_or_404(Document, pk=request.data.get("primary_document_id"), organization=request.user.organization)
        targets = list(Document.objects.filter(pk__in=request.data.get("target_document_ids", []), organization=request.user.organization))
        cvs = CrossVerificationService.verify_pdf_to_pdf(request.user.organization, request.user, primary, targets)
        return Response({"verifications": [{"id": str(c.id), "status": c.status, "match_score": c.match_score} for c in cvs]}, status=status.HTTP_201_CREATED)


class PdfExcelVerificationView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        pdf_doc = get_object_or_404(Document, pk=request.data.get("pdf_document_id"), organization=request.user.organization)
        excel_doc = get_object_or_404(Document, pk=request.data.get("excel_document_id"), organization=request.user.organization)
        cv = CrossVerificationService.verify_pdf_to_excel(
            request.user.organization, request.user, pdf_doc, excel_doc, request.data.get("column_mapping", {})
        )
        return Response({"id": str(cv.id), "status": cv.status, "match_score": cv.match_score}, status=status.HTTP_201_CREATED)


class VerificationDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        cv = get_object_or_404(CrossVerification, pk=pk, organization=request.user.organization)
        return Response({"id": str(cv.id), "mode": cv.mode, "status": cv.status, "match_score": cv.match_score, "results": list(cv.results.values())})


class KeywordSearchView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        qs = SearchService.keyword_search(request.user.organization, request.query_params)
        return Response(
            {
                "count": qs.count(),
                "results": [
                    {
                        "id": str(d.id),
                        "filename": d.filename,
                        "file_type": d.file_type,
                        "status": d.status,
                        "invoice_number": getattr(getattr(d, "invoice", None), "invoice_number", None),
                        "supplier_name": getattr(getattr(d, "invoice", None), "supplier_name", None),
                        "total": str(d.invoice.total) if hasattr(d, "invoice") and d.invoice.total is not None else None,
                        "currency": getattr(getattr(d, "invoice", None), "currency", None),
                        "invoice_date": getattr(getattr(d, "invoice", None), "invoice_date", None),
                    }
                    for d in qs[:50]
                ],
            }
        )


class SemanticSearchView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        q = request.data.get("query", "").strip()
        if not q:
            return Response({"detail": "query is required."}, status=status.HTTP_400_BAD_REQUEST)
        hits = SearchService.semantic_search(request.user.organization, q, request.data.get("currency"), request.data.get("supplier"))
        return Response(
            {
                "mode": "semantic_pgvector",
                "results": [
                    {
                        "id": str(h.document_id),
                        "filename": h.document.filename,
                        "distance": float(h.distance),
                        "score": round(1.0 - float(h.distance), 3),
                        "snippet": h.chunk_text[:240],
                    }
                    for h in hits
                ],
            }
        )


class AuditLogListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        logs = (
            AuditLog.objects.filter(organization=request.user.organization)
            .select_related("user")
            .order_by("-created_at")[:100]
        )
        return Response(
            {
                "results": [
                    {
                        "id": str(log.id),
                        "user_email": log.user.email if log.user else "system",
                        "action": log.action,
                        "target_type": log.target_type,
                        "target_id": log.target_id,
                        "details": log.details,
                        "created_at": log.created_at,
                    }
                    for log in logs
                ]
            }
        )


class EvaluationRunView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        runs = EvaluationRun.objects.filter(organization=request.user.organization)[:10]
        return Response(
            {
                "runs": [
                    {
                        "id": str(r.id),
                        "sample_count": r.sample_count,
                        "field_accuracy": r.field_accuracy,
                        "precision": r.precision_score,
                        "recall": r.recall_score,
                        "f1_score": r.f1_score,
                        "validation_accuracy": r.validation_accuracy,
                        "p50_processing_ms": r.p50_processing_ms,
                        "p95_processing_ms": r.p95_processing_ms,
                        "avg_processing_ms": r.avg_processing_ms,
                        "success_rate": r.success_rate,
                        "failure_rate": r.failure_rate,
                        "sample_limitation_note": r.sample_limitation_note,
                        "results": r.results,
                        "created_at": r.created_at,
                    }
                    for r in runs
                ]
            }
        )

    def post(self, request):
        candidates = [
            Path(__file__).resolve().parents[3] / "docs" / "evaluation_dataset.json",
            Path(__file__).resolve().parents[2] / "data" / "evaluation_dataset.json",
        ]
        dataset_path = next((p for p in candidates if p.exists()), None)
        if not dataset_path:
            return Response({"detail": "Labeled evaluation dataset missing."}, status=status.HTTP_404_NOT_FOUND)

        samples = json.loads(dataset_path.read_text(encoding="utf-8"))
        provider = GeminiExtractionProvider()
        latencies: list[float] = []
        sample_results = []

        tp = 0
        fp = 0
        fn = 0
        total_fields = 0
        exact_fields = 0
        val_total = 0
        val_correct = 0
        succeeded = 0
        failed = 0

        for sample in samples:
            t0 = time.monotonic()
            if sample.get("corrupt"):
                try:
                    FileValidationService.validate_extension_and_magic(sample["filename"], b"NOT_A_PDF")
                    lat_ms = round((time.monotonic() - t0) * 1000, 2)
                    latencies.append(lat_ms)
                    failed += 1
                    sample_results.append({"id": sample["id"], "passed": False, "latency_ms": lat_ms, "error": "Corrupt payload not rejected"})
                except CorruptedFileError as exc:
                    lat_ms = round((time.monotonic() - t0) * 1000, 2)
                    latencies.append(lat_ms)
                    succeeded += 1
                    val_total += 1
                    val_correct += 1
                    sample_results.append({"id": sample["id"], "passed": True, "latency_ms": lat_ms, "detected_error": str(exc)})
                continue

            try:
                out = provider.extract_invoice(sample["raw_text"], sample["filename"])
                payload = out["payload"].model_dump(mode="json")
                lat_ms = round((time.monotonic() - t0) * 1000, 2)
                latencies.append(lat_ms)
                gt = sample.get("ground_truth", {})
                matched_count = 0
                for k, expected in gt.items():
                    total_fields += 1
                    actual = payload.get(k)
                    is_match = False
                    if expected is None and actual is None:
                        is_match = True
                    elif isinstance(expected, (int, float)) and actual is not None:
                        try:
                            is_match = abs(float(actual) - float(expected)) <= 0.02
                        except (TypeError, ValueError):
                            is_match = False
                    elif actual is not None and str(actual).strip().lower() == str(expected).strip().lower():
                        is_match = True

                    if is_match:
                        matched_count += 1
                        exact_fields += 1
                        tp += 1
                    else:
                        if actual is not None:
                            fp += 1
                        fn += 1

                # Deterministic validation check expectation (math mismatch, negative amounts, or missing required fields)
                val_total += 1
                sub_raw = payload.get("subtotal")
                tax_raw = payload.get("tax")
                tot_raw = payload.get("total")
                disc_raw = payload.get("discount") or 0
                chg_raw = payload.get("additional_charges") or 0
                sub_v = float(sub_raw or 0)
                tax_v = float(tax_raw or 0)
                tot_v = float(tot_raw or 0)
                has_math_mismatch = (
                    sub_raw is not None
                    and tot_raw is not None
                    and abs((sub_v + tax_v - float(disc_raw) + float(chg_raw)) - tot_v) > 0.02
                )
                has_negative = any(
                    v is not None and float(v) < 0 for v in (sub_raw, tax_raw, tot_raw)
                )
                required_keys = (
                    "invoice_number",
                    "invoice_date",
                    "supplier_name",
                    "customer_name",
                    "currency",
                    "subtotal",
                    "tax",
                    "total",
                )
                has_missing = any(payload.get(k) in (None, "") for k in required_keys)
                predicted_flag = has_math_mismatch or has_negative or has_missing
                expect_flag = bool(sample.get("expected_validation_flag", "mismatch" in sample["id"]))
                if predicted_flag == expect_flag:
                    val_correct += 1

                succeeded += 1
                sample_results.append(
                    {
                        "id": sample["id"],
                        "passed": matched_count == len(gt),
                        "latency_ms": lat_ms,
                        "matched_fields": matched_count,
                        "total_fields": len(gt),
                    }
                )
            except Exception as exc:
                lat_ms = round((time.monotonic() - t0) * 1000, 2)
                latencies.append(lat_ms)
                failed += 1
                sample_results.append({"id": sample["id"], "passed": False, "latency_ms": lat_ms, "error": str(exc)})

        precision = round(tp / max(1, tp + fp), 4)
        recall = round(tp / max(1, tp + fn), 4)
        f1 = round((2 * precision * recall) / max(1e-9, precision + recall), 4) if (precision + recall) > 0 else 0.0
        field_acc = round(exact_fields / max(1, total_fields), 4)
        val_acc = round(val_correct / max(1, val_total), 4)
        p50 = _percentile(latencies, 0.50)
        p95 = _percentile(latencies, 0.95)
        avg_lat = round(sum(latencies) / max(1, len(latencies)), 2)
        n = len(samples)
        limitation = (
            f"Evaluated on {n} curated benchmark fixture(s); statistical confidence is bounded by small sample size (n={n}) "
            "and synthetic ground-truth fixtures rather than full production volume."
        )

        run = EvaluationRun.objects.create(
            organization=request.user.organization,
            sample_count=n,
            field_accuracy=field_acc,
            precision_score=precision,
            recall_score=recall,
            f1_score=f1,
            validation_accuracy=val_acc,
            p50_processing_ms=p50,
            p95_processing_ms=p95,
            avg_processing_ms=avg_lat,
            success_rate=round(succeeded / max(1, n), 4),
            failure_rate=round(failed / max(1, n), 4),
            sample_limitation_note=limitation,
            results=sample_results,
        )
        return Response(
            {
                "id": str(run.id),
                "sample_count": run.sample_count,
                "field_accuracy": run.field_accuracy,
                "precision": run.precision_score,
                "recall": run.recall_score,
                "f1_score": run.f1_score,
                "validation_accuracy": run.validation_accuracy,
                "p50_processing_ms": run.p50_processing_ms,
                "p95_processing_ms": run.p95_processing_ms,
                "avg_processing_ms": run.avg_processing_ms,
                "success_rate": run.success_rate,
                "failure_rate": run.failure_rate,
                "sample_limitation_note": run.sample_limitation_note,
                "results": run.results,
            },
            status=status.HTTP_201_CREATED,
        )


class DashboardStatisticsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        org = request.user.organization
        docs = Document.objects.filter(organization=org)
        agg = docs.aggregate(
            total_documents=Count("id"),
            completed_documents=Count("id", filter=Q(status="COMPLETED")),
            failed_documents=Count("id", filter=Q(status="FAILED")),
            corrupted_documents=Count("id", filter=Q(status="CORRUPTED_FILE")),
            needs_review_documents=Count("id", filter=Q(status="NEEDS_REVIEW")),
            avg_processing_ms=Avg("processing_time_ms"),
        )
        latencies = [float(v) for v in docs.exclude(processing_time_ms__isnull=True).values_list("processing_time_ms", flat=True)]
        dead_letter_jobs = ProcessingJob.objects.filter(organization=org, is_dead_letter=True).count()
        agg["dead_letter_jobs"] = dead_letter_jobs
        agg["p50_processing_ms"] = _percentile(latencies, 0.50)
        agg["p95_processing_ms"] = _percentile(latencies, 0.95)
        return Response({"summary": agg})


class ReviewListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        qs = Invoice.objects.filter(organization=request.user.organization, requires_manual_review=True).select_related("document")
        return Response(
            {
                "results": [
                    {
                        "document_id": str(i.document_id),
                        "filename": i.document.filename,
                        "invoice_number": i.invoice_number,
                        "supplier_name": i.supplier_name,
                        "total": str(i.total) if i.total is not None else None,
                        "currency": i.currency,
                        "issues_count": i.document.validation_errors.count(),
                    }
                    for i in qs
                ]
            }
        )


class ReviewApproveView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        inv = get_object_or_404(Invoice, document_id=pk, organization=request.user.organization)
        ValidationError.objects.filter(document=inv.document).update(resolved=True)
        inv.requires_manual_review = False
        inv.review_status = "APPROVED"
        inv.save(update_fields=["requires_manual_review", "review_status", "updated_at"])
        inv.document.status = "COMPLETED"
        inv.document.save(update_fields=["status", "updated_at"])
        AuditLog.objects.create(
            organization=request.user.organization,
            user=request.user,
            action="INVOICE_APPROVED",
            target_type="document",
            target_id=str(inv.document_id),
            details={"invoice_number": inv.invoice_number},
        )
        return Response({"status": "APPROVED"})
