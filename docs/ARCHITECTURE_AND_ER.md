# System Architecture & Database ER Diagram

## 1. High-Level System Architecture (Django + Next.js)

```text
                        ┌───────────────────────────────┐
                        │     Nginx Reverse Proxy       │
                        │  TLS / Rate Limit / Static    │
                        └───────┬───────────────┬───────┘
                                │               │
                  /             ▼               ▼  /api/* , /docs/
            ┌───────────────────────┐   ┌───────────────────────────────┐
            │   Next.js Frontend    │   │   Django + DRF + Gunicorn     │
            │  App Router, TS, RHF  │   │  SimpleJWT, drf-spectacular   │
            │  Zod, TanStack Query  │   │  12 Modular Domain Apps       │
            └───────────────────────┘   └───────┬───────────────┬───────┘
                                                │               │
                                    Celery      ▼               ▼  ORM + pgvector
                                        ┌─────────────┐ ┌───────────────────────┐
                                        │    Redis    │ │ PostgreSQL + pgvector │
                                        │   Broker    │ │  15 Normalized Models │
                                        └──────┬──────┘ └───────────────────────┘
                                               │
                                               ▼
                        ┌───────────────────────────────────────────────┐
                        │      Celery Workers (Bounded Concurrency)     │
                        │  Intake → PDF/OCR(Deskew+Crop)/Excel → Gemini │
                        │  → Decimal Validation → Cross-Verify → Vector │
                        │  (CORRUPTED_FILE / Retries → Dead-Letter DLQ) │
                        └───────────────────────────────────────────────┘
```

## 2. Database Entity-Relationship (ER) Diagram

```text
Organization (1) ──< (N) User
      │ (missing_customer_severity, rounding_tolerance, max_upload_mb, pdf_batch_size)
      │
      ├──< Document (1) ──< (N) DocumentPage (preprocessing_diagnostics, ocr_confidence, quality_notes)
      │       │
      │       ├── (1) ExtractedText (preprocessing_diagnostics, structured_metadata)
      │       ├──< (N) ProcessingJob (is_dead_letter, dead_letter_reason, max_retries)
      │       ├──< (N) DocumentEmbedding (vector(768))
      │       ├──< (N) ValidationError (CROSS_DOCUMENT_MISMATCH, SUBTOTAL_LINE_ITEMS_MISMATCH,
      │       │                         TOTAL_MISMATCH, DUPLICATE_INVOICE_IN_LEDGER,
      │       │                         DUPLICATE_INVOICE_CROSS_FILE, CORRUPTED_FILE, ...)
      │       └── (1) Invoice ──< (N) InvoiceLineItem
      │                 │
      │                 └──< (N) ManualCorrection (corrected_by, old_value, new_value, reason)
      │
      ├──< CrossVerification (1) ──< (N) VerificationResult
      ├──< EvaluationRun (precision, recall, f1, field_accuracy, p50_ms, p95_ms, sample_limitation_note)
      └──< AuditLog
```

## 3. Technology & Architecture Design Decisions

1. **Django 5 + DRF + Celery over Node.js/NestJS**: Keeping the API and background workers inside a single Python ecosystem eliminates IPC/serialization bridges between the REST backend and Python-native libraries (`PyMuPDF`, `OpenCV`, `Tesseract`, `Pandas`, `OpenPyXL`, `Pydantic`). Django ORM + `pgvector` keeps transactional invoice updates, audit logs, and 768-dimensional vector indexing inside one ACID PostgreSQL database.
2. **Celery + Redis Asynchronous Pipeline & Dead-Letter Queue**: Document ingestion returns `202 Accepted` immediately while Celery workers execute bounded-concurrency extraction (`--concurrency=4`, `time_limit=1800s`) with automatic retries (`max_retries=2`) and explicit `DEAD_LETTER` isolation for corrupted or exhausted jobs.
3. **1,000-Page PDF Scalability (`PDF_PAGE_BATCH_SIZE=20`)**: `PDFExtractionService.extract_pdf` iterates over pages in configurable batches, reporting incremental progress to `ProcessingJob` and avoiding holding hundreds of rendered bitmaps in worker memory simultaneously.
4. **Multimodal Gemini Vision + Tesseract Hybrid OCR**: Pure OCR drops small decimal points on speckled/skewed scans (`120.00` → `12000`). Attaching normalized page images alongside Tesseract OCR text allows Gemini to read numbers directly while still logging OpenCV diagnostics (`border_cropped`, `skew_angle_deg`, `blur_laplacian_var`, `ocr_confidence`) cleanly.
5. **Deterministic `Decimal` Validation & Cross-Verification**: All arithmetic (`SUBTOTAL_LINE_ITEMS_MISMATCH`, `TOTAL_MISMATCH`), duplicate scoping (`DUPLICATE_INVOICE_IN_LEDGER` vs `DUPLICATE_INVOICE_CROSS_FILE`), and PDF↔PDF / PDF↔Excel conflicts (`CROSS_DOCUMENT_MISMATCH`) run deterministically in Python after extraction rather than trusting LLM math.

## 4. Environment Variable Reference

| Variable | Purpose |
| :--- | :--- |
| `GEMINI_API_KEY` | Server-side Gemini API credential (never exposed to browser) |
| `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL` | Primary (`gemini-helium`) and fallback (`gemini-3.5-flash-lite`) Gemini models |
| `GEMINI_EMBEDDING_MODEL` | Embedding model (`gemini-embedding-2` at 768 dimensions) |
| `DJANGO_SECRET_KEY` | Django cryptographic signing key |
| `DJANGO_DEBUG` | Must be `False` in production |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_HOST`, `POSTGRES_PORT` | PostgreSQL + pgvector connection parameters |
| `REDIS_URL`, `CELERY_BROKER_URL`, `CELERY_RESULT_BACKEND` | Redis broker & Celery result backend |
| `MAX_UPLOAD_SIZE_MB`, `PDF_PAGE_BATCH_SIZE`, `WORKER_CONCURRENCY` | Intake & 1,000-page batching tuning |
| `VALIDATION_ROUNDING_TOLERANCE` | Decimal tolerance (default `0.02`) |
| `NEXT_PUBLIC_API_BASE_URL` | Public Django API URL consumed by Next.js |
