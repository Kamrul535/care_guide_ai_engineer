from django.contrib.postgres.search import SearchQuery, SearchRank, SearchVector
from django.db.models import Q
from pgvector.django import CosineDistance
from apps.documents.models import Document
from apps.extraction.services import GeminiExtractionProvider
from apps.search.models import DocumentEmbedding


class SearchService:
    @staticmethod
    def keyword_search(organization, params: dict):
        qs = Document.objects.filter(organization=organization).select_related("invoice", "extracted_text")

        if q := params.get("q"):
            vector = SearchVector("filename", "invoice__invoice_number", "invoice__supplier_name", "extracted_text__full_text")
            query = SearchQuery(q)
            qs = qs.annotate(rank=SearchRank(vector, query)).filter(
                Q(rank__gte=0.01)
                | Q(filename__icontains=q)
                | Q(invoice__invoice_number__icontains=q)
                | Q(invoice__supplier_name__icontains=q)
            )
        if inv_no := params.get("invoice_number"):
            qs = qs.filter(invoice__invoice_number__icontains=inv_no)
        if supplier := params.get("supplier"):
            qs = qs.filter(invoice__supplier_name__icontains=supplier)
        if customer := params.get("customer"):
            qs = qs.filter(invoice__customer_name__icontains=customer)
        if currency := params.get("currency"):
            qs = qs.filter(invoice__currency__iexact=currency)
        if status := params.get("status"):
            qs = qs.filter(status=status)
        if val_status := params.get("validation_status"):
            if val_status == "valid":
                qs = qs.filter(invoice__requires_manual_review=False, status="COMPLETED")
            elif val_status == "flagged":
                qs = qs.filter(Q(invoice__requires_manual_review=True) | Q(status="NEEDS_REVIEW"))
        if date_from := params.get("date_from"):
            qs = qs.filter(invoice__invoice_date__gte=date_from)
        if date_to := params.get("date_to"):
            qs = qs.filter(invoice__invoice_date__lte=date_to)
        if amount_min := params.get("amount_min"):
            qs = qs.filter(invoice__total__gte=amount_min)
        if amount_max := params.get("amount_max"):
            qs = qs.filter(invoice__total__lte=amount_max)

        return qs.order_by("-created_at")

    @staticmethod
    def semantic_search(organization, query_text: str, currency: str | None = None, supplier: str | None = None, limit: int = 15):
        provider = GeminiExtractionProvider()
        query_vec = provider.embed_text(query_text)
        qs = DocumentEmbedding.objects.filter(organization=organization).select_related("document", "document__invoice")
        if currency:
            qs = qs.filter(document__invoice__currency__iexact=currency)
        if supplier:
            qs = qs.filter(document__invoice__supplier_name__icontains=supplier)

        return qs.annotate(distance=CosineDistance("embedding", query_vec)).order_by("distance")[:limit]
