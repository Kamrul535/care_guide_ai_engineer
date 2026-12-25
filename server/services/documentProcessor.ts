import path from 'node:path';
import * as XLSX from 'xlsx';
import { Jimp, JimpMime } from 'jimp';
import UTIF from 'utif2';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { FileCategory } from '../types.ts';
import { getExtractionProvider } from './aiExtractor.ts';

export const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.jpg',
  '.jpeg',
  '.png',
  '.tif',
  '.tiff',
  '.xlsx',
  '.xls',
  '.csv',
]);

export interface ParsedPageResult {
  pageNumber: number;
  isScanned: boolean;
  ocrUsed: boolean;
  ocrConfidence: number | null;
  text: string;
  qualityNotes: string[];
}

export interface ParsedSheetResult {
  sheetName: string;
  headers: string[];
  rowCount: number;
  rows: Array<Record<string, unknown>>;
}

export interface ProcessedDocumentOutput {
  fileCategory: FileCategory;
  pageCount: number;
  sheetCount: number;
  ocrUsed: boolean;
  averageOcrConfidence: number | null;
  fullText: string;
  pages: ParsedPageResult[];
  sheets: ParsedSheetResult[];
  qualityWarnings: string[];
}

export function classifyExtension(filename: string): { ext: string; category: FileCategory } | null {
  const ext = path.extname(filename).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) return null;
  if (ext === '.pdf') return { ext, category: 'pdf' };
  if (['.jpg', '.jpeg', '.png', '.tif', '.tiff'].includes(ext)) return { ext, category: 'image' };
  return { ext, category: 'spreadsheet' };
}

/**
 * Validates file integrity using magic bytes and structural sanity checks.
 * Rejects spoofed or corrupted files before entering AI/DB stages.
 */
export function validateFileMagicBytes(buffer: Buffer, ext: string): void {
  if (!buffer || buffer.length < 4) {
    throw new Error('Corrupted or empty file: insufficient byte length.');
  }

  if (ext === '.pdf') {
    const head = buffer.subarray(0, 1024).toString('latin1');
    if (!head.includes('%PDF-')) {
      throw new Error('Corrupted PDF: missing %PDF- header signature.');
    }
    return;
  }

  if (ext === '.png') {
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    if (!buffer.subarray(0, 4).equals(pngSig)) {
      throw new Error('Corrupted PNG: invalid PNG magic bytes.');
    }
    return;
  }

  if (ext === '.jpg' || ext === '.jpeg') {
    if (!(buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)) {
      throw new Error('Corrupted JPEG: invalid SOI/JFIF signature.');
    }
    return;
  }

  if (ext === '.tif' || ext === '.tiff') {
    const le = buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a && buffer[3] === 0x00;
    const be = buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0x00 && buffer[3] === 0x2a;
    if (!le && !be) {
      throw new Error('Corrupted TIFF: invalid byte-order signature.');
    }
    return;
  }

  if (ext === '.xlsx') {
    // ZIP PK signature
    if (!(buffer[0] === 0x50 && buffer[1] === 0x4b)) {
      throw new Error('Corrupted XLSX: invalid OOXML ZIP archive signature.');
    }
    return;
  }

  if (ext === '.xls') {
    // OLE2 compound file OR XML spreadsheet fallback
    const ole2 = buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0;
    const xmlStart = buffer.subarray(0, 64).toString('utf8').trimStart().startsWith('<');
    if (!ole2 && !xmlStart) {
      throw new Error('Corrupted XLS: invalid legacy Excel binary signature.');
    }
    return;
  }

  if (ext === '.csv') {
    // Reject obvious binary payloads masquerading as CSV
    const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
    let nullCount = 0;
    for (let i = 0; i < sample.length; i += 1) {
      if (sample[i] === 0) nullCount += 1;
    }
    if (nullCount > 2) {
      throw new Error('Corrupted CSV: binary null bytes detected in text stream.');
    }
  }
}

export async function processPdfBuffer(
  buffer: Buffer,
  filename: string,
  onProgress?: (pct: number, stageMsg: string) => void
): Promise<ProcessedDocumentOutput> {
  const batchSize = Math.max(1, parseInt(process.env.PDF_PAGE_BATCH_SIZE || '20', 10));
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
  });

  const pdfDoc = await loadingTask.promise;
  const pageCount = pdfDoc.numPages;
  if (pageCount === 0) {
    throw new Error('Corrupted PDF: document contains 0 pages.');
  }

  const pages: ParsedPageResult[] = [];
  const qualityWarnings: string[] = [];
  let scannedPageCount = 0;

  // Chunked page processing supports ~1,000-page PDFs without spiking memory
  for (let start = 1; start <= pageCount; start += batchSize) {
    const end = Math.min(pageCount, start + batchSize - 1);
    for (let pageNo = start; pageNo <= end; pageNo += 1) {
      const page = await pdfDoc.getPage(pageNo);
      const textContent = await page.getTextContent();
      const lines: string[] = [];
      let currentY: number | null = null;
      let lineBuf: string[] = [];

      for (const item of textContent.items) {
        if ('str' in item) {
          const y = Array.isArray(item.transform) ? Math.round(item.transform[5]) : null;
          if (currentY !== null && y !== null && Math.abs(y - currentY) > 4) {
            if (lineBuf.length) lines.push(lineBuf.join(' '));
            lineBuf = [];
          }
          currentY = y;
          if (item.str.trim()) lineBuf.push(item.str);
        }
      }
      if (lineBuf.length) lines.push(lineBuf.join(' '));
      const pageText = lines.join('\n').trim();
      const isScanned = pageText.length < 25;
      if (isScanned) scannedPageCount += 1;

      pages.push({
        pageNumber: pageNo,
        isScanned,
        ocrUsed: false,
        ocrConfidence: isScanned ? null : 0.99,
        text: pageText,
        qualityNotes: isScanned ? ['Low native text density; page flagged as scanned.'] : [],
      });

      page.cleanup();
    }

    if (onProgress) {
      const pct = Math.min(45, 10 + Math.round((end / pageCount) * 35));
      onProgress(pct, `Parsed PDF pages ${start}-${end} of ${pageCount}`);
    }
  }

  await loadingTask.destroy();

  let ocrUsed = false;
  let fullText = pages.map((p) => `[Page ${p.pageNumber}]\n${p.text}`).join('\n\n');

  // If document is predominantly scanned, route through Gemini Multimodal OCR
  if (scannedPageCount > 0 && (scannedPageCount === pageCount || fullText.replace(/\[Page \d+\]/g, '').trim().length < 60)) {
    ocrUsed = true;
    qualityWarnings.push(`Scanned PDF detected (${scannedPageCount}/${pageCount} pages lack embedded text); OCR applied.`);
    if (onProgress) onProgress(48, 'Running OCR on scanned PDF');
    const provider = getExtractionProvider();
    const ocrResult = await provider.ocrPdf({ buffer, filename });
    fullText = ocrResult.text;
    qualityWarnings.push(...ocrResult.qualityNotes);
    for (const p of pages) {
      if (p.isScanned) {
        p.ocrUsed = true;
        p.ocrConfidence = ocrResult.ocrConfidence;
        p.text = ocrResult.text;
        p.qualityNotes = ocrResult.qualityNotes;
      }
    }
  }

  const confValues = pages.map((p) => p.ocrConfidence).filter((v): v is number => v !== null);
  const avgConf = confValues.length
    ? Number((confValues.reduce((a, b) => a + b, 0) / confValues.length).toFixed(3))
    : null;

  return {
    fileCategory: 'pdf',
    pageCount,
    sheetCount: 0,
    ocrUsed,
    averageOcrConfidence: avgConf,
    fullText,
    pages,
    sheets: [],
    qualityWarnings,
  };
}

export async function processImageBuffer(
  buffer: Buffer,
  ext: string,
  filename: string
): Promise<ProcessedDocumentOutput> {
  const qualityWarnings: string[] = [];
  let image: InstanceType<typeof Jimp>;
  let pageCount = 1;

  if (ext === '.tif' || ext === '.tiff') {
    const ifds = UTIF.decode(buffer);
    if (!ifds.length) {
      throw new Error('Corrupted TIFF: no image frames decoded.');
    }
    pageCount = ifds.length;
    UTIF.decodeImage(buffer, ifds[0]);
    const rgba = UTIF.toRGBA8(ifds[0]);
    image = new Jimp({
      data: Buffer.from(rgba),
      width: ifds[0].width,
      height: ifds[0].height,
    });
    if (pageCount > 1) {
      qualityWarnings.push(`Multi-frame TIFF detected (${pageCount} frames); primary frame preprocessed.`);
    }
  } else {
    image = await Jimp.fromBuffer(buffer);
  }

  const width = image.width;
  const height = image.height;
  if (width < 400 || height < 400) {
    qualityWarnings.push(`Low image resolution detected (${width}x${height}px); upscaling applied before OCR.`);
    image.resize({ w: Math.max(width * 2, 800) });
  }

  // Preprocessing pipeline: grayscale + normalization + contrast enhancement
  image.greyscale().normalize().contrast(0.25);
  const preprocessedPng = await image.getBuffer(JimpMime.png);

  const provider = getExtractionProvider();
  const ocr = await provider.ocrImage({
    buffer: preprocessedPng,
    mimeType: 'image/png',
    filename,
  });
  qualityWarnings.push(...ocr.qualityNotes);

  if (ocr.ocrConfidence < 0.7) {
    qualityWarnings.push(`Low OCR confidence (${(ocr.ocrConfidence * 100).toFixed(0)}%); manual review recommended.`);
  }

  return {
    fileCategory: 'image',
    pageCount,
    sheetCount: 0,
    ocrUsed: true,
    averageOcrConfidence: ocr.ocrConfidence,
    fullText: `[Page 1]\n${ocr.text}`,
    pages: [
      {
        pageNumber: 1,
        isScanned: true,
        ocrUsed: true,
        ocrConfidence: ocr.ocrConfidence,
        text: ocr.text,
        qualityNotes: qualityWarnings,
      },
    ],
    sheets: [],
    qualityWarnings,
  };
}

function detectCsvDelimiter(sample: string): string {
  const candidates = [',', ';', '\t', '|'];
  let bestDelim = ',';
  let bestScore = -1;
  const firstLines = sample.split(/\r?\n/).slice(0, 5).filter(Boolean);
  for (const delim of candidates) {
    const counts = firstLines.map((line) => line.split(delim).length);
    const min = Math.min(...counts);
    const max = Math.max(...counts);
    if (min > 1 && min === max && min > bestScore) {
      bestScore = min;
      bestDelim = delim;
    }
  }
  return bestDelim;
}

export function processSpreadsheetBuffer(
  buffer: Buffer,
  ext: string
): ProcessedDocumentOutput {
  const qualityWarnings: string[] = [];
  let workbook: XLSX.WorkBook;

  if (ext === '.csv') {
    let text = buffer.toString('utf8');
    if (text.charCodeAt(0) === 0xfeff) {
      text = text.slice(1);
    }
    const delim = detectCsvDelimiter(text);
    workbook = XLSX.read(text, { type: 'string', FS: delim, raw: true });
  } else {
    workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  }

  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    throw new Error('Corrupted spreadsheet: workbook contains no worksheets.');
  }

  const sheets: ParsedSheetResult[] = [];
  const textParts: string[] = [];

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rawMatrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null });
    const nonEmptyRows = rawMatrix.filter(
      (r) => Array.isArray(r) && r.some((cell) => cell !== null && String(cell).trim() !== '')
    );

    if (nonEmptyRows.length === 0) {
      qualityWarnings.push(`Worksheet "${sheetName}" is empty.`);
      continue;
    }

    const headerRow = nonEmptyRows[0] as unknown[];
    const headers = headerRow.map((cell, idx) => {
      const val = cell !== null && cell !== undefined ? String(cell).trim() : '';
      return val || `Column_${idx + 1}`;
    });

    const rows: Array<Record<string, unknown>> = [];
    for (let i = 1; i < nonEmptyRows.length; i += 1) {
      const rowArr = nonEmptyRows[i] as unknown[];
      if (rowArr.length !== headers.length) {
        if (!qualityWarnings.some((w) => w.includes(`"${sheetName}"`))) {
          qualityWarnings.push(`Worksheet "${sheetName}" contains ragged rows with missing or extra columns.`);
        }
      }
      const record: Record<string, unknown> = { __row_number: i + 1 };
      headers.forEach((h, colIdx) => {
        const rawVal = rowArr[colIdx] ?? null;
        record[h] = rawVal instanceof Date ? rawVal.toISOString().slice(0, 10) : rawVal;
      });
      rows.push(record);
    }

    sheets.push({
      sheetName,
      headers,
      rowCount: rows.length,
      rows,
    });

    const previewLines = rows
      .slice(0, 200)
      .map((r) => `Row ${r.__row_number}: ${headers.map((h) => `${h}=${String(r[h] ?? '')}`).join(' | ')}`);
    textParts.push(`[Sheet: ${sheetName}]\nHeaders: ${headers.join(' | ')}\n${previewLines.join('\n')}`);
  }

  if (sheets.length === 0) {
    throw new Error('Spreadsheet contains no readable data rows across any worksheet.');
  }

  return {
    fileCategory: 'spreadsheet',
    pageCount: 1,
    sheetCount: sheets.length,
    ocrUsed: false,
    averageOcrConfidence: 1.0,
    fullText: textParts.join('\n\n'),
    pages: [
      {
        pageNumber: 1,
        isScanned: false,
        ocrUsed: false,
        ocrConfidence: 1.0,
        text: textParts.join('\n\n'),
        qualityNotes: qualityWarnings,
      },
    ],
    sheets,
    qualityWarnings,
  };
}

export async function processDocumentBuffer(params: {
  buffer: Buffer;
  filename: string;
  onProgress?: (pct: number, stageMsg: string) => void;
}): Promise<ProcessedDocumentOutput> {
  const classified = classifyExtension(params.filename);
  if (!classified) {
    throw new Error(`Unsupported file type for "${params.filename}". Allowed: PDF, JPG, JPEG, PNG, TIFF, XLSX, XLS, CSV.`);
  }
  validateFileMagicBytes(params.buffer, classified.ext);

  if (classified.category === 'pdf') {
    return processPdfBuffer(params.buffer, params.filename, params.onProgress);
  }
  if (classified.category === 'image') {
    return processImageBuffer(params.buffer, classified.ext, params.filename);
  }
  return processSpreadsheetBuffer(params.buffer, classified.ext);
}
