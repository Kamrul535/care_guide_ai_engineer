import uuid
from django.db import models


class ProcessingJob(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    document = models.ForeignKey("documents.Document", on_delete=models.CASCADE, related_name="processing_jobs")
    organization = models.ForeignKey("organizations.Organization", on_delete=models.CASCADE)
    celery_task_id = models.CharField(max_length=128, blank=True, default="", db_index=True)
    status = models.CharField(max_length=24, default="QUEUED", db_index=True)
    stage = models.CharField(max_length=32, default="QUEUED")
    progress_pct = models.PositiveSmallIntegerField(default=0)
    attempts = models.PositiveSmallIntegerField(default=0)
    max_retries = models.PositiveSmallIntegerField(default=2)
    is_dead_letter = models.BooleanField(default=False, db_index=True)
    dead_letter_reason = models.TextField(blank=True, default="")
    error_message = models.TextField(blank=True, default="")
    started_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "processing_jobs"
        ordering = ["-created_at"]
