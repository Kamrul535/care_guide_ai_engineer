# Evaluation Methodology & Benchmark Report

## 1. Labeled Dataset Definition (`docs/evaluation_dataset.json`)

The evaluation corpus (`n=5` labeled fixtures) validates all major document types and failure modes:
1. **Clean Digital PDF Invoice** (`eval-clean-pdf-01`): Complete header fields, line items, and valid arithmetic (`subtotal + tax = total`).
2. **Arithmetic Mismatch PDF** (`eval-math-mismatch-pdf-02`): Intentionally mismatched total (`2000 + 200 != 2500`) verifying deterministic `TOTAL_MISMATCH` and `SUBTOTAL_LINE_ITEMS_MISMATCH` separation.
3. **Missing-Field CSV Export** (`eval-missing-field-csv-03`): CSV ledger missing `customer_name` and `tax` (`null`), verifying no fabricated values.
4. **Multi-Sheet XLSX Workbook** (`eval-multisheet-xlsx-04`): Two-sheet Excel workbook (`Summary` + `LineItems`) verifying multi-sheet extraction.
5. **Corrupted Binary Payload** (`eval-corrupt-pdf-05`): Invalid PDF header/structure bytes verifying explicit `CORRUPTED_FILE` + Dead-Letter Queue isolation without crashing batch workers.

## 2. Recorded Metrics Framework

Both the CLI evaluation script (`backend/scripts/evaluate_dataset.py`) and the Django REST API (`POST /api/evaluation/run/`, displayed under **Settings & Eval → Benchmark Evaluation Report**) compute and persist real measurements in `EvaluationRun`:

| Metric | Definition |
| :--- | :--- |
| **Precision / Recall / F1** | Field-level exact match `TP / (TP + FP)` and `TP / (TP + FN)` across ground-truth invoice headers |
| **Exact Field Accuracy** | Fraction of ground-truth header fields matching extracted values within `Decimal` tolerance (`0.02`) |
| **Validation Accuracy** | Accuracy on deterministic rule classification (math mismatch & `CORRUPTED_FILE`) |
| **p50 & p95 Processing Latency (ms)** | Median and 95th percentile per-sample execution time |
| **Success Rate / Failure Rate** | Proportion of evaluation fixtures completing cleanly vs erroring unexpectedly |
| **Sample Size Limitation** | Explicit disclosure persisted in `EvaluationRun.sample_limitation_note` noting `n=5` synthetic benchmark fixtures |

## 3. Reproducing Automated Tests & Live Evaluation Metrics

Run both commands inside the Docker Compose backend container (where PostgreSQL `pgvector`, Redis, PyMuPDF, OpenCV, Tesseract, and `GEMINI_API_KEY` are live) and attach the output before final submission:

```bash
docker compose exec backend pytest -v
docker compose exec backend python scripts/evaluate_dataset.py
```

### Static Verification Completed in Build Environment
- **Backend Python Compilation**: `python3 -m py_compile` passed across Django settings, ingestion, OCR, extraction, validation, cross-verification, Celery tasks, evaluation script, and pytest suite.
- **Frontend TypeScript & Production Build**: `tsc -p frontend/tsconfig.json --noEmit` and `next build frontend` passed cleanly.
- **Test Coverage (`backend/tests/test_pipeline.py`)**: Covers magic-byte/EOF rejection, PNG validation, multi-page PDF batch extraction, semicolon CSV sniffing & `CSV (<filename>)` labeling, multi-sheet XLSX parsing, OpenCV border crop + Otsu deskew diagnostics, Pydantic null-field & schema-default validation, mocked AI retry exhaustion, `SUBTOTAL_LINE_ITEMS_MISMATCH` vs `TOTAL_MISMATCH`, `CROSS_DOCUMENT_MISMATCH`, `DUPLICATE_INVOICE_IN_LEDGER` vs `DUPLICATE_INVOICE_CROSS_FILE`, full DRF API integration (`register`, `upload`, `CORRUPTED_FILE` → `DEAD_LETTER`, `retry`/`discard`, `correct`, `approve`, `search`, `audit-logs`, `evaluation/run`), and cross-organization isolation (`404`).
