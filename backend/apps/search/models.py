import uuid
from django.db import models
from pgvector.django import VectorField


class DocumentEmbedding(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    document = models.ForeignKey("documents.Document", on_delete=models.CASCADE, related_name="embeddings")
    organization = models.ForeignKey("organizations.Organization", on_delete=models.CASCADE)
    chunk_index = models.PositiveIntegerField(default=0)
    chunk_text = models.TextField()
    embedding = VectorField(dimensions=768)
    model_name = models.CharField(max_length=100)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "document_embeddings"
        indexes = [models.Index(fields=["organization", "document"])]
