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

## 3. Environment Variable Reference

| Variable | Purpose |
| :--- | :--- |
| `GEMINI_API_KEY` | Server-side Gemini API credential (never exposed to browser) |
| `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL` | Primary and fallback Gemini model identifiers |
| `DJANGO_SECRET_KEY` | Django cryptographic signing key |
| `DJANGO_DEBUG` | Must be `False` in production |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_HOST`, `POSTGRES_PORT` | PostgreSQL + pgvector connection parameters |
| `REDIS_URL`, `CELERY_BROKER_URL`, `CELERY_RESULT_BACKEND` | Redis broker & Celery result backend |
| `MAX_UPLOAD_SIZE_MB`, `PDF_PAGE_BATCH_SIZE`, `WORKER_CONCURRENCY` | Intake & 1,000-page batching tuning |
| `VALIDATION_ROUNDING_TOLERANCE` | Decimal tolerance (default `0.02`) |
| `NEXT_PUBLIC_API_BASE_URL` | Public Django API URL consumed by Next.js |
