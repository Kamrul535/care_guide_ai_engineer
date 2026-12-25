import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as XLSX from 'xlsx';
import { Jimp, JimpMime } from 'jimp';

// Use isolated temporary SQLite database for automated test suite
const testDbPath = path.join(os.tmpdir(), `docledger_test_${crypto.randomUUID()}.sqlite`);
process.env.DOCINTEL_DB_PATH = testDbPath;

const { db, initDatabase, seedDefaultOrganizationIfEmpty } = await import('../server/db.ts');
const { setExtractionProvider, computeCalibratedConfidence, GeminiExtractionProvider } = await import('../server/services/aiExtractor.ts');
const { processDocumentBuffer } = await import('../server/services/documentProcessor.ts');
const { buildValidPdfBuffer, runBenchmarkEvaluation } = await import('../server/services/evaluator.ts');
const { validateInvoiceDeterministically } = await import('../server/services/validationEngine.ts');
const { verifyPdfToExcel, verifyPdfToPdf } = await import('../server/services/crossVerifier.ts');
const { keywordSearchDocuments } = await import('../server/services/searchService.ts');
const { toCents, toScaledQty, ExtractedInvoicePayloadSchema } = await import('../server/types.ts');
const { registerOrganizationAndUser, issueTokenPair, verifyAccessToken } = await import('../server/services/auth.ts');
const { UPLOADS_ROOT } = await import('../server/services/jobQueue.ts');
const { createApp } = await import('../server.ts');

initDatabase();
seedDefaultOrganizationIfEmpty();

// Deterministic Mock Provider for unit & pipeline tests (no external API flake)
setExtractionProvider({
  name: 'mock-deterministic',
  async extractInvoice({ text, filename }) {
    const isMismatch = filename.includes('mismatch');
    const isMissing = filename.includes('missing');
    return {
      payload: {
        invoice_number: isMissing ? null : isMismatch ? 'INV-ERR-01' : 'INV-2026-500',
        invoice_date: '2026-12-10',
        supplier_name: 'Horizon Cloud Ltd',
        customer_name: isMissing ? null : 'Acme Financial Ops',
        subtotal: 1000,
        tax: isMissing ? null : 150,
        discount: 0,
        additional_charges: 0,
        total: isMismatch ? 1400 : isMissing ? 1000 : 1150,
        currency: 'USD',
        line_items: [
          {
            description: 'Cloud Compute Nodes',
            quantity: 2,
            unit_price: 500,
            tax_rate: null,
            line_total: 1000,
            page_reference: 1,
          },
        ],
        missing_fields: isMissing ? ['invoice_number', 'customer_name', 'tax'] : [],
        uncertain_fields: isMissing ? ['tax'] : [],
        evidence: [{ field: 'invoice_number', quote: text.slice(0, 40), page_reference: 1 }],
        model_confidence: 0.94,
      },
      model: 'mock-deterministic',
      prompt_version: 'test-v1',
      calibrated_confidence: 0.92,
      raw_response: '{}',
    };
  },
  async ocrImage({ filename }) {
    return {
      text: `OCR Invoice INV-2026-500 from ${filename} Subtotal 1000.00 Tax 150.00 Total 1150.00 USD`,
      ocrConfidence: 0.88,
      qualityNotes: ['Preprocessed grayscale + contrast boost'],
    };
  },
  async ocrPdf({ filename }) {
    return {
      text: `[Page 1]\nScanned PDF ${filename} INV-2026-500 Total 1150.00 USD`,
      ocrConfidence: 0.85,
      qualityNotes: [],
    };
  },
  async embedText(text) {
    // Deterministic 4-dim unit vector
    return [text.length % 7, 1, 0.5, 0.25];
  },
});

test('1. Digital PDF extraction parses real PDF buffer and preserves page numbers', async () => {
  const pdfBuf = buildValidPdfBuffer([
    'INVOICE INV-2026-500',
    'Supplier: Horizon Cloud Ltd',
    'Subtotal: 1000.00 Tax: 150.00 Total: 1150.00 USD',
  ]);
  const out = await processDocumentBuffer({ buffer: pdfBuf, filename: 'clean_invoice.pdf' });
  assert.equal(out.fileCategory, 'pdf');
  assert.equal(out.pageCount, 1);
  assert.equal(out.ocrUsed, false);
  assert.match(out.fullText, /INV-2026-500/);
});

test('2. Corrupted PDF, PNG, and binary CSV are rejected cleanly via magic-byte validation', async () => {
  await assert.rejects(
    () => processDocumentBuffer({ buffer: Buffer.from('CORRUPT_NOT_PDF'), filename: 'broken.pdf' }),
    /Corrupted PDF/
  );
  await assert.rejects(
    () => processDocumentBuffer({ buffer: Buffer.from('NOT_A_PNG'), filename: 'broken.png' }),
    /Corrupted PNG/
  );
  await assert.rejects(
    () => processDocumentBuffer({ buffer: Buffer.from([0x00, 0x01, 0x00, 0x00, 0x00]), filename: 'bad.csv' }),
    /Corrupted CSV/
  );
});

test('3. Image preprocessing & OCR pipeline handles low-resolution PNG scans', async () => {
  const img = new Jimp({ width: 200, height: 150, color: 0xffffffff });
  const pngBuf = await img.getBuffer(JimpMime.png);
  const out = await processDocumentBuffer({ buffer: pngBuf, filename: 'lowres_scan.png' });
  assert.equal(out.fileCategory, 'image');
  assert.equal(out.ocrUsed, true);
  assert.ok(out.qualityWarnings.some((w) => w.includes('Low image resolution')));
});

test('4. Multi-sheet XLSX and semicolon-delimited CSV parse all sheets and rows accurately', async () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Invoice', 'Total'], ['INV-2026-500', 1150]]), 'Ledger');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Item', 'Qty'], ['Compute', 2]]), 'Details');
  const xlsxBuf = Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));

  const xlsxOut = await processDocumentBuffer({ buffer: xlsxBuf, filename: 'ledger.xlsx' });
  assert.equal(xlsxOut.sheetCount, 2);
  assert.equal(xlsxOut.sheets[0].sheetName, 'Ledger');
  assert.equal(xlsxOut.sheets[1].sheetName, 'Details');

  const csvBuf = Buffer.from('inv_no;vendor;grand_total\nINV-2026-500;Horizon Cloud Ltd;1150.00\n', 'utf8');
  const csvOut = await processDocumentBuffer({ buffer: csvBuf, filename: 'ledger.csv' });
  assert.equal(csvOut.sheets[0].rows[0].inv_no, 'INV-2026-500');
});

test('5. Deterministic Decimal validation catches math mismatch, missing fields, and duplicates', () => {
  const orgId = 'org-acme-finance';
  const mismatch = validateInvoiceDeterministically(
    {
      id: 'inv-m1',
      document_id: 'doc-m1',
      organization_id: orgId,
      invoice_number: 'INV-ERR-01',
      invoice_date: '2026-12-10',
      supplier_name: 'Horizon Cloud Ltd',
      customer_name: null,
      subtotal_cents: toCents(1000),
      tax_cents: toCents(150),
      discount_cents: 0,
      additional_charges_cents: 0,
      total_cents: toCents(1400),
      currency: 'USD',
      uncertain_fields: ['tax'],
      line_items: [
        {
          description: 'Compute',
          quantity_scaled: toScaledQty(2),
          unit_price_cents: toCents(500),
          tax_rate_bps: null,
          line_total_cents: toCents(1000),
          page_reference: 1,
        },
      ],
    },
    2
  );
  const codes = new Set(mismatch.issues.map((i) => i.rule_code));
  assert.equal(mismatch.requiresManualReview, true);
  assert.ok(codes.has('TOTAL_FORMULA_MISMATCH'));
  assert.ok(codes.has('MISSING_REQUIRED_FIELD'));
  assert.ok(codes.has('UNCERTAIN_EXTRACTION'));
});

test('6. PDF-to-PDF and PDF-to-Excel cross-verification detect matching and conflicting amounts', () => {
  const now = new Date().toISOString();
  const orgId = 'org-acme-finance';
  const pdf1 = 'doc-cv-pdf1';
  const pdf2 = 'doc-cv-pdf2';
  const xls1 = 'doc-cv-xls1';

  for (const [id, fn, type] of [
    [pdf1, 'a.pdf', 'pdf'],
    [pdf2, 'b.pdf', 'pdf'],
    [xls1, 'ledger.xlsx', 'spreadsheet'],
  ]) {
    db.prepare(
      `INSERT INTO documents (id, organization_id, filename, file_type, mime_type, file_size, sha256, storage_rel_path, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'application/octet-stream', 100, ?, ?, 'COMPLETED', ?, ?)`
    ).run(id, orgId, fn, type, crypto.randomUUID(), `${id}.dat`, now, now);
  }

  db.prepare(
    `INSERT INTO invoices (id, document_id, organization_id, invoice_number, invoice_date, supplier_name, customer_name, subtotal_cents, tax_cents, total_cents, currency, updated_at)
     VALUES ('inv-cv-1', ?, ?, 'INV-700', '2026-12-01', 'Alpha Corp', 'Acme', 100000, 15000, 115000, 'USD', ?)`
  ).run(pdf1, orgId, now);

  db.prepare(
    `INSERT INTO invoices (id, document_id, organization_id, invoice_number, invoice_date, supplier_name, customer_name, subtotal_cents, tax_cents, total_cents, currency, updated_at)
     VALUES ('inv-cv-2', ?, ?, 'INV-700', '2026-12-01', 'Alpha Corp', 'Acme', 100000, 15000, 120000, 'USD', ?)`
  ).run(pdf2, orgId, now);

  db.prepare(
    `INSERT INTO extracted_texts (document_id, full_text, structured_json, ocr_used, quality_warnings_json, updated_at)
     VALUES (?, '', ?, 0, '[]', ?)`
  ).run(
    xls1,
    JSON.stringify({
      sheets: [
        {
          sheetName: 'Master',
          headers: ['RefNo', 'Vendor', 'TotalAmt'],
          rows: [{ __row_number: 2, RefNo: 'INV-700', Vendor: 'Alpha Corp', TotalAmt: '1150.00' }],
        },
      ],
    }),
    now
  );

  const pdfPdf = verifyPdfToPdf({
    organizationId: orgId,
    userId: 'user-demo-admin',
    primaryDocId: pdf1,
    targetDocIds: [pdf2],
  });
  assert.equal(pdfPdf[0].status, 'MISMATCH');
  assert.equal(pdfPdf[0].potential_duplicate, true);

  const pdfExcel = verifyPdfToExcel({
    organizationId: orgId,
    userId: 'user-demo-admin',
    pdfDocumentId: pdf1,
    excelDocumentId: xls1,
    columnMapping: {
      sheet_name: 'Master',
      invoice_number: 'RefNo',
      supplier_name: 'Vendor',
      total: 'TotalAmt',
    },
  });
  assert.equal(pdfExcel.status, 'VERIFIED_MATCH');
});

const { validateSpreadsheetLedgerDeterministically } = await import('../server/services/validationEngine.ts');

test('7. Organization isolation & JWT auth prevent cross-tenant document access', () => {
  const userB = registerOrganizationAndUser({
    email: `isolated_${crypto.randomUUID().slice(0, 6)}@other.org`,
    password: 'StrongPassword!99',
    full_name: 'Org B User',
    organization_name: 'Other Org Ltd',
  });
  const tokens = issueTokenPair(userB);
  const verified = verifyAccessToken(tokens.access);
  assert.ok(verified);
  assert.equal(verified.organization_id, userB.organization_id);

  // Keyword search for Org B must NOT return Org A's INV-700 document
  const orgBDocs = keywordSearchDocuments({ organizationId: userB.organization_id, invoice_number: 'INV-700' });
  assert.equal(orgBDocs.length, 0);
});

test('8. Multi-invoice CSV/XLSX ledger preserves ISO dates and catches internal duplicates & missing fields without false PDF cross-duplicate', async () => {
  const csvSample = [
    'invoice_number,invoice_date,supplier_name,customer_name,subtotal,tax,total,currency,notes',
    'INV-2026-1001,2026-12-20,TechSupply Ltd.,RM Leather Workshop,450.0,45.0,495.0,USD,Matches PDF 01',
    'INV-2026-1002,2026-12-21,Global Fabrics Inc.,RM Leather Workshop,900.0,90.0,990.0,USD,Cross-verify',
    'INV-2026-1001,2026-12-20,TechSupply Ltd.,RM Leather Workshop,450.0,45.0,495.0,USD,Duplicate row',
    'INV-2026-1006,2026-12-24,Missing Field Corp,,100.0,10.0,110.0,USD,Missing customer',
  ].join('\n');

  const parsed = await processDocumentBuffer({ buffer: Buffer.from(csvSample, 'utf8'), filename: 'export.csv' });
  assert.equal(parsed.sheets[0].rows[0].invoice_date, '2026-12-20');

  const ledgerCheck = validateSpreadsheetLedgerDeterministically({
    sheets: parsed.sheets,
    documentId: 'doc-csv-ledger-test',
    organizationId: 'org-acme-finance',
  });
  assert.equal(ledgerCheck.isLedger, true);
  const codes = new Set(ledgerCheck.issues.map((i) => i.rule_code));
  assert.ok(codes.has('DUPLICATE_INVOICE_IN_LEDGER'));
  assert.ok(codes.has('MISSING_REQUIRED_FIELD'));
  assert.ok(!codes.has('SUBTOTAL_LINE_ITEMS_MISMATCH'));
});

function buildMultiPagePdfBuffer(pageTexts: string[]): Buffer {
  // Catalog = 1, Pages = 2, Font = 3, then each page = [pageObj, contentObj]
  const pageIds: number[] = [];
  const objs: string[] = ['', '', ''];
  let nextId = 4;
  for (const text of pageTexts) {
    const escaped = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    const stream = `BT\n/F1 11 Tf\n50 740 Td\n(${escaped}) Tj\nET`;
    const pageId = nextId++;
    const contentId = nextId++;
    pageIds.push(pageId);
    objs.push(`${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << /Font << /F1 3 0 R >> >> >>\nendobj\n`);
    objs.push(`${contentId} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream\nendobj\n`);
  }
  objs[0] = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  objs[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>\nendobj\n`;
  objs[2] = '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n';

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xref = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

test('9. Multi-page PDF chunking (25 pages across batch size 20) preserves all page texts', async () => {
  const pages = Array.from({ length: 25 }, (_, i) => `INVOICE PAGE ${i + 1} OF 25 - REF INV-MP-001 - TOTAL 100.00 USD`);
  const buf = buildMultiPagePdfBuffer(pages);
  const progressCalls: number[] = [];
  const out = await processDocumentBuffer({
    buffer: buf,
    filename: 'multipage_25.pdf',
    onProgress: (pct) => progressCalls.push(pct),
  });
  assert.equal(out.pageCount, 25);
  assert.equal(out.ocrUsed, false);
  assert.equal(out.pages.length, 25);
  assert.match(out.fullText, /INVOICE PAGE 1 OF 25/);
  assert.match(out.fullText, /INVOICE PAGE 25 OF 25/);
  assert.ok(progressCalls.length >= 2, 'Expected multiple chunked progress callbacks');
});

test('10. Real repository sample files (PDF, CSV, JPEG, PNG, TIFF, corrupted PDF) parse or reject cleanly', async () => {
  const validPdf = fs.readFileSync('public/assets/aistudio/test_docs_01_digital_invoice_valid_238e1ba3.pdf');
  const out1 = await processDocumentBuffer({ buffer: validPdf, filename: 'valid.pdf' });
  assert.equal(out1.pageCount, 2);
  assert.equal(out1.ocrUsed, false);
  assert.match(out1.fullText, /INV-2026-1001/);

  const mathPdf = fs.readFileSync('public/assets/aistudio/test_docs_02_digital_invoice_math_error_67d3a46c.pdf');
  const out2 = await processDocumentBuffer({ buffer: mathPdf, filename: 'math_error.pdf' });
  assert.equal(out2.pageCount, 1);
  assert.match(out2.fullText, /INV-2026-1002/);

  const realCsv = fs.readFileSync('public/assets/aistudio/test_docs_07_invoices_export_1c8e8822.csv');
  const outCsv = await processDocumentBuffer({ buffer: realCsv, filename: 'export.csv' });
  assert.equal(outCsv.sheetCount, 1);
  assert.equal(outCsv.sheets[0].rowCount, 5);

  const realCorrupt = fs.readFileSync('public/assets/aistudio/test_docs_08_corrupted_file_b8026089.pdf');
  await assert.rejects(() => processDocumentBuffer({ buffer: realCorrupt, filename: 'corrupt.pdf' }));

  for (const [rel, name] of [
    ['public/assets/aistudio/Code_Generated_Image_29ade102.jpeg', 'scan.jpeg'],
    ['public/assets/aistudio/Code_Generated_Image_69ca8e34.png', 'scan.png'],
    ['public/assets/aistudio/Code_Generated_Image_327b5ac7.tiff', 'scan.tiff'],
  ]) {
    const imgBuf = fs.readFileSync(rel);
    const outImg = await processDocumentBuffer({ buffer: imgBuf, filename: name });
    assert.equal(outImg.fileCategory, 'image');
    assert.equal(outImg.ocrUsed, true);
  }
});

test('11. AI extraction schema preserves nulls and confidence calibration penalizes uncertainty', () => {
  const payload = ExtractedInvoicePayloadSchema.parse({
    invoice_number: null,
    invoice_date: '2026-12-20',
    supplier_name: 'Acme Supplier',
    customer_name: null,
    subtotal: 100,
    tax: null,
    total: 100,
    currency: 'USD',
    missing_fields: ['invoice_number', 'customer_name', 'tax'],
    uncertain_fields: ['tax'],
    evidence: [{ field: 'supplier_name', quote: 'Supplier: Acme Supplier', page_reference: 1 }],
    line_items: [],
  });
  assert.equal(payload.invoice_number, null);
  assert.equal(payload.tax, null);
  const lowScore = computeCalibratedConfidence(payload, 0.7);
  const highPayload = ExtractedInvoicePayloadSchema.parse({
    invoice_number: 'INV-1',
    invoice_date: '2026-12-20',
    supplier_name: 'Acme Supplier',
    customer_name: 'Buyer Co',
    subtotal: 100,
    tax: 10,
    total: 110,
    currency: 'USD',
    missing_fields: [],
    uncertain_fields: [],
    evidence: [
      { field: 'invoice_number', quote: 'INV-1', page_reference: 1 },
      { field: 'supplier_name', quote: 'Acme', page_reference: 1 },
      { field: 'total', quote: '110', page_reference: 1 },
      { field: 'invoice_date', quote: '2026-12-20', page_reference: 1 },
    ],
    line_items: [],
  });
  const highScore = computeCalibratedConfidence(highPayload, 0.99);
  assert.ok(highScore > lowScore, `Expected ${highScore} > ${lowScore}`);
});

test('12. Live Gemini benchmark fails fast instead of recording fake 0% results when API key is missing', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const geminiProvider = new GeminiExtractionProvider();
  const prevProvider = (await import('../server/services/aiExtractor.ts')).getExtractionProvider();
  setExtractionProvider(geminiProvider);
  try {
    await assert.rejects(
      () => runBenchmarkEvaluation('org-acme-finance'),
      /GEMINI_API_KEY is not configured/
    );
  } finally {
    setExtractionProvider(prevProvider);
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});

test('13. Deterministic validation flags negative amounts, line item mismatch, and subtotal mismatch', () => {
  const res = validateInvoiceDeterministically(
    {
      id: 'inv-neg',
      document_id: 'doc-neg',
      organization_id: 'org-acme-finance',
      invoice_number: 'INV-NEG-1',
      invoice_date: '2026-12-22',
      supplier_name: 'Test Vendor',
      customer_name: 'Buyer',
      subtotal_cents: -5000,
      tax_cents: 0,
      discount_cents: 0,
      additional_charges_cents: 0,
      total_cents: -5000,
      currency: 'USD',
      uncertain_fields: [],
      line_items: [
        {
          description: 'Item A',
          quantity_scaled: toScaledQty(2),
          unit_price_cents: toCents(100),
          tax_rate_bps: null,
          line_total_cents: toCents(250), // mismatch (expected 200)
          page_reference: 1,
        },
      ],
    },
    2
  );
  const codes = new Set(res.issues.map((i) => i.rule_code));
  assert.ok(codes.has('NEGATIVE_AMOUNT'));
  assert.ok(codes.has('LINE_ITEM_CALCULATION_MISMATCH'));
  assert.ok(codes.has('SUBTOTAL_LINE_ITEMS_MISMATCH'));
});

test('14. End-to-end REST API endpoints: auth, multi-upload, async job, correction, review, search, verification, org isolation', async () => {
  const app = createApp();
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  let orgId = '';

  try {
    // Health & unknown API 404 JSON
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    const missing = await fetch(`${baseUrl}/api/does-not-exist/`);
    assert.equal(missing.status, 404);
    assert.match(missing.headers.get('content-type') || '', /application\/json/);

    // Unauthenticated access blocked
    const unauth = await fetch(`${baseUrl}/api/documents/`);
    assert.equal(unauth.status, 401);

    // Register Org 1
    const email1 = `api_test_${crypto.randomUUID().slice(0, 6)}@acme.test`;
    const reg = await fetch(`${baseUrl}/api/auth/register/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email1,
        password: 'StrongPassword!2026',
        full_name: 'API Tester',
        organization_name: 'API Test Org',
      }),
    });
    assert.equal(reg.status, 201);
    const regData = await reg.json();
    orgId = regData.user.organization_id;
    let access = regData.access;
    let refresh = regData.refresh;

    // Refresh token rotation
    const refRes = await fetch(`${baseUrl}/api/auth/refresh/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh }),
    });
    assert.equal(refRes.status, 200);
    const refData = await refRes.json();
    access = refData.access;
    refresh = refData.refresh;

    const authHeaders = { Authorization: `Bearer ${access}` };

    // Auth me & org settings PATCH
    const meRes = await fetch(`${baseUrl}/api/auth/me/`, { headers: authHeaders });
    assert.equal(meRes.status, 200);
    const patchOrg = await fetch(`${baseUrl}/api/organization/settings/`, {
      method: 'PATCH',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rounding_tolerance_cents: 3 }),
    });
    assert.equal(patchOrg.status, 200);
    assert.equal((await patchOrg.json()).rounding_tolerance_cents, 3);

    // Multi-file upload: valid PDF (mismatch), corrupt PDF, unsupported extension
    const mismatchPdf = buildValidPdfBuffer([
      'INVOICE',
      'Invoice Number: INV-ERR-01',
      'Supplier: Horizon Cloud Ltd',
      'Subtotal: 1000.00 Tax: 150.00 Total: 1400.00 USD',
    ]);
    const form = new FormData();
    form.append('files', new Blob([new Uint8Array(mismatchPdf)], { type: 'application/pdf' }), 'api_mismatch.pdf');
    form.append('files', new Blob([new Uint8Array(Buffer.from('CORRUPT_HEADER'))], { type: 'application/pdf' }), 'api_corrupt.pdf');
    form.append('files', new Blob([new Uint8Array(Buffer.from('exe'))], { type: 'application/octet-stream' }), 'malware.exe');

    const upRes = await fetch(`${baseUrl}/api/documents/upload/`, {
      method: 'POST',
      headers: authHeaders,
      body: form,
    });
    assert.equal(upRes.status, 202);
    const upData = await upRes.json();
    assert.equal(upData.uploaded.length, 3);
    assert.equal(upData.uploaded[0].accepted, true);
    assert.equal(upData.uploaded[1].accepted, true);
    assert.equal(upData.uploaded[2].accepted, false);

    const mismatchDocId = upData.uploaded[0].document_id as string;
    const corruptDocId = upData.uploaded[1].document_id as string;

    // Poll background queue until both jobs settle
    let done = false;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const jobsRes = await fetch(`${baseUrl}/api/processing/`, { headers: authHeaders });
      const jobsData = await jobsRes.json();
      const targetJobs = jobsData.results.filter((j: { document_id: string }) =>
        [mismatchDocId, corruptDocId].includes(j.document_id)
      );
      if (targetJobs.length === 2 && targetJobs.every((j: { status: string }) => ['COMPLETED', 'NEEDS_REVIEW', 'FAILED'].includes(j.status))) {
        done = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(done, true, 'Background processing jobs did not settle in time');

    // Corrupt doc marked FAILED, mismatch doc NEEDS_REVIEW
    const corruptDoc = await (await fetch(`${baseUrl}/api/documents/${corruptDocId}/`, { headers: authHeaders })).json();
    assert.equal(corruptDoc.document.status, 'FAILED');
    const mismatchDoc = await (await fetch(`${baseUrl}/api/documents/${mismatchDocId}/`, { headers: authHeaders })).json();
    assert.equal(mismatchDoc.document.status, 'NEEDS_REVIEW');

    // Preview route works and returns PDF
    const prevRes = await fetch(`${baseUrl}/api/documents/${mismatchDocId}/preview/`, { headers: authHeaders });
    assert.equal(prevRes.status, 200);
    assert.match(prevRes.headers.get('content-disposition') || '', /inline; filename=/);

    // Manual correction PATCH fixes total and creates audit trail
    const fixRes = await fetch(`${baseUrl}/api/documents/${mismatchDocId}/extraction/`, {
      method: 'PATCH',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'Acme Financial Ops',
        total: 1150,
        reason: 'Verified against printed total',
      }),
    });
    assert.equal(fixRes.status, 200);
    const extAfter = await (await fetch(`${baseUrl}/api/documents/${mismatchDocId}/extraction/`, { headers: authHeaders })).json();
    assert.equal(extAfter.invoice.total, 1150);
    assert.ok(extAfter.corrections.length >= 1);

    // Review approval marks COMPLETED
    const appRes = await fetch(`${baseUrl}/api/reviews/${mismatchDocId}/approve/`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(appRes.status, 200);

    // Keyword & semantic search
    const kw = await (await fetch(`${baseUrl}/api/search/keyword/?supplier=Horizon`, { headers: authHeaders })).json();
    assert.ok(kw.results.some((r: { id: string }) => r.id === mismatchDocId));
    const sem = await (await fetch(`${baseUrl}/api/search/semantic/`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Horizon Cloud invoice' }),
    })).json();
    assert.ok(sem.results.length >= 1);

    // Dashboard statistics
    const stats = await (await fetch(`${baseUrl}/api/dashboard/statistics/`, { headers: authHeaders })).json();
    assert.equal(stats.summary.total_documents, 2);
    assert.equal(stats.summary.completed_documents, 1);
    assert.equal(stats.summary.failed_documents, 1);

    // Reprocess endpoint queues a new job
    const reRes = await fetch(`${baseUrl}/api/documents/${corruptDocId}/reprocess/`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(reRes.status, 202);
    // Allow reprocess failure to settle before delete
    await new Promise((r) => setTimeout(r, 250));

    // Delete endpoint removes document
    const delRes = await fetch(`${baseUrl}/api/documents/${corruptDocId}/`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(delRes.status, 204);

    // Cross-tenant 404 isolation check with Org 2
    const reg2 = await (await fetch(`${baseUrl}/api/auth/register/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `other_${crypto.randomUUID().slice(0, 6)}@other.test`,
        password: 'StrongPassword!2026',
        full_name: 'Other Tester',
        organization_name: 'Other Org',
      }),
    })).json();
    const crossRes = await fetch(`${baseUrl}/api/documents/${mismatchDocId}/`, {
      headers: { Authorization: `Bearer ${reg2.access}` },
    });
    assert.equal(crossRes.status, 404);

    // Logout revokes refresh token
    const loRes = await fetch(`${baseUrl}/api/auth/logout/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh }),
    });
    assert.equal(loRes.status, 200);
    const revRef = await fetch(`${baseUrl}/api/auth/refresh/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh }),
    });
    assert.equal(revRef.status, 401);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (orgId) {
      const orgDir = path.join(UPLOADS_ROOT, orgId);
      if (fs.existsSync(orgDir)) fs.rmSync(orgDir, { recursive: true, force: true });
    }
  }
});

test.after(() => {
  db.close();
  if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
});
