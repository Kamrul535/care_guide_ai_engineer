import hashlib
import os
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional
import fitz  # PyMuPDF

ALLOWED_EXTENSIONS = {".pdf", ".jpg", ".jpeg", ".png", ".tif", ".tiff", ".xlsx", ".xls", ".csv"}

MAGIC_SIGNATURES = {
    ".pdf": (b"%PDF-",),
    ".png": (b"\x89PNG\r\n\x1a\n",),
    ".jpg": (b"\xff\xd8\xff",),
    ".jpeg": (b"\xff\xd8\xff",),
    ".tif": (b"II*\x00", b"MM\x00*"),
    ".tiff": (b"II*\x00", b"MM\x00*"),
    ".xlsx": (b"PK\x03\x04", b"PK\x05\x06"),
    ".xls": (b"\xd0\xcf\x11\xe0", b"<?xml", b"<html"),
}


class CorruptedFileError(ValueError):
    """Permanent structural corruption error (routed directly to CORRUPTED_FILE + Dead-Letter Queue)."""


@dataclass
class PageExtraction:
    page_number: int
    is_scanned: bool
    text: str
    ocr_used: bool = False
    ocr_confidence: Optional[float] = None
    quality_notes: Optional[List[str]] = None
    preprocessing_diagnostics: Dict[str, Any] = field(default_factory=dict)


class FileValidationService:
    @staticmethod
    def validate_extension_and_magic(filename: str, content_bytes: bytes, max_mb: int = 50) -> str:
        ext = os.path.splitext(filename)[1].lower()
        if ext not in ALLOWED_EXTENSIONS:
            raise ValueError(f"Unsupported extension '{ext}'.")
        if len(content_bytes) == 0:
            raise CorruptedFileError("Corrupted file: empty payload (0 bytes).")
        if len(content_bytes) > max_mb * 1024 * 1024:
            raise ValueError(f"File exceeds maximum size limit of {max_mb} MB.")

        if ext == ".csv":
            if b"\x00" in content_bytes[:4096]:
                raise CorruptedFileError("Corrupted CSV: binary null bytes detected.")
            return "spreadsheet"

        sigs = MAGIC_SIGNATURES.get(ext, ())
        header = content_bytes[:2048]
        if sigs and not any(header.lstrip().startswith(sig) or (ext == ".pdf" and sig in header) for sig in sigs):
            raise CorruptedFileError(f"Corrupted file: invalid {ext} magic header signature.")

        if ext == ".pdf":
            if b"%%EOF" not in content_bytes[-4096:] and b"endobj" not in content_bytes:
                raise CorruptedFileError("Corrupted PDF: missing PDF EOF / object trailer structure.")
            return "pdf"
        if ext in {".jpg", ".jpeg", ".png", ".tif", ".tiff"}:
            return "image"
        return "spreadsheet"

    @staticmethod
    def compute_sha256(content_bytes: bytes) -> str:
        return hashlib.sha256(content_bytes).hexdigest()


class PDFExtractionService:
    """Extracts digital PDF text in configurable page batches to bound memory on ~1,000-page PDFs."""

    @staticmethod
    def extract_pdf(
        file_path: str,
        batch_size: int = 20,
        progress_cb: Optional[Callable[[int], None]] = None,
    ) -> List[PageExtraction]:
        results: List[PageExtraction] = []
        try:
            doc_ctx = fitz.open(file_path)
        except Exception as exc:
            raise CorruptedFileError(f"Corrupted PDF structure: cannot open file ({exc}).") from exc

        with doc_ctx as doc:
            total_pages = len(doc)
            if total_pages == 0:
                raise CorruptedFileError("Corrupted PDF structure: 0 pages found.")

            for start in range(0, total_pages, batch_size):
                end = min(total_pages, start + batch_size)
                for page_idx in range(start, end):
                    page = doc[page_idx]
                    text = (page.get_text("text") or "").strip()
                    is_scanned = len(text) < 25
                    results.append(
                        PageExtraction(
                            page_number=page_idx + 1,
                            is_scanned=is_scanned,
                            text=text,
                            quality_notes=[],
                            preprocessing_diagnostics={"extraction_mode": "ocr_pending" if is_scanned else "pymupdf_native"},
                        )
                    )
                if progress_cb:
                    progress_cb(min(45, 10 + int((end / total_pages) * 35)))
        return results
