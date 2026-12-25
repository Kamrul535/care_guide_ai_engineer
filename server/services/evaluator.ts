import crypto from 'node:crypto';
import * as XLSX from 'xlsx';
import { db } from '../db.ts';
import { toCents, toScaledQty } from '../types.ts';
import { getExtractionProvider } from './aiExtractor.ts';
import { processDocumentBuffer } from './documentProcessor.ts';
import { validateInvoiceDeterministically } from './validationEngine.ts';

/**
 * Generates a valid PDF 1.4 buffer containing real embedded text lines so
 * automated tests and evaluation benchmarks run through actual pdfjs-dist parsing.
 */
export function buildValidPdfBuffer(lines: string[]): Buffer {
  const escapedLines = lines.map((line) =>
    line.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
  );
  const streamOps = ['BT', '/F1 11 Tf', '50 740 Td', '14 TL'];
  escapedLines.forEach((line, idx) => {
    if (idx === 0) {
      streamOps.push(`(${line}) Tj`);
    } else {
      streamOps.push(`T* (${line}) Tj`);
    }
  });
  streamOps.push('ET');
  const streamContent = streamOps.join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamContent, 'utf8')} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

export interface LabeledEvalSample {
  id: string;
  filename: string;
  description: string;
  buildBuffer: () => Buffer;
  expectSuccess: boolean;
  expectedValidationFlag: boolean;
  groundTruth?: {
    invoice_number: string | null;
    invoice_date: string | null;
    supplier_name: string | null;
    customer_name: string | null;
    subtotal: number | null;
    tax: number | null;
    total: number | null;
    currency: string | null;
  };
}

export function getLabeledEvaluationDataset(): LabeledEvalSample[] {
  return [
    {
      id: 'eval-clean-pdf-01',
      filename: 'acme_cloud_inv_2026_101.pdf',
      description: 'Clean digital PDF invoice with exact subtotal + tax = total',
      expectSuccess: true,
      expectedValidationFlag: false,
      buildBuffer: () =>
        buildValidPdfBuffer([
          'INVOICE',
          'Invoice Number: INV-2026-101',
          'Invoice Date: 2026-11-15',
          'Supplier: Horizon Cloud Ltd',
          'Customer: Acme Financial Ops',
          'Currency: USD',
          '1. Compute Cluster Hosting | Qty: 2 | Unit Price: 500.00 | Line Total: 1000.00',
          '2. Managed PostgreSQL Storage | Qty: 1 | Unit Price: 200.00 | Line Total: 200.00',
          'Subtotal: 1200.00',
          'Tax: 180.00',
          'Total: 1380.00',
        ]),
      groundTruth: {
        invoice_number: 'INV-2026-101',
        invoice_date: '2026-11-15',
        supplier_name: 'Horizon Cloud Ltd',
        customer_name: 'Acme Financial Ops',
        subtotal: 1200,
        tax: 180,
        total: 1380,
        currency: 'USD',
      },
    },
    {
      id: 'eval-math-mismatch-pdf-02',
      filename: 'vertex_hardware_mismatch.pdf',
      description: 'Digital PDF with intentional arithmetic mismatch (subtotal + tax != total)',
      expectSuccess: true,
      expectedValidationFlag: true,
      buildBuffer: () =>
        buildValidPdfBuffer([
          'COMMERCIAL INVOICE',
          'Invoice Number: VTX-9004',
          'Invoice Date: 2026-11-20',
          'Supplier: Vertex Hardware Corp',
          'Customer: Acme Financial Ops',
          'Currency: USD',
          'Item: Workstation Laptop | Qty: 2 | Unit Price: 1000.00 | Line Total: 2000.00',
          'Subtotal: 2000.00',
          'Tax: 200.00',
          'Total: 2500.00',
        ]),
      groundTruth: {
        invoice_number: 'VTX-9004',
        invoice_date: '2026-11-20',
        supplier_name: 'Vertex Hardware Corp',
        customer_name: 'Acme Financial Ops',
        subtotal: 2000,
        tax: 200,
        total: 2500,
        currency: 'USD',
      },
    },
    {
      id: 'eval-missing-field-csv-03',
      filename: 'missing_tax_vendor.csv',
      description: 'CSV invoice export missing customer and tax fields',
      expectSuccess: true,
      expectedValidationFlag: true,
      buildBuffer: () =>
        Buffer.from(
          [
            'invoice_number,invoice_date,supplier_name,description,quantity,unit_price,line_total,subtotal,total,currency',
            'CSV-4410,2026-12-01,Nordic Logistics AS,Freight Forwarding,3,400.00,1200.00,1200.00,1200.00,EUR',
          ].join('\n'),
          'utf8'
        ),
      groundTruth: {
        invoice_number: 'CSV-4410',
        invoice_date: '2026-12-01',
        supplier_name: 'Nordic Logistics AS',
        customer_name: null,
        subtotal: 1200,
        tax: null,
        total: 1200,
        currency: 'EUR',
      },
    },
    {
      id: 'eval-multisheet-xlsx-04',
      filename: 'office_supply_multisheet.xlsx',
      description: 'Multi-sheet XLSX workbook with summary and line-item worksheets',
      expectSuccess: true,
      expectedValidationFlag: false,
      buildBuffer: () => {
        const wb = XLSX.utils.book_new();
        const summary = XLSX.utils.aoa_to_sheet([
          ['Invoice Number', 'Invoice Date', 'Supplier', 'Customer', 'Subtotal', 'Tax', 'Total', 'Currency'],
          ['XLS-772', '2026-12-05', 'Apex Paper Co', 'Acme Financial Ops', 500, 50, 550, 'USD'],
        ]);
        const items = XLSX.utils.aoa_to_sheet([
          ['Description', 'Quantity', 'Unit Price', 'Line Total'],
          ['A4 Archival Paper Case', 10, 50, 500],
        ]);
        XLSX.utils.book_append_sheet(wb, summary, 'Summary');
        XLSX.utils.book_append_sheet(wb, items, 'LineItems');
        return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
      },
      groundTruth: {
        invoice_number: 'XLS-772',
        invoice_date: '2026-12-05',
        supplier_name: 'Apex Paper Co',
        customer_name: 'Acme Financial Ops',
        subtotal: 500,
        tax: 50,
        total: 550,
        currency: 'USD',
      },
    },
    {
      id: 'eval-corrupt-pdf-05',
      filename: 'corrupted_payload.pdf',
      description: 'Corrupted file failing PDF magic-byte validation',
      expectSuccess: false,
      expectedValidationFlag: false,
      buildBuffer: () => Buffer.from('NOT_A_REAL_PDF_BINARY_CORRUPT_HEADER', 'utf8'),
    },
  ];
}

function normVal(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') return v.toFixed(2);
  return String(v).trim().toLowerCase();
}

export async function runBenchmarkEvaluation(organizationId: string) {
  const dataset = getLabeledEvaluationDataset();
  const provider = getExtractionProvider();

  if (
    provider.name === 'gemini' &&
    (!process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY === 'MY_GEMINI_API_KEY')
  ) {
    throw new Error('GEMINI_API_KEY is not configured. Configure GEMINI_API_KEY in Settings > Secrets before running the live evaluation benchmark.');
  }

  let totalFields = 0;
  let matchedFields = 0;
  let totalInvoices = 0;
  let exactInvoices = 0;
  let validationCorrect = 0;
  let validationComparable = 0;
  let successCount = 0;
  let failureCount = 0;
  const latencies: number[] = [];
  const sampleReports: Array<Record<string, unknown>> = [];

  for (const sample of dataset) {
    const start = Date.now();
    try {
      const buf = sample.buildBuffer();
      const parsed = await processDocumentBuffer({
        buffer: buf,
        filename: sample.filename,
      });

      const extracted = await provider.extractInvoice({
        text: parsed.fullText,
        filename: sample.filename,
        ocrConfidence: parsed.averageOcrConfidence,
      });

      const p = extracted.payload;
      const valResult = validateInvoiceDeterministically(
        {
          id: sample.id,
          document_id: sample.id,
          organization_id: organizationId,
          invoice_number: p.invoice_number,
          invoice_date: p.invoice_date,
          supplier_name: p.supplier_name,
          customer_name: p.customer_name,
          subtotal_cents: toCents(p.subtotal),
          tax_cents: toCents(p.tax),
          discount_cents: toCents(p.discount ?? 0) ?? 0,
          additional_charges_cents: toCents(p.additional_charges ?? 0) ?? 0,
          total_cents: toCents(p.total),
          currency: p.currency,
          uncertain_fields: p.uncertain_fields,
          line_items: p.line_items.map((l) => ({
            description: l.description,
            quantity_scaled: toScaledQty(l.quantity),
            unit_price_cents: toCents(l.unit_price),
            tax_rate_bps: l.tax_rate !== null && l.tax_rate !== undefined ? Math.round(l.tax_rate * 100) : null,
            line_total_cents: toCents(l.line_total),
            page_reference: l.page_reference ?? 1,
          })),
        },
        2
      );

      const elapsed = Date.now() - start;
      latencies.push(elapsed);
      successCount += 1;

      let sampleMatchedFields = 0;
      let sampleTotalFields = 0;
      if (sample.groundTruth) {
        totalInvoices += 1;
        const fields: Array<keyof typeof sample.groundTruth> = [
          'invoice_number',
          'invoice_date',
          'supplier_name',
          'customer_name',
          'subtotal',
          'tax',
          'total',
          'currency',
        ];
        for (const f of fields) {
          totalFields += 1;
          sampleTotalFields += 1;
          if (normVal(p[f]) === normVal(sample.groundTruth[f])) {
            matchedFields += 1;
            sampleMatchedFields += 1;
          }
        }
        if (sampleMatchedFields === sampleTotalFields) {
          exactInvoices += 1;
        }
      }

      validationComparable += 1;
      if (valResult.requiresManualReview === sample.expectedValidationFlag) {
        validationCorrect += 1;
      }

      sampleReports.push({
        id: sample.id,
        filename: sample.filename,
        description: sample.description,
        status: sample.expectSuccess ? 'PASS' : 'UNEXPECTED_SUCCESS',
        latency_ms: elapsed,
        field_matches: `${sampleMatchedFields}/${sampleTotalFields}`,
        expected_validation_flag: sample.expectedValidationFlag,
        actual_validation_flag: valResult.requiresManualReview,
        validation_issues: valResult.issues.map((i) => i.rule_code),
      });
    } catch (err) {
      const elapsed = Date.now() - start;
      latencies.push(elapsed);
      failureCount += 1;
      const expectedFailure = !sample.expectSuccess;

      sampleReports.push({
        id: sample.id,
        filename: sample.filename,
        description: sample.description,
        status: expectedFailure ? 'EXPECTED_FAILURE_CAUGHT' : 'ERROR',
        latency_ms: elapsed,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const fieldAccuracy = totalFields > 0 ? Number(((matchedFields / totalFields) * 100).toFixed(2)) : 0;
  const invoiceAccuracy = totalInvoices > 0 ? Number(((exactInvoices / totalInvoices) * 100).toFixed(2)) : 0;
  const validationAccuracy =
    validationComparable > 0 ? Number(((validationCorrect / validationComparable) * 100).toFixed(2)) : 0;
  const avgMs =
    latencies.length > 0 ? Number((latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(1)) : 0;
  const successRate = Number(((successCount / dataset.length) * 100).toFixed(2));
  const failureRate = Number(((failureCount / dataset.length) * 100).toFixed(2));

  const runId = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO evaluation_runs
      (id, organization_id, dataset_name, total_samples, field_accuracy, invoice_accuracy, validation_accuracy, avg_processing_ms, success_rate, failure_rate, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    runId,
    organizationId,
    'DocLedger Labeled Multi-Format Corpus v1',
    dataset.length,
    fieldAccuracy,
    invoiceAccuracy,
    validationAccuracy,
    avgMs,
    successRate,
    failureRate,
    JSON.stringify(sampleReports),
    now
  );

  return {
    id: runId,
    dataset_name: 'DocLedger Labeled Multi-Format Corpus v1',
    total_samples: dataset.length,
    field_accuracy: fieldAccuracy,
    invoice_accuracy: invoiceAccuracy,
    validation_accuracy: validationAccuracy,
    avg_processing_ms: avgMs,
    success_rate: successRate,
    failure_rate: failureRate,
    samples: sampleReports,
    created_at: now,
  };
}
