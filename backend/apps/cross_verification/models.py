import uuid
from django.conf import settings
from django.db import models


class CrossVerification(models.Model):
    MODE_CHOICES = [("pdf_pdf", "PDF to PDF"), ("pdf_excel", "PDF to Excel")]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    organization = models.ForeignKey("organizations.Organization", on_delete=models.CASCADE)
    mode = models.CharField(max_length=20, choices=MODE_CHOICES)
    primary_document = models.ForeignKey(
        "documents.Document", on_delete=models.CASCADE, related_name="primary_verifications"
    )
    target_document = models.ForeignKey(
        "documents.Document", on_delete=models.CASCADE, related_name="target_verifications"
    )
    column_mapping = models.JSONField(default=dict)
    status = models.CharField(max_length=32)
    match_score = models.FloatField(default=0.0)
    summary = models.JSONField(default=dict)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "cross_verifications"


class VerificationResult(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    cross_verification = models.ForeignKey(
        CrossVerification, on_delete=models.CASCADE, related_name="results"
    )
    field_name = models.CharField(max_length=100)
    primary_value = models.TextField(null=True, blank=True)
    target_value = models.TextField(null=True, blank=True)
    difference_value = models.CharField(max_length=100, null=True, blank=True)
    status = models.CharField(max_length=32)
    notes = models.TextField(blank=True, default="")

    class Meta:
        db_table = "verification_results"
