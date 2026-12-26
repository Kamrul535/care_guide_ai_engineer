import uuid
from decimal import Decimal
from django.db import models


class Invoice(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    document = models.OneToOneField("documents.Document", on_delete=models.CASCADE, related_name="invoice")
    organization = models.ForeignKey("organizations.Organization", on_delete=models.CASCADE, related_name="invoices")
    invoice_number = models.CharField(max_length=120, null=True, blank=True, db_index=True)
    invoice_date = models.DateField(null=True, blank=True, db_index=True)
    supplier_name = models.CharField(max_length=255, null=True, blank=True, db_index=True)
    customer_name = models.CharField(max_length=255, null=True, blank=True)
    subtotal = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    tax = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    discount = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"))
    additional_charges = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"))
    total = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True, db_index=True)
    currency = models.CharField(max_length=10, null=True, blank=True, db_index=True)
    confidence_score = models.FloatField(default=0.0)
    model_confidence = models.FloatField(null=True, blank=True)
    llm_model = models.CharField(max_length=100, blank=True, default="")
    prompt_version = models.CharField(max_length=64, blank=True, default="")
    missing_fields = models.JSONField(default=list)
    uncertain_fields = models.JSONField(default=list)
    evidence = models.JSONField(default=list)
    raw_ai_payload = models.JSONField(default=dict)
    requires_manual_review = models.BooleanField(default=False, db_index=True)
    review_status = models.CharField(max_length=32, default="PENDING")
    manually_corrected = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "invoices"
        indexes = [
            models.Index(fields=["organization", "invoice_number"]),
            models.Index(fields=["organization", "supplier_name"]),
        ]


class InvoiceLineItem(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    invoice = models.ForeignKey(Invoice, on_delete=models.CASCADE, related_name="line_items")
    line_order = models.PositiveIntegerField(default=0)
    description = models.TextField(null=True, blank=True)
    quantity = models.DecimalField(max_digits=14, decimal_places=4, null=True, blank=True)
    unit_price = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    tax_rate = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    line_total = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    page_reference = models.PositiveIntegerField(null=True, blank=True)

    class Meta:
        db_table = "invoice_line_items"
        ordering = ["line_order"]


class ValidationError(models.Model):
    SEVERITY_CHOICES = [("error", "Error"), ("warning", "Warning")]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    document = models.ForeignKey("documents.Document", on_delete=models.CASCADE, related_name="validation_errors")
    invoice = models.ForeignKey(Invoice, on_delete=models.CASCADE, related_name="validation_errors", null=True)
    rule_code = models.CharField(max_length=64, db_index=True)
    severity = models.CharField(max_length=16, choices=SEVERITY_CHOICES)
    field_name = models.CharField(max_length=100)
    expected_value = models.CharField(max_length=255, null=True, blank=True)
    actual_value = models.CharField(max_length=255, null=True, blank=True)
    difference_value = models.CharField(max_length=255, null=True, blank=True)
    page_reference = models.PositiveIntegerField(null=True, blank=True)
    message = models.TextField()
    resolved = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "validation_errors"


class EvaluationRun(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    organization = models.ForeignKey("organizations.Organization", on_delete=models.CASCADE, related_name="evaluation_runs")
    sample_count = models.PositiveIntegerField(default=0)
    field_accuracy = models.FloatField(default=0.0)
    precision_score = models.FloatField(default=0.0)
    recall_score = models.FloatField(default=0.0)
    f1_score = models.FloatField(default=0.0)
    validation_accuracy = models.FloatField(default=0.0)
    p50_processing_ms = models.FloatField(default=0.0)
    p95_processing_ms = models.FloatField(default=0.0)
    avg_processing_ms = models.FloatField(default=0.0)
    success_rate = models.FloatField(default=0.0)
    failure_rate = models.FloatField(default=0.0)
    sample_limitation_note = models.TextField(blank=True, default="")
    results = models.JSONField(default=list)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = "evaluation_runs"
        ordering = ["-created_at"]

