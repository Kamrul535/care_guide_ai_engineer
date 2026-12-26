# DocLedger AI — AI-Powered Document Intelligence System

Pure **Django 5 + Next.js App Router** financial document processing, OpenCV/Tesseract OCR, Gemini structured extraction, deterministic `Decimal` validation, PDF-to-PDF & PDF-to-Excel cross-verification, Dead-Letter Queue recovery, and PostgreSQL/`pgvector` hybrid search platform.

## Technology Stack

- **Backend (`backend/`)**: Python 3.12 · Django 5 · Django REST Framework · SimpleJWT · `drf-spectacular` OpenAPI (`/api/docs/`) · Celery · Redis · PostgreSQL + `pgvector` · PyMuPDF · pdfplumber · OpenCV · Tesseract OCR · Pandas · OpenPyXL · xlrd · Pydantic · Google Gemini API (`google-genai`).
- **Frontend (`frontend/`)**: Next.js App Router · React 19 · TypeScript · Tailwind CSS · TanStack Query · React Hook Form · Zod · Axios · Lucide React.
- **Infrastructure**: Docker · Docker Compose (`docker-compose.yml` dev & `docker-compose.prod.yml` prod) · Gunicorn · Nginx.

---

## Quick Start — Docker Compose

1. Copy `.env.example` to `.env` and set `GEMINI_API_KEY`, `DJANGO_SECRET_KEY`, and `POSTGRES_PASSWORD`:
   ```bash
   cp .env.example .env
   ```
2. Build and start PostgreSQL (`pgvector`), Redis, Django, Celery Worker, and Next.js:
   ```bash
   docker compose build
   docker compose up -d
   ```
3. Generate & apply database migrations and create an admin account:
   ```bash
   docker compose exec backend python manage.py makemigrations organizations accounts documents validation cross_verification search processing audit
   docker compose exec backend python manage.py migrate
   docker compose exec backend python manage.py createsuperuser
   ```
4. Access the application:
   - Next.js UI: `http://localhost:3000`
   - Django API & Swagger Docs: `http://localhost:8000/api/docs/`

### Development vs Production Compose (`docker-compose.yml` vs `docker-compose.prod.yml`)
- **`docker-compose.yml` (Development)**: Runs Django `runserver`, Next.js `dev`, Celery worker, Postgres+pgvector, and Redis with hot-mounted `./backend` and `./frontend`.
- **`docker-compose.prod.yml` (Production)**: Uses multi-stage Next.js `standalone`, Gunicorn WSGI (`config.settings.prod`, `DEBUG=False`), Nginx reverse proxy (`80`/`443`), persistent volumes, and health checks.

---

## Automated Tests & Benchmark Evaluation (Django / Pytest)

```bash
docker compose exec backend pytest -v
docker compose exec backend python scripts/evaluate_dataset.py
```

### Local Next.js Frontend Preview / Build

```bash
npm run dev    # Runs Next.js (./frontend) on port 3000
npm run lint   # Type-checks ./frontend with tsc --noEmit
npm run build  # Production Next.js build
```

---

## Key Architecture & Validation Guarantees

- **Validation Separation**: Explicitly separates `SUBTOTAL_LINE_ITEMS_MISMATCH` (`sum(line_items) != subtotal`) from `TOTAL_MISMATCH` (`subtotal + tax - discount + additional_charges != total`).
- **Cross-Document Verification (`CROSS_DOCUMENT_MISMATCH`)**: Automatically and manually reconciles PDF invoices against other PDFs or XLSX/CSV summary ledgers (`INV-2026-1002` etc.) and surfaces field conflicts directly on the invoice record.
- **Duplicate Scope Clarity**: Distinguishes same-file ledger duplicates (`DUPLICATE_INVOICE_IN_LEDGER`) from cross-file invoice duplicates (`DUPLICATE_INVOICE_CROSS_FILE`) and SHA-256 byte matches (`DUPLICATE_FILE_HASH`).
- **Configurable Customer Policy**: `Organization.missing_customer_severity` defaults to `ERROR` and can be toggled to `WARNING` per workspace.
- **OpenCV Preprocessing & OCR Diagnostics**: Performs grey/dark scanner border cropping and Otsu deskewing, storing `border_cropped`, `crop_box`, `deskew_applied`, `skew_angle_deg`, `blur_laplacian_var`, and `ocr_confidence` in `preprocessing_diagnostics` (never mixed with validation errors).
- **Corrupted File & Dead-Letter Queue (`CORRUPTED_FILE` / `DEAD_LETTER`)**: Rejects malformed PDF/Image/CSV payloads cleanly into `CORRUPTED_FILE` + Dead-Letter Queue with explicit error reasons and Retry / Discard controls.
- **CSV Sheet Labeling**: Labels CSV inputs as `CSV (<filename>)` instead of generic `Sheet1`.
