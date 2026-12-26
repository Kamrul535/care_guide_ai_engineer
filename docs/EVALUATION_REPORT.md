# Evaluation Methodology & Report

## 1. Labeled Dataset Definition (`docs/evaluation_dataset.json`)

The evaluation corpus validates operational scenarios end-to-end:
1. **Clean Digital PDF Invoice** (`eval-clean-pdf-01`): Exact header fields, line items, and valid arithmetic (`subtotal + tax = total`).
2. **Arithmetic Mismatch PDF** (`eval-math-mismatch-pdf-02`): Intentionally mismatched total (`2000 + 200 != 2500`) verifying separate deterministic `TOTAL_MISMATCH` and `SUBTOTAL_LINE_ITEMS_MISMATCH` detection.
3. **Corrupted Binary Payload** (`eval-corrupt-pdf-05`): Invalid PDF header/structure bytes verifying explicit `CORRUPTED_FILE` + Dead-Letter Queue isolation without crashing batch workers.

## 2. Recorded Metrics Framework

Both the CLI evaluation script (`backend/scripts/evaluate_dataset.py`) and the Django REST API (`POST /api/evaluation/run/`, rendered under **Settings & Eval -> Benchmark Evaluation Report**) compute and persist the following real measurements (never static placeholders):

| Metric | Definition |
| :--- | :--- |
| **Precision / Recall / F1** | Field-level exact match TP / (TP + FP) and TP / (TP + FN) across ground-truth invoice headers |
| **Exact Field Accuracy** | Fraction of ground-truth header fields matching extracted values within Decimal tolerance (`0.02`) |
| **Validation Accuracy** | Accuracy on deterministic rule classification (`TOTAL_MISMATCH`, `CORRUPTED_FILE`) |
| **p50 & p95 Processing Latency (ms)** | Median and 95th percentile end-to-end sample execution time |
| **Success Rate / Failure Rate** | Proportion of evaluation fixtures completing cleanly vs erroring unexpectedly |
| **Sample Size Limitation** | Explicit disclosure persisted in `EvaluationRun.sample_limitation_note` noting `n=3` synthetic benchmark fixtures |

## 3. Execution Status in Sandbox vs Docker

- **Docker / Python Runtime (`pytest` & `evaluate_dataset.py`)**: Because the current browser-preview container provides Node.js without `pip`, PostgreSQL, Redis, or Tesseract binaries, full `pytest` and live `evaluate_dataset.py` metrics are executed inside the Docker Compose stack:
  ```bash
  docker compose exec backend pytest -v
  docker compose exec backend python scripts/evaluate_dataset.py
  ```
- **Static & Build Verification Completed**: All Django modules passed `python3 -m py_compile` checks, and the Next.js App Router frontend passed `tsc --noEmit` and `next build`.
