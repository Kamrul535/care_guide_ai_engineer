# System Architecture & Database ER Diagram

## 1. High-Level System Architecture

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
                                        │   Broker    │ │  14 Normalized Models │
                                        └──────┬──────┘ └───────────────────────┘
                                               │
                                               ▼
                        ┌───────────────────────────────────────────────┐
                        │      Celery Workers (Bounded Concurrency)     │
                        │  Intake → PDF/OCR/Excel → Gemini → Decimal    │
                        │  Validation → pgvector Embedding Indexing     │
                        └───────────────────────────────────────────────┘
```

## 2. Database Entity-Relationship (ER) Diagram

```text
Organization (1) ──< (N) User
      │
      ├──< Document (1) ──< (N) DocumentPage
      │       │
      │       ├── (1) ExtractedText
      │       ├──< (N) ProcessingJob
      │       ├──< (N) DocumentEmbedding (vector(768))
      │       └── (1) Invoice ──< (N) InvoiceLineItem
      │                 │
      │                 ├──< (N) ValidationError
      │                 └──< (N) ManualCorrection
      │
      ├──< CrossVerification (1) ──< (N) VerificationResult
      │
      └──< AuditLog
```

## 3. Environment Variable Reference

| Variable | Purpose |
| :--- | :--- |
| `GEMINI_API_KEY` | Server-side Gemini API credential (never exposed to browser) |
| `DJANGO_SECRET_KEY` | Django cryptographic signing key |
| `DJANGO_DEBUG` | Must be `False` in production |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_HOST`, `POSTGRES_PORT` | PostgreSQL + pgvector connection parameters |
| `REDIS_URL`, `CELERY_BROKER_URL`, `CELERY_RESULT_BACKEND` | Redis broker & Celery result backend |
| `MAX_UPLOAD_SIZE_MB`, `PDF_PAGE_BATCH_SIZE`, `WORKER_CONCURRENCY` | Intake & 1,000-page batching tuning |
| `VALIDATION_ROUNDING_TOLERANCE` | Decimal tolerance (default `0.02`) |
| `NEXT_PUBLIC_API_BASE_URL` | Public API URL consumed by Next.js |
