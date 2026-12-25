# Evaluation Methodology & Report

## 1. Labeled Dataset Definition (`docs/evaluation_dataset.json`)

The evaluation corpus validates five distinct operational categories:
1. **Clean Digital PDF Invoice** (`eval-clean-pdf-01`): Exact header fields, line items, and valid arithmetic (`subtotal + tax = total`).
2. **Arithmetic Mismatch PDF** (`eval-math-mismatch-pdf-02`): Intentionally mismatched total (`2000 + 200 != 2500`) to test deterministic `TOTAL_FORMULA_MISMATCH` detection.
3. **Missing-Field CSV** (`eval-missing-field-csv-03`): Semicolon/comma CSV missing `customer_name` and `tax` to test `null` preservation (anti-hallucination) and `MISSING_REQUIRED_FIELD` flagging.
4. **Multi-Sheet XLSX Workbook** (`eval-multisheet-xlsx-04`): Invoice summary in `Summary` sheet and line items in `LineItems` sheet.
5. **Corrupted Binary Payload** (`eval-corrupt-pdf-05`): Invalid header bytes to verify graceful failure isolation without crashing batch workers.

## 2. Measured Results Status

- **Django + Tesseract Stack (`backend/scripts/evaluate_dataset.py`)**: *Not yet executed* in this Node.js container because Python `pip`/PostgreSQL/Tesseract run inside the target Docker environment. Run `docker compose exec backend python scripts/evaluate_dataset.py` after `docker compose up -d` to record Django-side metrics.
- **Live Workspace Runner (`Settings & Eval -> Run Live Evaluation`)**: Executes the real `processDocumentBuffer` + `GeminiExtractionProvider` + `validateInvoiceDeterministically` pipeline in real time and records measured `field_accuracy`, `invoice_accuracy`, `validation_accuracy`, `avg_processing_ms`, `success_rate`, and `failure_rate` directly into the `evaluation_runs` table—never inventing static percentages.

## 3. Recorded Walkthrough Checklist (Deliverable #8)

1. Register / Sign in via JWT Auth (`/login`).
2. Multi-file drag-and-drop upload (PDF + scanned PNG/TIFF + multi-sheet XLSX/CSV + corrupted file).
3. Inspect real-time stage transitions on Processing Jobs monitor.
4. Open Document Details: review side-by-side preview, OCR notes, line items, and validation errors.
5. Apply manual correction -> verify recalculation and audit log entry -> approve record.
6. Run PDF-to-PDF and PDF-to-Excel cross-verification with custom column mapping.
7. Run Keyword Filter and Semantic Search queries.
8. Run Live Evaluation Benchmark and inspect automated test results.
