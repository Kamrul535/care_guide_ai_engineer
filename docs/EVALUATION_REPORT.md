# Evaluation Methodology & Actual Measured Report

> **Strict Honesty Policy**: Every number in this report is directly measured from execution in this workspace. Metrics that require an external API key or Docker runtime not present in this environment are explicitly marked **NOT RUN** rather than fabricated.

---

## 1. Labeled Dataset Definition (`docs/evaluation_dataset.json`)

The evaluation corpus validates five distinct operational categories (aligned between `docs/evaluation_dataset.json` and `server/services/evaluator.ts`):
1. **Clean Digital PDF Invoice** (`eval-clean-pdf-01`): Exact header fields, line items, and valid arithmetic (`subtotal + tax = total`).
2. **Arithmetic Mismatch PDF** (`eval-math-mismatch-pdf-02`): Intentionally mismatched total (`2000 + 200 != 2500`) to test deterministic `TOTAL_FORMULA_MISMATCH` detection.
3. **Missing-Field CSV** (`eval-missing-field-csv-03`): CSV missing `customer_name` and `tax` to test `null` preservation (anti-hallucination) and `MISSING_REQUIRED_FIELD` flagging.
4. **Multi-Sheet XLSX Workbook** (`eval-multisheet-xlsx-04`): Invoice summary in `Summary` sheet and line items in `LineItems` sheet.
5. **Corrupted Binary Payload** (`eval-corrupt-pdf-05`): Invalid header bytes to verify graceful failure isolation without crashing batch workers.

---

## 2. Actual Automated Test Results (`npm test` — Node.js v22.24.0)

**Executed**: `2026-12-25` (`tsx --test tests/live_pipeline.test.ts`)
**Summary**: `14 tests`, **`14 passed`**, **`0 failed`**, **`0 skipped`** (`duration_ms: 6471.43 ms`).

| # | Test Case | Status | Duration |
| :-- | :--- | :--- | --: |
| 1 | Digital PDF extraction parses real PDF buffer and preserves page numbers | PASS | 975.62 ms |
| 2 | Corrupted PDF, PNG, and binary CSV rejected via magic-byte validation | PASS | 0.90 ms |
| 3 | Image preprocessing & OCR pipeline handles low-resolution PNG scans | PASS | 355.74 ms |
| 4 | Multi-sheet XLSX and semicolon-delimited CSV parse all sheets and rows | PASS | 27.31 ms |
| 5 | Deterministic Decimal validation catches math mismatch, missing fields, and duplicates | PASS | 1.51 ms |
| 6 | PDF-to-PDF and PDF-to-Excel cross-verification detect matching and conflicting amounts | PASS | 3.98 ms |
| 7 | Organization isolation & JWT auth prevent cross-tenant document access | PASS | 49.70 ms |
| 8 | Multi-invoice CSV/XLSX ledger preserves ISO dates and catches internal duplicates & missing fields | PASS | 2.75 ms |
| 9 | Multi-page PDF chunking (25 pages across batch size 20) preserves all page texts | PASS | 32.15 ms |
| 10 | Real repository sample files (PDF, CSV, JPEG, PNG, TIFF, corrupted PDF) parse or reject cleanly | PASS | 1333.87 ms |
| 11 | AI extraction schema preserves nulls and confidence calibration penalizes uncertainty | PASS | 3.15 ms |
| 12 | Live Gemini benchmark fails fast instead of recording fake 0% results when API key is missing | PASS | 0.89 ms |
| 13 | Deterministic validation flags negative amounts, line item mismatch, and subtotal mismatch | PASS | 0.58 ms |
| 14 | End-to-end REST API endpoints: auth, multi-upload, async job, correction, review, search, verification, org isolation | PASS | 543.25 ms |

*Note*: Tests 3, 10, and 14 use a deterministic mock `BaseExtractionProvider` for offline reliability so CI does not depend on external API quotas. Live Gemini behavior is tracked separately in Section 4.

---

## 3. Real Attached Fixture Verification (`public/assets/aistudio/`)

Verified directly via `processDocumentBuffer` on `2026-12-25` (OCR callback stubbed for preprocessing verification because `GEMINI_API_KEY` is unset):

| File | Result | Details |
| :--- | :--- | :--- |
| `test_docs_01_digital_invoice_valid_238e1ba3.pdf` | OK | Digital PDF, 2 pages, `ocrUsed: false`, 564 chars extracted (`INV-2026-1001`, TechSupply Ltd., `$450.00 + $45.00 = $495.00`) |
| `test_docs_02_digital_invoice_math_error_67d3a46c.pdf` | OK | Digital PDF, 1 page, `ocrUsed: false`, 342 chars extracted (`INV-2026-1002`, Global Fabrics Inc., lines `$800 + $100 = $900` vs subtotal `$950.00`) |
| `test_docs_07_invoices_export_1c8e8822.csv` | OK | Spreadsheet, 1 sheet, 5 rows, 1,192 chars formatted |
| `test_docs_08_corrupted_file_b8026089.pdf` | REJECTED (Expected) | Rejected by `pdfjs-dist` with `Invalid PDF structure.` |
| `Code_Generated_Image_29ade102.jpeg` | OK | Image decoded & preprocessed with Jimp (`grayscale + normalize + contrast`) |
| `Code_Generated_Image_69ca8e34.png` | OK | Image decoded & preprocessed with Jimp (`grayscale + normalize + contrast`) |
| `Code_Generated_Image_327b5ac7.tiff` | OK | 2.4 MB TIFF decoded via `utif2` & preprocessed with Jimp |

---

## 4. Live External Services Status (Not Fabricated)

- **Live Gemini AI Extraction & Embedding Benchmark (`Settings & Eval -> Run Live Evaluation`)**: **NOT RUN** in this environment because `GEMINI_API_KEY` is unset. `runBenchmarkEvaluation()` now fails fast with HTTP `503` instead of recording misleading `0%` accuracy / `100%` failure rows. Once `GEMINI_API_KEY` is set in **Settings > Secrets**, clicking **Run Live Evaluation** executes the live `processDocumentBuffer` + `GeminiExtractionProvider` + `validateInvoiceDeterministically` pipeline and persists real measured `field_accuracy`, `invoice_accuracy`, `validation_accuracy`, `avg_processing_ms`, `success_rate`, and `failure_rate` into `evaluation_runs`.
- **Django + Celery + PostgreSQL/pgvector + Tesseract Stack (`backend/tests/test_pipeline.py`, `backend/scripts/evaluate_dataset.py`)**: **NOT RUN** in this Node.js container because Docker, Python `pip` packages, PostgreSQL, Redis, and Tesseract OCR binaries are not installed here. In a Docker host, execute:
  ```bash
  docker compose up -d
  docker compose exec backend pytest -v
  docker compose exec backend python scripts/evaluate_dataset.py
  ```

---

## 5. Assignment Requirements Status Checklist (Tasks 1–7 & Deliverables 1–9)

| Requirement | Status | Evidence |
| :--- | :--- | :--- |
| Task 1 — Multi-format ingestion, OCR, multi-page PDF chunking, spreadsheets, corrupt handling | Implemented & Verified (parsing/preprocessing/corrupt rejection); Live OCR requires `GEMINI_API_KEY` | `server/services/documentProcessor.ts`, tests #1–4, #9–10 |
| Task 2 — Structured AI extraction JSON, anti-hallucination nulls, prompt-injection fencing | Implemented & Schema-Verified; Live LLM call requires `GEMINI_API_KEY` | `server/services/aiExtractor.ts` (`invoice-extraction-v2.2`), test #11 |
| Task 3 — Deterministic validation (missing fields, numeric errors, duplicates, math formulas) | Implemented & Verified | `server/services/validationEngine.ts`, tests #5, #8, #13 |
| Task 4 — REST APIs + async background queue + manual correction + reprocessing | Implemented & End-to-End Verified | `server.ts`, `server/services/jobQueue.ts`, test #14 |
| Task 5 — Database schema, keyword filtering, semantic vector search | Implemented & Verified (keyword SQL + cosine similarity vector store; live embeddings require `GEMINI_API_KEY`) | `server/db.ts`, `server/services/searchService.ts`, test #14 |
| Task 6 — React (live) & Next.js (reference) frontend workbench | Implemented & Compiled | `src/`, `frontend/` |
| Task 7 — Automated tests & evaluation dataset/report | 14/14 Node tests passing; live AI evaluation awaits `GEMINI_API_KEY` | `tests/live_pipeline.test.ts`, `docs/evaluation_dataset.json`, `docs/EVALUATION_REPORT.md` |
| Deliverable #8 — Recorded walkthrough video | Manual step for user | Checklist below |
| Deliverable #9 — AI prompts & disclosure | Complete & synced to code | `docs/AI_PROMPTS_AND_DISCLOSURE.md` |

## 6. Recorded Walkthrough Checklist (Deliverable #8)

1. Register / Sign in via JWT Auth (or Demo Workspace `demo@docledger.local`).
2. Multi-file drag-and-drop upload (PDF + scanned JPG/PNG/TIFF + multi-sheet XLSX/CSV + corrupted file).
3. Inspect real-time stage transitions on Processing Jobs monitor.
4. Open Document Details: review side-by-side preview, OCR notes, line items, and validation errors.
5. Apply manual correction -> verify recalculation and audit log entry -> approve record.
6. Run PDF-to-PDF and PDF-to-Excel cross-verification with custom column mapping.
7. Run Keyword Filter and Semantic Search queries.
8. Configure `GEMINI_API_KEY`, run Live Evaluation Benchmark, and inspect real measured metrics.
