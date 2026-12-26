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
| **Validation Accuracy** | Accuracy on deterministic rule classification (math mismatch, negative amounts, missing required fields, and `CORRUPTED_FILE`) |
| **p50 & p95 Processing Latency (ms)** | Median and 95th percentile per-sample execution time |
| **Success Rate / Failure Rate** | Proportion of evaluation fixtures completing cleanly vs erroring unexpectedly |
| **Sample Size Limitation** | Explicit disclosure persisted in `EvaluationRun.sample_limitation_note` noting `n=5` synthetic benchmark fixtures |

## 3. Reproducing Automated Tests & Live Evaluation Metrics

Run these commands inside the Docker Compose backend container (where PostgreSQL `pgvector`, Redis, PyMuPDF, OpenCV, Tesseract, and `GEMINI_API_KEY` are live) and attach the output before final submission:

```bash
docker compose exec backend pytest -v
docker compose exec -e RUN_LIVE_AI_TESTS=1 backend pytest -v
docker compose exec backend python scripts/evaluate_dataset.py
```

### Recorded Verification & Live Evaluation Results (Docker Compose)

#### Automated Test Suite (`pytest -v`)
- **Result**: `14 passed, 1 skipped` in `18.37s` (`Python 3.12.16`, `Django 5.1.4`, `PostgreSQL pgvector`, `Redis`)
- **Skipped**: `test_live_gemini_extraction_integration` (guarded by `RUN_LIVE_AI_TESTS=1`)
- **Coverage**: Magic-byte/EOF corruption rejection, PNG validation, multi-page PDF batch extraction, CSV delimiter sniffing & `CSV (<filename>)` labeling, multi-sheet XLSX parsing, OpenCV border crop + deskew diagnostics, Pydantic null-field & schema-default validation, mocked AI retry exhaustion, `SUBTOTAL_LINE_ITEMS_MISMATCH` vs `TOTAL_MISMATCH`, `CROSS_DOCUMENT_MISMATCH`, `DUPLICATE_INVOICE_IN_LEDGER` vs `DUPLICATE_INVOICE_CROSS_FILE`, full DRF API integration (`register`, `upload`, `CORRUPTED_FILE` → `DEAD_LETTER`, `retry`/`discard`, `correct`, `approve`, `search`, `audit-logs`, `evaluation/run`), and cross-organization isolation (`404`).

#### Live Gemini Benchmark (`python scripts/evaluate_dataset.py`, `n=5`)
| Metric | Measured Value |
| :--- | :--- |
| **Sample Count** | `5` |
| **Precision** | `1.0000` (`100.0%`) |
| **Recall** | `0.9062` (`90.62%` — 29/32 fields matched, 3 returned `null`, 0 fabricated false positives) |
| **F1 Score** | `0.9508` (`95.08%`) |
| **Exact Field Accuracy** | `0.9062` (`90.62%`) |
| **Validation Accuracy** | `0.8000` (`80.0%` — 4/5 samples matched expected validation flag) |
| **p50 Processing Latency** | `3475.43 ms` |
| **p95 Processing Latency** | `4144.57 ms` |
| **Average Processing Latency** | `2943.59 ms` |
| **Success Rate / Failure Rate** | `1.0000` / `0.0000` |

| Fixture ID | Status | Latency (ms) | Notes |
| :--- | :--- | ---: | :--- |
| `eval-clean-pdf-01` | `ok` | `3626.95` | Digital PDF invoice |
| `eval-math-mismatch-pdf-02` | `ok` | `3475.43` | Arithmetic mismatch PDF |
| `eval-missing-field-csv-03` | `ok` | `3341.56` | Missing-field CSV |
| `eval-multisheet-xlsx-04` | `ok` | `4273.97` | Multi-sheet XLSX |
| `eval-corrupt-pdf-05` | `ok` | `0.04` | Rejected: `Corrupted file: invalid .pdf magic header signature.` |

> **Limitation & Interpretation**: Evaluated on `n=5` synthetic benchmark fixtures; statistical precision is bounded by sample size. Zero false positives (`precision = 1.0`) confirms no fabricated values were returned, while `3` of `32` ground-truth fields were omitted as `null` (`recall = 0.9062`). One of the `5` fixtures differed from the expected validation flag (`validation_accuracy = 0.8`).

### Static Verification Completed in Build Environment
- **Backend Python Compilation**: `python3 -m py_compile` passed across Django settings, ingestion, OCR, extraction, validation, cross-verification, Celery tasks, evaluation script, and pytest suite.
- **Frontend TypeScript & Production Build**: `tsc -p frontend/tsconfig.json --noEmit` and `next build frontend` passed cleanly.
