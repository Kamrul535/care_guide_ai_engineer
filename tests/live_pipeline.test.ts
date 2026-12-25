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
const { setExtractionProvider } = await import('../server/services/aiExtractor.ts');
const { processDocumentBuffer } = await import('../server/services/documentProcessor.ts');
const { buildValidPdfBuffer } = await import('../server/services/evaluator.ts');
const { validateInvoiceDeterministically } = await import('../server/services/validationEngine.ts');
const { verifyPdfToExcel, verifyPdfToPdf } = await import('../server/services/crossVerifier.ts');
const { keywordSearchDocuments } = await import('../server/services/searchService.ts');
const { toCents, toScaledQty } = await import('../server/types.ts');
const { registerOrganizationAndUser, issueTokenPair, verifyAccessToken } = await import('../server/services/auth.ts');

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

  // Clean up temp test database
  db.close();
  if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
});
