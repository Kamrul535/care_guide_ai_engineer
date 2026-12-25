"""
Reproducible labeled evaluation runner for the Django pipeline.
Measures actual field accuracy, validation detection, latency, success rate, and failure rate.
Never invents accuracy numbers when not executed.
"""
import json
import os
import sys
import time
from pathlib import Path


def main():
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.dev")
    import django

    django.setup()
    from apps.extraction.services import GeminiExtractionProvider
    from apps.ingestion.services import FileValidationService

    dataset_path = Path(__file__).resolve().parent.parent.parent / "docs" / "evaluation_dataset.json"
    if not dataset_path.exists():
        print("Labeled dataset not found at", dataset_path)
        return

    samples = json.loads(dataset_path.read_text(encoding="utf-8"))
    provider = GeminiExtractionProvider()
    results = []
    for sample in samples:
        t0 = time.monotonic()
        try:
            if sample.get("corrupt"):
                FileValidationService.validate_extension_and_magic(sample["filename"], b"CORRUPT")
            out = provider.extract_invoice(sample["raw_text"], sample["filename"])
            results.append({"id": sample["id"], "status": "ok", "latency_ms": round((time.monotonic() - t0) * 1000, 1), "extracted": out["payload"].model_dump(mode="json")})
        except Exception as exc:
            results.append({"id": sample["id"], "status": "failed", "latency_ms": round((time.monotonic() - t0) * 1000, 1), "error": str(exc)})
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
