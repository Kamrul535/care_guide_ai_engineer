# DocLedger AI — AI-Powered Document Intelligence System

Production-oriented financial document processing, OCR, AI extraction, deterministic Decimal validation, PDF-to-PDF and PDF-to-Excel cross-verification, and hybrid keyword + semantic search platform.

## Repository Overview

This repository provides two aligned implementations:
1. **Production Target Stack (`backend/` + `frontend/` + `docker-compose*.yml`)**:
   - **Backend (`backend/`)**: Modular monolithic Django 5 + Django REST Framework + SimpleJWT + `drf-spectacular` OpenAPI + Celery + Redis + PostgreSQL with `pgvector` + PyMuPDF / pdfplumber / OpenCV / Tesseract OCR / Pandas / OpenPyXL / xlrd + Pydantic + Google Gemini API.
   - **Frontend (`frontend/`)**: Next.js 15 App Router + TypeScript + Tailwind CSS + TanStack Query + React Hook Form + Zod + Axios + Lucide React.
2. **Live Sandbox Preview Runtime (`server.ts` + `src/`)**:
   - Runs directly in Node.js 22 (`port 3000`) with Express, `node:sqlite`, `pdfjs-dist`, SheetJS (`xlsx`), Jimp + `utif2`, `@google/genai`, and React 19 so every workflow is immediately interactive in preview environments without Python/Docker daemons.

---

## Quick Start — Docker Compose (Django + Next.js + PostgreSQL/pgvector + Celery)

1. Copy `.env.example` to `.env` and populate `GEMINI_API_KEY`, `DJANGO_SECRET_KEY`, and `POSTGRES_PASSWORD`:
   ```bash
   cp .env.example .env
   ```
2. Build and start development services:
   ```bash
   docker compose build
   docker compose up -d
   ```
3. Run database migrations and create an admin superuser:
   ```bash
   docker compose exec backend python manage.py migrate
   docker compose exec backend python manage.py createsuperuser
   ```
4. View logs or stop containers (persistent volumes preserve PostgreSQL & uploaded media):
   ```bash
   docker compose logs -f
   docker compose down
   ```

### Development vs Production Compose (`docker-compose.yml` vs `docker-compose.prod.yml`)
- **`docker-compose.yml` (Development)**: Uses Django `runserver`, Next.js `dev`, mounts source folders for hot edits, sets `DJANGO_SETTINGS_MODULE=config.settings.dev` (`DEBUG=True`), and exposes ports `5432`, `6379`, `8000`, `3000` directly.
- **`docker-compose.prod.yml` (Production)**: Uses multi-stage Next.js `standalone` build, Gunicorn WSGI workers (`config.settings.prod`, `DEBUG=False`), Nginx reverse proxy on ports `80`/`443` with TLS certificate mounts, persistent production volumes, health checks, and `restart: unless-stopped`.

---

## Quick Start — Live Node.js Preview

```bash
npm install
npm run dev
```
Run the automated Node pipeline & API tests:
```bash
npm test
```

## Running Django Automated Tests & Evaluation

```bash
docker compose exec backend pytest -v
docker compose exec backend python scripts/evaluate_dataset.py
```

---

## Key Architectural Decisions

- **Modular Monolith**: Separating `ingestion`, `ocr`, `spreadsheets`, `extraction`, `validation`, `cross_verification`, `search`, `processing`, and `audit` prevents circular imports and allows unit testing every stage independently.
- **Page-Density PDF Routing & Chunking**: Digital PDFs extract text natively in configurable batches (`PDF_PAGE_BATCH_SIZE=20`) to support ~1,000-page files without OOM; only low-text/scanned pages invoke image preprocessing + OCR.
- **Deterministic Decimal Financial Engine**: AI extraction handles unstructured text; arithmetic (`Line Total = Qty * Unit Price`, `Subtotal = Sum(Lines)`, `Total = Subtotal + Tax - Discount + Charges`) and duplicate checks run deterministically in integer-cents / `Decimal` code.
- **Zero-Hallucination & Prompt-Injection Isolation**: Extracted text is fenced inside `<UNTRUSTED_DOCUMENT_CONTENT>` tags; missing/illegible values return `null` and populate `missing_fields` / `uncertain_fields`.
