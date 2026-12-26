import uuid
from django.conf import settings
from django.db import models


class Document(models.Model):
    STATUS_CHOICES = [
        ("UPLOADED", "Uploaded"),
        ("QUEUED", "Queued"),
        ("EXTRACTING", "Extracting"),
        ("AI_PROCESSING", "AI Processing"),
        ("VALIDATING", "Validating"),
        ("INDEXING", "Indexing"),
        ("COMPLETED", "Completed"),
        ("NEEDS_REVIEW", "Needs Review"),
        ("FAILED", "Failed"),
        ("CORRUPTED_FILE", "Corrupted File"),
    ]
    FILE_TYPE_CHOICES = [
        ("pdf", "PDF"),
        ("image", "Image"),
        ("spreadsheet", "Spreadsheet"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    organization = models.ForeignKey(
        "organizations.Organization", on_delete=models.CASCADE, related_name="documents"
    )
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="uploaded_documents"
    )
    filename = models.CharField(max_length=255)
    file_type = models.CharField(max_length=20, choices=FILE_TYPE_CHOICES)
    mime_type = models.CharField(max_length=120)
    file_size = models.BigIntegerField()
    sha256 = models.CharField(max_length=64, db_index=True)
    stored_file = models.FileField(upload_to="documents/%Y/%m/")
    page_count = models.PositiveIntegerField(default=1)
    sheet_count = models.PositiveIntegerField(default=0)
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default="UPLOADED", db_index=True)
    progress_pct = models.PositiveSmallIntegerField(default=0)
    current_stage = models.CharField(max_length=32, default="UPLOADED")
    processing_time_ms = models.PositiveIntegerField(null=True, blank=True)
    error_message = models.TextField(blank=True, default="")
    is_duplicate_upload = models.BooleanField(default=False)
    duplicate_of = models.ForeignKey("self", on_delete=models.SET_NULL, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "documents"
        indexes = [
            models.Index(fields=["organization", "status"]),
            models.Index(fields=["organization", "sha256"]),
        ]


class DocumentPage(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    document = models.ForeignKey(Document, on_delete=models.CASCADE, related_name="pages")
    page_number = models.PositiveIntegerField()
    is_scanned = models.BooleanField(default=False)
    ocr_used = models.BooleanField(default=False)
    ocr_confidence = models.FloatField(null=True, blank=True)
    extracted_text = models.TextField(blank=True, default="")
    quality_notes = models.JSONField(default=list)
    preprocessing_diagnostics = models.JSONField(default=dict)

    class Meta:
        db_table = "document_pages"
        unique_together = [("document", "page_number")]
        ordering = ["page_number"]


class ExtractedText(models.Model):
    document = models.OneToOneField(Document, on_delete=models.CASCADE, primary_key=True, related_name="extracted_text")
    full_text = models.TextField(blank=True, default="")
    structured_metadata = models.JSONField(default=dict)
    ocr_used = models.BooleanField(default=False)
    quality_warnings = models.JSONField(default=list)
    preprocessing_diagnostics = models.JSONField(default=dict)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "extracted_texts"
