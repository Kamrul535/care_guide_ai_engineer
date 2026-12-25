from django.contrib import admin
from django.http import JsonResponse
from django.urls import path
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView
from apps.accounts.views import LoginView, LogoutView, MeView, RefreshView, RegisterView
from apps.documents.views import (
    DashboardStatisticsView,
    DocumentDetailView,
    DocumentListView,
    DocumentReprocessView,
    DocumentUploadView,
    ExtractionDetailView,
    KeywordSearchView,
    PdfExcelVerificationView,
    PdfPdfVerificationView,
    ProcessingJobListView,
    ProcessingJobStatusView,
    ReviewApproveView,
    ReviewListView,
    SemanticSearchView,
    ValidationDetailView,
    ValidationTriggerView,
    VerificationDetailView,
)

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/health/", lambda _req: JsonResponse({"status": "ok"})),
    path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema"), name="swagger-ui"),
    # Auth
    path("api/auth/register/", RegisterView.as_view()),
    path("api/auth/login/", LoginView.as_view()),
    path("api/auth/refresh/", RefreshView.as_view()),
    path("api/auth/logout/", LogoutView.as_view()),
    path("api/auth/me/", MeView.as_view()),
    # Documents
    path("api/documents/upload/", DocumentUploadView.as_view()),
    path("api/documents/", DocumentListView.as_view()),
    path("api/documents/<uuid:pk>/", DocumentDetailView.as_view()),
    path("api/documents/<uuid:pk>/reprocess/", DocumentReprocessView.as_view()),
    path("api/documents/<uuid:pk>/extraction/", ExtractionDetailView.as_view()),
    path("api/documents/<uuid:pk>/validation/", ValidationDetailView.as_view()),
    path("api/documents/<uuid:pk>/validate/", ValidationTriggerView.as_view()),
    # Processing
    path("api/processing/", ProcessingJobListView.as_view()),
    path("api/processing/<uuid:job_id>/status/", ProcessingJobStatusView.as_view()),
    # Cross Verification
    path("api/verification/pdf-pdf/", PdfPdfVerificationView.as_view()),
    path("api/verification/pdf-excel/", PdfExcelVerificationView.as_view()),
    path("api/verification/<uuid:pk>/", VerificationDetailView.as_view()),
    # Search
    path("api/search/keyword/", KeywordSearchView.as_view()),
    path("api/search/semantic/", SemanticSearchView.as_view()),
    path("api/search/", KeywordSearchView.as_view()),
    # Dashboard & Reviews
    path("api/dashboard/statistics/", DashboardStatisticsView.as_view()),
    path("api/reviews/", ReviewListView.as_view()),
    path("api/reviews/<uuid:pk>/approve/", ReviewApproveView.as_view()),
    path("api/reviews/<uuid:pk>/correct/", ExtractionDetailView.as_view()),
]
