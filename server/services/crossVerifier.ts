import crypto from 'node:crypto';
import { db } from '../db.ts';
import { formatCentsStr } from '../types.ts';
import { normalizeMoneyToCents } from './validationEngine.ts';

export interface CrossFieldResult {
  field_name: string;
  primary_value: string | null;
  target_value: string | null;
  difference_value: string | null;
  status: 'MATCH' | 'CONFLICT' | 'MISSING' | 'POTENTIAL_DUPLICATE';
  notes: string;
}

function normalizeStr(v: string | null | undefined): string {
  return (v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeDateStr(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v).trim();
  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed) && /^\d{4}-\d{2}-\d{2}/.test(s) === false && /\d{4}/.test(s)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return s.slice(0, 10);
}

export function verifyPdfToPdf(params: {
  organizationId: string;
  userId: string;
  primaryDocId: string;
  targetDocIds: string[];
}) {
  if (!params.targetDocIds.length) {
    throw new Error('Select at least one target PDF document to compare.');
  }

  const primaryInv = db
    .prepare(
      `SELECT i.*, d.filename FROM invoices i JOIN documents d ON d.id = i.document_id
       WHERE i.document_id = ? AND i.organization_id = ?`
    )
    .get(params.primaryDocId, params.organizationId) as Record<string, unknown> | undefined;

  if (!primaryInv) {
    throw new Error('Primary PDF invoice data not found.');
  }

  const primaryLines = db
    .prepare('SELECT * FROM invoice_line_items WHERE invoice_id = ? ORDER BY line_order ASC')
    .all(primaryInv.id as string) as Array<Record<string, unknown>>;

  const createdVerifications = [];

  for (const targetId of params.targetDocIds) {
    if (targetId === params.primaryDocId) continue;
    const targetInv = db
      .prepare(
        `SELECT i.*, d.filename FROM invoices i JOIN documents d ON d.id = i.document_id
         WHERE i.document_id = ? AND i.organization_id = ?`
      )
      .get(targetId, params.organizationId) as Record<string, unknown> | undefined;

    if (!targetInv) {
      throw new Error(`Target document ${targetId} has no extracted invoice data.`);
    }

    const targetLines = db
      .prepare('SELECT * FROM invoice_line_items WHERE invoice_id = ? ORDER BY line_order ASC')
      .all(targetInv.id as string) as Array<Record<string, unknown>>;

    const results: CrossFieldResult[] = [];

    const textFields: Array<[string, string | null, string | null]> = [
      ['invoice_number', primaryInv.invoice_number as string | null, targetInv.invoice_number as string | null],
      ['supplier_name', primaryInv.supplier_name as string | null, targetInv.supplier_name as string | null],
      ['customer_name', primaryInv.customer_name as string | null, targetInv.customer_name as string | null],
      ['invoice_date', primaryInv.invoice_date as string | null, targetInv.invoice_date as string | null],
      ['currency', primaryInv.currency as string | null, targetInv.currency as string | null],
    ];

    for (const [field, pVal, tVal] of textFields) {
      if (!pVal && !tVal) {
        results.push({
          field_name: field,
          primary_value: null,
          target_value: null,
          difference_value: null,
          status: 'MISSING',
          notes: 'Missing in both documents.',
        });
      } else if (!pVal || !tVal) {
        results.push({
          field_name: field,
          primary_value: pVal,
          target_value: tVal,
          difference_value: null,
          status: 'MISSING',
          notes: !pVal ? 'Missing in primary PDF.' : 'Missing in target PDF.',
        });
      } else if (normalizeStr(pVal) === normalizeStr(tVal)) {
        results.push({
          field_name: field,
          primary_value: pVal,
          target_value: tVal,
          difference_value: '0',
          status: 'MATCH',
          notes: 'Exact normalized match.',
        });
      } else {
        results.push({
          field_name: field,
          primary_value: pVal,
          target_value: tVal,
          difference_value: null,
          status: 'CONFLICT',
          notes: 'Values differ between documents.',
        });
      }
    }

    const moneyFields: Array<[string, number | null, number | null]> = [
      ['subtotal', primaryInv.subtotal_cents as number | null, targetInv.subtotal_cents as number | null],
      ['tax', primaryInv.tax_cents as number | null, targetInv.tax_cents as number | null],
      ['total', primaryInv.total_cents as number | null, targetInv.total_cents as number | null],
    ];

    for (const [field, pCents, tCents] of moneyFields) {
      if (pCents === null || tCents === null) {
        results.push({
          field_name: field,
          primary_value: pCents !== null ? formatCentsStr(pCents) : null,
          target_value: tCents !== null ? formatCentsStr(tCents) : null,
          difference_value: null,
          status: 'MISSING',
          notes: 'Amount missing in one or both documents.',
        });
      } else {
        const diff = pCents - tCents;
        results.push({
          field_name: field,
          primary_value: formatCentsStr(pCents),
          target_value: formatCentsStr(tCents),
          difference_value: formatCentsStr(diff),
          status: Math.abs(diff) <= 2 ? 'MATCH' : 'CONFLICT',
          notes: Math.abs(diff) <= 2 ? 'Amounts match within rounding tolerance.' : `Delta of ${formatCentsStr(diff)}.`,
        });
      }
    }

    // Line items count & sum comparison
    const lineCountMatch = primaryLines.length === targetLines.length;
    results.push({
      field_name: 'line_items_count',
      primary_value: String(primaryLines.length),
      target_value: String(targetLines.length),
      difference_value: String(primaryLines.length - targetLines.length),
      status: lineCountMatch ? 'MATCH' : 'CONFLICT',
      notes: lineCountMatch ? 'Identical line-item counts.' : 'Line-item counts differ.',
    });

    const isPotentialDup =
      normalizeStr(primaryInv.invoice_number as string) !== '' &&
      normalizeStr(primaryInv.invoice_number as string) === normalizeStr(targetInv.invoice_number as string) &&
      normalizeStr(primaryInv.supplier_name as string) === normalizeStr(targetInv.supplier_name as string);

    if (isPotentialDup) {
      results.push({
        field_name: 'duplicate_risk',
        primary_value: String(primaryInv.invoice_number),
        target_value: String(targetInv.invoice_number),
        difference_value: null,
        status: 'POTENTIAL_DUPLICATE',
        notes: 'Same invoice number and supplier detected across both PDFs.',
      });
    }

    const matchCount = results.filter((r) => r.status === 'MATCH').length;
    const comparable = results.filter((r) => r.status !== 'POTENTIAL_DUPLICATE').length;
    const matchScore = comparable > 0 ? Number((matchCount / comparable).toFixed(3)) : 0;
    const overallStatus = results.some((r) => r.status === 'CONFLICT')
      ? 'MISMATCH'
      : results.some((r) => r.status === 'MISSING')
      ? 'PARTIAL_MATCH'
      : 'VERIFIED_MATCH';

    const verificationId = crypto.randomUUID();
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO cross_verifications
        (id, organization_id, mode, primary_document_id, target_document_id, column_mapping_json, status, match_score, summary_json, created_by, created_at)
       VALUES (?, ?, 'pdf_pdf', ?, ?, '{}', ?, ?, ?, ?, ?)`
    ).run(
      verificationId,
      params.organizationId,
      params.primaryDocId,
      targetId,
      overallStatus,
      matchScore,
      JSON.stringify({
        primary_filename: primaryInv.filename,
        target_filename: targetInv.filename,
        potential_duplicate: isPotentialDup,
      }),
      params.userId,
      now
    );

    const insRes = db.prepare(
      `INSERT INTO verification_results (id, cross_verification_id, field_name, primary_value, target_value, difference_value, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const r of results) {
      insRes.run(
        crypto.randomUUID(),
        verificationId,
        r.field_name,
        r.primary_value,
        r.target_value,
        r.difference_value,
        r.status,
        r.notes
      );
    }

    createdVerifications.push({
      id: verificationId,
      mode: 'pdf_pdf',
      status: overallStatus,
      match_score: matchScore,
      primary_filename: primaryInv.filename,
      target_filename: targetInv.filename,
      potential_duplicate: isPotentialDup,
      results,
    });
  }

  return createdVerifications;
}

export interface PdfExcelMapping {
  sheet_name?: string;
  invoice_number?: string;
  supplier_name?: string;
  invoice_date?: string;
  subtotal?: string;
  tax?: string;
  total?: string;
  currency?: string;
}

export function verifyPdfToExcel(params: {
  organizationId: string;
  userId: string;
  pdfDocumentId: string;
  excelDocumentId: string;
  columnMapping: PdfExcelMapping;
}) {
  const pdfInv = db
    .prepare(
      `SELECT i.*, d.filename FROM invoices i JOIN documents d ON d.id = i.document_id
       WHERE i.document_id = ? AND i.organization_id = ?`
    )
    .get(params.pdfDocumentId, params.organizationId) as Record<string, unknown> | undefined;

  if (!pdfInv) {
    throw new Error('Processed PDF invoice not found.');
  }

  const excelTextRow = db
    .prepare(
      `SELECT et.structured_json, d.filename FROM extracted_texts et
       JOIN documents d ON d.id = et.document_id
       WHERE et.document_id = ? AND d.organization_id = ?`
    )
    .get(params.excelDocumentId, params.organizationId) as
    | { structured_json: string; filename: string }
    | undefined;

  if (!excelTextRow) {
    throw new Error('Processed spreadsheet data not found.');
  }

  const structured = JSON.parse(excelTextRow.structured_json || '{}') as {
    sheets?: Array<{ sheetName: string; headers: string[]; rows: Array<Record<string, unknown>> }>;
  };
  const sheets = structured.sheets ?? [];
  if (!sheets.length) {
    throw new Error('Spreadsheet has no parsed worksheets.');
  }

  const targetSheet =
    (params.columnMapping.sheet_name
      ? sheets.find((s) => s.sheetName === params.columnMapping.sheet_name)
      : sheets[0]) ?? sheets[0];

  const invCol = params.columnMapping.invoice_number;
  const supCol = params.columnMapping.supplier_name;

  // Match row by invoice_number first, fallback to supplier + total
  let matchedRow: Record<string, unknown> | undefined;
  const pdfInvNo = normalizeStr(pdfInv.invoice_number as string | null);

  if (invCol && pdfInvNo) {
    matchedRow = targetSheet.rows.find((row) => normalizeStr(String(row[invCol] ?? '')) === pdfInvNo);
  }
  if (!matchedRow && supCol && pdfInv.supplier_name) {
    const pdfSup = normalizeStr(pdfInv.supplier_name as string);
    matchedRow = targetSheet.rows.find((row) => normalizeStr(String(row[supCol] ?? '')) === pdfSup);
  }

  const results: CrossFieldResult[] = [];
  if (!matchedRow) {
    results.push({
      field_name: 'record_lookup',
      primary_value: (pdfInv.invoice_number as string | null) ?? (pdfInv.supplier_name as string | null),
      target_value: null,
      difference_value: null,
      status: 'MISSING',
      notes: `No matching ledger row found in sheet "${targetSheet.sheetName}".`,
    });
  } else {
    const compareText = (field: string, pdfVal: unknown, colName?: string, isDate = false) => {
      if (!colName) return;
      const rawExcel = matchedRow?.[colName];
      const pStr = isDate ? normalizeDateStr(pdfVal) : normalizeStr(pdfVal ? String(pdfVal) : '');
      const eStr = isDate ? normalizeDateStr(rawExcel) : normalizeStr(rawExcel ? String(rawExcel) : '');
      if (!pStr && !eStr) {
        results.push({ field_name: field, primary_value: null, target_value: null, difference_value: null, status: 'MISSING', notes: 'Missing in both.' });
      } else if (!pStr || !eStr) {
        results.push({ field_name: field, primary_value: pStr || null, target_value: eStr || null, difference_value: null, status: 'MISSING', notes: 'Missing in one source.' });
      } else {
        results.push({
          field_name: field,
          primary_value: pdfVal ? String(pdfVal) : null,
          target_value: rawExcel ? String(rawExcel) : null,
          difference_value: pStr === eStr ? '0' : null,
          status: pStr === eStr ? 'MATCH' : 'CONFLICT',
          notes: pStr === eStr ? 'Normalized match.' : `Column "${colName}" value differs from PDF.`,
        });
      }
    };

    const compareMoney = (field: string, pdfCents: number | null, colName?: string) => {
      if (!colName) return;
      const rawExcel = matchedRow?.[colName];
      const excelCents = normalizeMoneyToCents(rawExcel);
      if (pdfCents === null || excelCents === null) {
        results.push({
          field_name: field,
          primary_value: pdfCents !== null ? formatCentsStr(pdfCents) : null,
          target_value: excelCents !== null ? formatCentsStr(excelCents) : null,
          difference_value: null,
          status: 'MISSING',
          notes: 'Numeric value missing or unparseable.',
        });
      } else {
        const diff = pdfCents - excelCents;
        results.push({
          field_name: field,
          primary_value: formatCentsStr(pdfCents),
          target_value: formatCentsStr(excelCents),
          difference_value: formatCentsStr(diff),
          status: Math.abs(diff) <= 2 ? 'MATCH' : 'CONFLICT',
          notes: Math.abs(diff) <= 2 ? 'Exact match within tolerance.' : `Spreadsheet "${colName}" variance: ${formatCentsStr(diff)}.`,
        });
      }
    };

    compareText('invoice_number', pdfInv.invoice_number, params.columnMapping.invoice_number);
    compareText('supplier_name', pdfInv.supplier_name, params.columnMapping.supplier_name);
    compareText('invoice_date', pdfInv.invoice_date, params.columnMapping.invoice_date, true);
    compareText('currency', pdfInv.currency, params.columnMapping.currency);
    compareMoney('subtotal', pdfInv.subtotal_cents as number | null, params.columnMapping.subtotal);
    compareMoney('tax', pdfInv.tax_cents as number | null, params.columnMapping.tax);
    compareMoney('total', pdfInv.total_cents as number | null, params.columnMapping.total);
  }

  const matchCount = results.filter((r) => r.status === 'MATCH').length;
  const matchScore = results.length > 0 ? Number((matchCount / results.length).toFixed(3)) : 0;
  const status = !matchedRow
    ? 'NOT_FOUND_IN_LEDGER'
    : results.some((r) => r.status === 'CONFLICT')
    ? 'MISMATCH'
    : results.some((r) => r.status === 'MISSING')
    ? 'PARTIAL_MATCH'
    : 'VERIFIED_MATCH';

  const verificationId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO cross_verifications
      (id, organization_id, mode, primary_document_id, target_document_id, column_mapping_json, status, match_score, summary_json, created_by, created_at)
     VALUES (?, ?, 'pdf_excel', ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    verificationId,
    params.organizationId,
    params.pdfDocumentId,
    params.excelDocumentId,
    JSON.stringify(params.columnMapping),
    status,
    matchScore,
    JSON.stringify({
      primary_filename: pdfInv.filename,
      target_filename: excelTextRow.filename,
      sheet_name: targetSheet.sheetName,
      matched_row_number: matchedRow?.__row_number ?? null,
    }),
    params.userId,
    new Date().toISOString()
  );

  const insRes = db.prepare(
    `INSERT INTO verification_results (id, cross_verification_id, field_name, primary_value, target_value, difference_value, status, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const r of results) {
    insRes.run(
      crypto.randomUUID(),
      verificationId,
      r.field_name,
      r.primary_value,
      r.target_value,
      r.difference_value,
      r.status,
      r.notes
    );
  }

  return {
    id: verificationId,
    mode: 'pdf_excel',
    status,
    match_score: matchScore,
    primary_filename: pdfInv.filename,
    target_filename: excelTextRow.filename,
    sheet_name: targetSheet.sheetName,
    matched_row_number: matchedRow?.__row_number ?? null,
    results,
  };
}
