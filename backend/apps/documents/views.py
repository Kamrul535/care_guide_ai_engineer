from django.db import transaction
from django.db.models import Avg, Count, Q
from django.shortcuts import get_object_or_404
from rest_framework import serializers, status
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.audit.models import AuditLog, ManualCorrection
from apps.cross_verification.models import CrossVerification
from apps.cross_verification.services import CrossVerificationService
from apps.documents.models import Document
from apps.ingestion.services import FileValidationService
from apps.processing.models import ProcessingJob
from apps.processing.tasks import process_document_pipeline
from apps.search.services import SearchService
from apps.validation.models import Invoice, InvoiceLineItem, ValidationError
from apps.validation.services import FinancialValidationService
from common.permissions.org import IsOrganizationMember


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
            try:
                file_type = FileValidationService.validate_extension_and_magic(f.name, raw, org.max_upload_mb)
            except ValueError as exc:
                results.append({"filename": f.name, "accepted": False, "error": str(exc)})
                continue

            sha = FileValidationService.compute_sha256(raw)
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
                organization=org, user=request.user, action="DOCUMENT_UPLOADED", target_type="document", target_id=str(doc.id)
            )
            results.append({"accepted": True, "document_id": str(doc.id), "job_id": str(job.id), "filename": doc.filename})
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
                "page_count": d.page_count,
                "sheet_count": d.sheet_count,
                "created_at": d.created_at,
                "invoice_number": getattr(getattr(d, "invoice", None), "invoice_number", None),
                "supplier_name": getattr(getattr(d, "invoice", None), "supplier_name", None),
                "total": str(d.invoice.total) if hasattr(d, "invoice") and d.invoice.total is not None else None,
                "currency": getattr(getattr(d, "invoice", None), "currency", None),
            }
            for d in qs[:100]
        ]
        return Response({"count": len(data), "results": data})


class DocumentDetailView(APIView):
    permission_classes = [IsAuthenticated, IsOrganizationMember]

    def get(self, request, pk):
        doc = get_object_or_404(Document, pk=pk, organization=request.user.organization)
        self.check_object_permissions(request, doc)
        pages = list(doc.pages.values("page_number", "is_scanned", "ocr_used", "ocr_confidence", "extracted_text", "quality_notes"))
        ext_text = getattr(doc, "extracted_text", None)
        return Response(
            {
                "document": {
                    "id": str(doc.id),
                    "filename": doc.filename,
                    "file_type": doc.file_type,
                    "file_size": doc.file_size,
                    "sha256": doc.sha256,
                    "status": doc.status,
                    "progress_pct": doc.progress_pct,
                    "error_message": doc.error_message,
                    "created_at": doc.created_at,
                },
                "pages": pages,
                "extracted_text": {"full_text": ext_text.full_text, "structured": ext_text.structured_metadata} if ext_text else None,
            }
        )

    def delete(self, request, pk):
        doc = get_object_or_404(Document, pk=pk, organization=request.user.organization)
        self.check_object_permissions(request, doc)
        doc.stored_file.delete(save=False)
        doc.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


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
        return Response({"document_id": str(doc.id), "job_id": str(job.id), "status": "QUEUED"}, status=status.HTTP_202_ACCEPTED)


class ProcessingJobListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        jobs = ProcessingJob.objects.filter(organization=request.user.organization).select_related("document")[:100]
        return Response(
            {
                "results": [
                    {
                        "id": str(j.id),
                        "document_id": str(j.document_id),
                        "filename": j.document.filename,
                        "status": j.status,
                        "stage": j.stage,
                        "progress_pct": j.progress_pct,
                        "attempts": j.attempts,
                        "error_message": j.error_message,
                    }
                    for j in jobs
                ]
            }
        )


class ProcessingJobStatusView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, job_id):
        j = get_object_or_404(ProcessingJob, pk=job_id, organization=request.user.organization)
        return Response({"id": str(j.id), "status": j.status, "stage": j.stage, "progress_pct": j.progress_pct, "error_message": j.error_message})


class ExtractionDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        inv = get_object_or_404(Invoice, document_id=pk, organization=request.user.organization)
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
                    "total": str(inv.total) if inv.total is not None else None,
                    "currency": inv.currency,
                    "requires_manual_review": inv.requires_manual_review,
                    "line_items": list(inv.line_items.values("description", "quantity", "unit_price", "tax_rate", "line_total", "page_reference")),
                }
            }
        )

    def patch(self, request, pk):
        inv = get_object_or_404(Invoice, document_id=pk, organization=request.user.organization)
        with transaction.atomic():
            for field in ("invoice_number", "invoice_date", "supplier_name", "customer_name", "currency", "subtotal", "tax", "total"):
                if field in request.data:
                    old = getattr(inv, field)
                    new = request.data[field]
                    if str(old) != str(new):
                        ManualCorrection.objects.create(
                            document=inv.document,
                            invoice=inv,
                            field_name=field,
                            old_value=str(old),
                            new_value=str(new),
                            reason=request.data.get("reason", "Manual correction"),
                            corrected_by=request.user,
                        )
                    setattr(inv, field, new)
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
        issues = FinancialValidationService.validate_invoice(inv, request.user.organization.rounding_tolerance)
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
        issues = FinancialValidationService.validate_invoice(inv, request.user.organization.rounding_tolerance)
        return Response({"requires_manual_review": bool(issues), "issues_count": len(issues)})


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
        return Response({"count": qs.count(), "results": [{"id": str(d.id), "filename": d.filename, "status": d.status} for d in qs[:50]]})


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
                    {"id": str(h.document_id), "filename": h.document.filename, "distance": float(h.distance), "snippet": h.chunk_text[:240]}
                    for h in hits
                ],
            }
        )


class DashboardStatisticsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        org = request.user.organization
        agg = Document.objects.filter(organization=org).aggregate(
            total_documents=Count("id"),
            completed_documents=Count("id", filter=Q(status="COMPLETED")),
            failed_documents=Count("id", filter=Q(status="FAILED")),
            needs_review_documents=Count("id", filter=Q(status="NEEDS_REVIEW")),
            avg_processing_ms=Avg("processing_time_ms"),
        )
        return Response({"summary": agg})


class ReviewListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        qs = Invoice.objects.filter(organization=request.user.organization, requires_manual_review=True).select_related("document")
        return Response({"results": [{"document_id": str(i.document_id), "filename": i.document.filename, "invoice_number": i.invoice_number} for i in qs]})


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
        return Response({"status": "APPROVED"})
