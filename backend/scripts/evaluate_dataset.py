"""
Reproducible labeled evaluation runner for the Django pipeline.
Measures actual precision, recall, F1, exact field accuracy, validation detection accuracy,
p50/p95 latency (ms), success rate, failure rate, and explicit sample size limitation.
Never invents accuracy numbers when not executed.
"""
import json
import os
from pathlib import Path
import sys
import time


def percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = (len(ordered) - 1) * pct
    lo = int(idx)
    hi = min(len(ordered) - 1, lo + 1)
    frac = idx - lo
    return round(ordered[lo] + (ordered[hi] - ordered[lo]) * frac, 2)


def main():
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.dev")
    import django

    django.setup()
    from apps.extraction.services import GeminiExtractionProvider
    from apps.ingestion.services import CorruptedFileError, FileValidationService

    candidates = [
        Path(__file__).resolve().parent.parent.parent / "docs" / "evaluation_dataset.json",
        Path(__file__).resolve().parent.parent / "data" / "evaluation_dataset.json",
    ]
    dataset_path = next((p for p in candidates if p.exists()), None)
    if not dataset_path:
        print("Labeled dataset not found in:", [str(p) for p in candidates])
        return

    samples = json.loads(dataset_path.read_text(encoding="utf-8"))
    provider = GeminiExtractionProvider()
    latencies: list[float] = []
    results = []
    tp = fp = fn = total_fields = exact_fields = val_total = val_correct = succeeded = failed = 0

    for sample in samples:
        t0 = time.monotonic()
        if sample.get("corrupt"):
            try:
                FileValidationService.validate_extension_and_magic(sample["filename"], b"CORRUPT")
                lat_ms = round((time.monotonic() - t0) * 1000, 2)
                latencies.append(lat_ms)
                failed += 1
                results.append({"id": sample["id"], "status": "failed", "latency_ms": lat_ms, "error": "Corrupt payload accepted"})
            except CorruptedFileError as exc:
                lat_ms = round((time.monotonic() - t0) * 1000, 2)
                latencies.append(lat_ms)
                succeeded += 1
                val_total += 1
                val_correct += 1
                results.append({"id": sample["id"], "status": "ok", "latency_ms": lat_ms, "detected_error": str(exc)})
            continue

        try:
            out = provider.extract_invoice(sample["raw_text"], sample["filename"])
            payload = out["payload"].model_dump(mode="json")
            lat_ms = round((time.monotonic() - t0) * 1000, 2)
            latencies.append(lat_ms)
            gt = sample.get("ground_truth", {})
            for k, expected in gt.items():
                total_fields += 1
                actual = payload.get(k)
                matched = False
                if expected is None and actual is None:
                    matched = True
                elif isinstance(expected, (int, float)) and actual is not None:
                    try:
                        matched = abs(float(actual) - float(expected)) <= 0.02
                    except (TypeError, ValueError):
                        matched = False
                elif actual is not None and str(actual).strip().lower() == str(expected).strip().lower():
                    matched = True
                if matched:
                    exact_fields += 1
                    tp += 1
                else:
                    if actual is not None:
                        fp += 1
                    fn += 1

            val_total += 1
            sub_raw = payload.get("subtotal")
            tax_raw = payload.get("tax")
            tot_raw = payload.get("total")
            disc_raw = payload.get("discount") or 0
            chg_raw = payload.get("additional_charges") or 0
            sub_v = float(sub_raw or 0)
            tax_v = float(tax_raw or 0)
            tot_v = float(tot_raw or 0)
            has_math_mismatch = (
                sub_raw is not None
                and tot_raw is not None
                and abs((sub_v + tax_v - float(disc_raw) + float(chg_raw)) - tot_v) > 0.02
            )
            has_negative = any(
                v is not None and float(v) < 0 for v in (sub_raw, tax_raw, tot_raw)
            )
            required_keys = (
                "invoice_number",
                "invoice_date",
                "supplier_name",
                "customer_name",
                "currency",
                "subtotal",
                "tax",
                "total",
            )
            has_missing = any(payload.get(k) in (None, "") for k in required_keys)
            predicted_flag = has_math_mismatch or has_negative or has_missing
            expected_flag = bool(sample.get("expected_validation_flag", "mismatch" in sample["id"]))
            if predicted_flag == expected_flag:
                val_correct += 1

            succeeded += 1
            results.append({"id": sample["id"], "status": "ok", "latency_ms": lat_ms})
        except Exception as exc:
            lat_ms = round((time.monotonic() - t0) * 1000, 2)
            latencies.append(lat_ms)
            failed += 1
            results.append({"id": sample["id"], "status": "failed", "latency_ms": lat_ms, "error": str(exc)})

    precision = round(tp / max(1, tp + fp), 4)
    recall = round(tp / max(1, tp + fn), 4)
    f1 = round((2 * precision * recall) / max(1e-9, precision + recall), 4) if (precision + recall) > 0 else 0.0
    n = len(samples)
    report = {
        "sample_count": n,
        "precision": precision,
        "recall": recall,
        "f1_score": f1,
        "exact_field_accuracy": round(exact_fields / max(1, total_fields), 4),
        "validation_accuracy": round(val_correct / max(1, val_total), 4),
        "p50_processing_ms": percentile(latencies, 0.50),
        "p95_processing_ms": percentile(latencies, 0.95),
        "avg_processing_ms": round(sum(latencies) / max(1, len(latencies)), 2),
        "success_rate": round(succeeded / max(1, n), 4),
        "failure_rate": round(failed / max(1, n), 4),
        "sample_limitation_note": f"Evaluated on n={n} benchmark fixture(s); statistical precision is bounded by sample size.",
        "results": results,
    }
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
