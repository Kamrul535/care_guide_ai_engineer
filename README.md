# DocLedger AI — AI-Powered Document Intelligence System 
# video drive link==https://drive.google.com/file/d/1YMxW7PmyU9qlcA95BZawanMmqKva3s9H/view?usp=drive_link
 

Pure **Django 5 + Next.js App Router** financial document processing, OpenCV/Tesseract OCR + Gemini Vision multimodal extraction, deterministic `Decimal` validation, PDF-to-PDF & PDF-to-Excel cross-verification, Dead-Letter Queue recovery, and PostgreSQL/`pgvector` hybrid search platform.

## Technology Stack & Design Decision

- **Backend (`backend/`)**: Python 3.12 · Django 5 · Django REST Framework · SimpleJWT · `drf-spectacular` OpenAPI (`/api/docs/`) · Celery · Redis · PostgreSQL + `pgvector` · PyMuPDF · pdfplumber · OpenCV · Tesseract OCR · Pandas · OpenPyXL · xlrd · Pydantic · Google Gemini API (`google-genai`).
- **Frontend (`frontend/`)**: Next.js App Router · React 19 · TypeScript · Tailwind CSS · TanStack Query · React Hook Form · Zod · Axios · Lucide React.
- **Infrastructure**: Docker · Docker Compose (`docker-compose.yml` dev & `docker-compose.prod.yml` prod) · Gunicorn · Nginx.
- **Why Django + Celery instead of Node.js/NestJS**: Keeping the REST API and async workers in Python avoids cross-language bridges for PyMuPDF, OpenCV, Tesseract OCR, Pandas/OpenPyXL, and `pgvector`, while giving transactional ACID guarantees across invoices, validation errors, manual corrections, audit logs, and embeddings in PostgreSQL.

---

## Quick Start — Docker Compose

1. Copy `.env.example` to `.env` and set your `GEMINI_API_KEY`, `DJANGO_SECRET_KEY`, and `POSTGRES_PASSWORD`:
   ```bash
   cp .env.example .env
   ```
   Ensure `.env` matches the ports in `docker-compose.yml` (currently frontend `3100:3000` and backend `8001:8000`, or `3000`/`8000` if changed back):
   ```env
   CORS_ALLOWED_ORIGINS="http://localhost:3000,http://127.0.0.1:3000,http://localhost:3100,http://127.0.0.1:3100"
   NEXT_PUBLIC_API_BASE_URL="http://localhost:8001/api"
   GEMINI_MODEL="gemini-helium"
   GEMINI_FALLBACK_MODEL="gemini-3.5-flash-lite"
   ```
2. Build and start PostgreSQL (`pgvector`), Redis, Django, Celery Worker, and Next.js:
   ```bash
   docker compose build
   docker compose up -d
   ```
3. Apply database migrations and optionally create a Django superuser (or register via the UI **Create Organization** tab):
   ```bash
   docker compose exec backend python manage.py migrate
   docker compose exec backend python manage.py createsuperuser
   ```
4. Access the application:
   - Next.js UI: `http://localhost:3100`
   - Django API & Swagger Docs: `http://localhost:8001/api/docs/`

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
- **OpenCV Preprocessing & Multimodal OCR**: Performs grey/dark scanner border cropping and Otsu deskewing, storing `border_cropped`, `crop_box`, `deskew_applied`, `skew_angle_deg`, `blur_laplacian_var`, and `ocr_confidence` in `preprocessing_diagnostics` (never mixed with validation errors), while attaching normalized images to Gemini Vision for high-accuracy decimal extraction.
- **Corrupted File & Dead-Letter Queue (`CORRUPTED_FILE` / `DEAD_LETTER`)**: Rejects malformed PDF/Image/CSV payloads cleanly into `CORRUPTED_FILE` + Dead-Letter Queue with explicit error reasons and Retry / Discard controls.
- **CSV Sheet Labeling**: Labels CSV inputs as `CSV (<filename>)` instead of generic `Sheet1`.

## Documentation & Submission Artifacts

- `docs/ARCHITECTURE_AND_ER.md` — System architecture, ER schema, design decisions, and env reference
- `docs/EVALUATION_REPORT.md` — Labeled evaluation methodology, benchmark metrics template, and test instructions
- `docs/AI_PROMPTS_AND_DISCLOSURE.md` — Versioned AI prompts and AI-assisted development disclosure
- `docs/DEPLOYMENT_GUIDE.md` — Production Docker Compose deployment guide
