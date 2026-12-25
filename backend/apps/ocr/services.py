from dataclasses import dataclass
from typing import List, Tuple
import cv2
import fitz
import numpy as np
import pytesseract
from PIL import Image


@dataclass
class OCRResult:
    text: str
    confidence: float
    quality_notes: List[str]


class ImagePreprocessingService:
    @staticmethod
    def preprocess_image_array(img: np.ndarray) -> Tuple[np.ndarray, List[str]]:
        notes: List[str] = []
        h, w = img.shape[:2]
        if w < 600 or h < 600:
            notes.append(f"Low resolution ({w}x{h}px); 2x bicubic upscaling applied.")
            img = cv2.resize(img, None, fx=2.0, fy=2.0, interpolation=cv2.INTER_CUBIC)

        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if len(img.shape) == 3 else img

        # Assess blur variance via Laplacian
        lap_var = cv2.Laplacian(gray, cv2.CV_64F).var()
        if lap_var < 60.0:
            notes.append(f"Possible image blur detected (sharpness variance={lap_var:.1f}).")

        denoised = cv2.bilateralFilter(gray, 5, 50, 50)
        clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
        enhanced = clahe.apply(denoised)

        # Deskew small rotational skew
        coords = np.column_stack(np.where(enhanced < 200))
        if len(coords) > 100:
            angle = cv2.minAreaRect(coords)[-1]
            if angle < -45:
                angle = -(90 + angle)
            else:
                angle = -angle
            if 0.5 < abs(angle) < 15.0:
                (eh, ew) = enhanced.shape[:2]
                center = (ew // 2, eh // 2)
                matrix = cv2.getRotationMatrix2D(center, angle, 1.0)
                enhanced = cv2.warpAffine(
                    enhanced, matrix, (ew, eh), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE
                )
                notes.append(f"Deskewed image by {angle:.2f} degrees.")

        return enhanced, notes


class OCRService:
    @staticmethod
    def ocr_image_file(file_path: str) -> OCRResult:
        pil_img = Image.open(file_path)
        arr = cv2.cvtColor(np.array(pil_img.convert("RGB")), cv2.COLOR_RGB2BGR)
        processed, notes = ImagePreprocessingService.preprocess_image_array(arr)
        return OCRService._run_tesseract(processed, notes)

    @staticmethod
    def ocr_pdf_page(file_path: str, page_number: int, dpi: int = 250) -> OCRResult:
        with fitz.open(file_path) as doc:
            page = doc[page_number - 1]
            pix = page.get_pixmap(dpi=dpi)
            arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.h, pix.w, pix.n)
            if pix.n == 4:
                arr = cv2.cvtColor(arr, cv2.COLOR_RGBA2BGR)
            elif pix.n == 3:
                arr = cv2.cvtColor(arr, cv2.COLOR_RGB2BGR)
        processed, notes = ImagePreprocessingService.preprocess_image_array(arr)
        return OCRService._run_tesseract(processed, notes)

    @staticmethod
    def _run_tesseract(gray_img: np.ndarray, notes: List[str]) -> OCRResult:
        data = pytesseract.image_to_data(gray_img, output_type=pytesseract.Output.DICT)
        words = [w for w in data.get("text", []) if w and w.strip()]
        confs = [float(c) for c, w in zip(data.get("conf", []), data.get("text", [])) if w and w.strip() and float(c) >= 0]
        avg_conf = round((sum(confs) / len(confs)) / 100.0, 3) if confs else 0.0
        text = pytesseract.image_to_string(gray_img).strip()
        if avg_conf < 0.7:
            notes.append(f"Low OCR word confidence ({avg_conf * 100:.1f}%); flagged for manual verification.")
        return OCRResult(text=text, confidence=avg_conf, quality_notes=notes)
