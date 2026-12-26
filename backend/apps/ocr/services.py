from dataclasses import dataclass, field
from typing import Any, Dict, List, Tuple
import cv2
import fitz
import numpy as np
import pytesseract
from PIL import Image


@dataclass
class OCRResult:
    text: str
    confidence: float
    quality_notes: List[str] = field(default_factory=list)
    preprocessing_diagnostics: Dict[str, Any] = field(default_factory=dict)


class ImagePreprocessingService:
    @staticmethod
    def _crop_dark_or_grey_borders(gray: np.ndarray) -> Tuple[np.ndarray, bool, Dict[str, int] | None]:
        h, w = gray.shape[:2]
        if h < 40 or w < 40:
            return gray, False, None


        border_sample = np.concatenate([gray[0, :], gray[-1, :], gray[:, 0], gray[:, -1]])
        border_median = float(np.median(border_sample))
        if border_median > 235:
            return gray, False, None

        # Mask foreground page / high-contrast regions distinct from uniform scanner frame
        edges = cv2.Canny(gray, 40, 120)
        bright_page = cv2.inRange(gray, int(min(245, border_median + 25)), 255)
        mask = cv2.bitwise_or(edges, bright_page)
        coords = cv2.findNonZero(mask)
        if coords is None:
            return gray, False, None

        x, y, bw, bh = cv2.boundingRect(coords)
        # Only apply crop when meaningful margin (>1.5% on at least one side) exists without losing interior content
        margin_x = x + (w - (x + bw))
        margin_y = y + (h - (y + bh))
        if bw > w * 0.45 and bh > h * 0.45 and (margin_x > w * 0.02 or margin_y > h * 0.02):
            pad = 6
            x0 = max(0, x - pad)
            y0 = max(0, y - pad)
            x1 = min(w, x + bw + pad)
            y1 = min(h, y + bh + pad)
            cropped = gray[y0:y1, x0:x1]
            return cropped, True, {"x": int(x0), "y": int(y0), "width": int(x1 - x0), "height": int(y1 - y0)}
        return gray, False, None

    @staticmethod
    def preprocess_image_array(img: np.ndarray) -> Tuple[np.ndarray, List[str], Dict[str, Any]]:
        notes: List[str] = []
        diagnostics: Dict[str, Any] = {
            "original_width": int(img.shape[1]),
            "original_height": int(img.shape[0]),
            "upscaled": False,
            "scale_factor": 1.0,
            "border_cropped": False,
            "crop_box": None,
            "deskew_applied": False,
            "skew_angle_deg": 0.0,
            "blur_laplacian_var": None,
            "ocr_confidence": None,
        }

        h, w = img.shape[:2]
        if w < 1400 or h < 1400:
            diagnostics["upscaled"] = True
            diagnostics["scale_factor"] = 2.0
            img = cv2.resize(img, None, fx=2.0, fy=2.0, interpolation=cv2.INTER_CUBIC)

        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if len(img.shape) == 3 else img

        # Crop dark/grey scanner borders before computing blur & skew
        gray, border_cropped, crop_box = ImagePreprocessingService._crop_dark_or_grey_borders(gray)
        diagnostics["border_cropped"] = border_cropped
        diagnostics["crop_box"] = crop_box

        # Assess sharpness / blur variance via Laplacian (only add review warning when actually blurry)
        lap_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
        diagnostics["blur_laplacian_var"] = round(lap_var, 2)
        if lap_var < 60.0:
            notes.append(f"Possible image blur detected (Laplacian sharpness={lap_var:.1f}).")

        denoised = cv2.bilateralFilter(gray, 5, 50, 50)
        clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
        enhanced = clahe.apply(denoised)

        # Deskew tilted scan:
        # - When a dark/grey scanner border was cropped, the 4 corner triangles may still be grey/dark,
        #   so measure the tilt directly from the bright paper contour instead of corner pixels.
        # - Otherwise measure the tilt from Otsu-binarized ink pixels using (x, y) coordinates.
        angle = 0.0
        if border_cropped:
            _, page_mask = cv2.threshold(gray, 190, 255, cv2.THRESH_BINARY)
            contours, _ = cv2.findContours(page_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            if contours:
                largest = max(contours, key=cv2.contourArea)
                if cv2.contourArea(largest) > (gray.shape[0] * gray.shape[1] * 0.25):
                    angle = float(cv2.minAreaRect(largest)[-1])
        else:
            _, otsu = cv2.threshold(enhanced, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
            pts = cv2.findNonZero(otsu)
            if pts is not None and len(pts) > 100:
                angle = float(cv2.minAreaRect(pts)[-1])

        # Normalize angle for OpenCV 3 ([-90, 0)) and OpenCV 4.5+ ((0, 90]) into [-45, 45]
        if angle < -45.0:
            angle = 90.0 + angle
        elif angle > 45.0:
            angle = angle - 90.0

        if 0.35 < abs(angle) < 18.0:
            (eh, ew) = enhanced.shape[:2]
            center = (ew // 2, eh // 2)
            matrix = cv2.getRotationMatrix2D(center, angle, 1.0)
            enhanced = cv2.warpAffine(
                enhanced,
                matrix,
                (ew, eh),
                flags=cv2.INTER_CUBIC,
                borderMode=cv2.BORDER_CONSTANT,
                borderValue=255,
            )
            diagnostics["deskew_applied"] = True
            diagnostics["skew_angle_deg"] = round(angle, 2)

        return enhanced, notes, diagnostics


class OCRService:
    @staticmethod
    def ocr_image_file(file_path: str) -> OCRResult:
        try:
            with Image.open(file_path) as pil_img:
                pil_img.load()
                arr = cv2.cvtColor(np.array(pil_img.convert("RGB")), cv2.COLOR_RGB2BGR)
        except Exception as exc:
            from apps.ingestion.services import CorruptedFileError

            raise CorruptedFileError(f"Corrupted or unreadable image file: {exc}") from exc

        processed, notes, diagnostics = ImagePreprocessingService.preprocess_image_array(arr)
        return OCRService._run_tesseract(processed, notes, diagnostics)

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
        processed, notes, diagnostics = ImagePreprocessingService.preprocess_image_array(arr)
        return OCRService._run_tesseract(processed, notes, diagnostics)

    @staticmethod
    def render_pdf_page_png(file_path: str, page_number: int, dpi: int = 180) -> bytes:
        with fitz.open(file_path) as doc:
            page = doc[page_number - 1]
            pix = page.get_pixmap(dpi=dpi)
            return pix.tobytes("png")

    @staticmethod
    def _run_tesseract(gray_img: np.ndarray, notes: List[str], diagnostics: Dict[str, Any]) -> OCRResult:
        tess_cfg = "--oem 3 --psm 6"
        data = pytesseract.image_to_data(gray_img, config=tess_cfg, output_type=pytesseract.Output.DICT)
        confs = [float(c) for c, w in zip(data.get("conf", []), data.get("text", [])) if w and w.strip() and float(c) >= 0]
        avg_conf = round((sum(confs) / len(confs)) / 100.0, 3) if confs else 0.0
        diagnostics["ocr_confidence"] = avg_conf
        text = pytesseract.image_to_string(gray_img, config=tess_cfg).strip()
        if avg_conf < 0.70:
            notes.append(f"Low OCR word confidence ({avg_conf * 100:.1f}%); flagged for manual verification.")
        return OCRResult(text=text, confidence=avg_conf, quality_notes=notes, preprocessing_diagnostics=diagnostics)
