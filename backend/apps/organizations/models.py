import uuid
from decimal import Decimal
from django.db import models


class Organization(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=150)
    slug = models.SlugField(max_length=160, unique=True)
    rounding_tolerance = models.DecimalField(max_digits=8, decimal_places=2, default=Decimal("0.02"))
    missing_customer_severity = models.CharField(
        max_length=16,
        choices=[("error", "Error"), ("warning", "Warning")],
        default="error",
    )
    max_upload_mb = models.PositiveIntegerField(default=50)
    pdf_batch_size = models.PositiveIntegerField(default=20)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "organizations"

    def __str__(self):
        return self.name
