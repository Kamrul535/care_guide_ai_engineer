import crypto from 'node:crypto';
import { db } from '../db.ts';
import {
  formatCentsStr,
  multiplyQtyPriceCents,
  toCents,
  toScaledQty,
} from '../types.ts';

export interface ValidationIssue {
  rule_code: string;
  severity: 'error' | 'warning';
  field_name: string;
  expected_value: string | null;
  actual_value: string | null;
  difference_value: string | null;
  page_reference: number | null;
  message: string;
}

export interface InvoiceRecordForValidation {
  id: string;
  document_id: string;
  organization_id: string;
  invoice_number: string | null;
  invoice_date: string | null;
  supplier_name: string | null;
  customer_name: string | null;
  subtotal_cents: number | null;
  tax_cents: number | null;
  discount_cents: number | null;
  additional_charges_cents: number | null;
  total_cents: number | null;
  currency: string | null;
  uncertain_fields: string[];
  line_items: Array<{
    description: string | null;
    quantity_scaled: number | null;
    unit_price_cents: number | null;
    tax_rate_bps: number | null;
    line_total_cents: number | null;
    page_reference: number | null;
  }>;
}

export function validateInvoiceDeterministically(
  invoice: InvoiceRecordForValidation,
  toleranceCents = 2,
  documentSha256?: string
): { issues: ValidationIssue[]; requiresManualReview: boolean } {
  const issues: ValidationIssue[] = [];

  // 1. Required field validation
  const requiredFields: Array<[string, unknown]> = [
    ['invoice_number', invoice.invoice_number],
    ['invoice_date', invoice.invoice_date],
    ['supplier_name', invoice.supplier_name],
    ['customer_name', invoice.customer_name],
    ['currency', invoice.currency],
    ['subtotal', invoice.subtotal_cents],
    ['tax', invoice.tax_cents],
    ['total', invoice.total_cents],
  ];

  for (const [field, val] of requiredFields) {
    if (val === null || val === undefined || String(val).trim() === '') {
      issues.push({
        rule_code: 'MISSING_REQUIRED_FIELD',
        severity: field === 'customer_name' || field === 'tax' ? 'warning' : 'error',
        field_name: field,
        expected_value: 'Non-empty value',
        actual_value: 'null',
        difference_value: null,
        page_reference: 1,
        message: `Required field "${field}" is missing or could not be reliably extracted.`,
      });
    }
  }

  // 2. Uncertain AI fields flagged for review
  for (const uncertainField of invoice.uncertain_fields) {
    issues.push({
      rule_code: 'UNCERTAIN_EXTRACTION',
      severity: 'warning',
      field_name: uncertainField,
      expected_value: 'High-confidence extraction',
      actual_value: 'Marked uncertain by extractor',
      difference_value: null,
      page_reference: 1,
      message: `Field "${uncertainField}" was flagged as uncertain due to low legibility or ambiguity.`,
    });
  }

  // 3. Negative / invalid numeric value checks
  const numericChecks: Array<[string, number | null]> = [
    ['subtotal', invoice.subtotal_cents],
    ['tax', invoice.tax_cents],
    ['total', invoice.total_cents],
  ];
  for (const [field, cents] of numericChecks) {
    if (cents !== null && cents < 0) {
      issues.push({
        rule_code: 'NEGATIVE_AMOUNT',
        severity: 'error',
        field_name: field,
        expected_value: '>= 0.00',
        actual_value: formatCentsStr(cents),
        difference_value: formatCentsStr(cents),
        page_reference: 1,
        message: `Field "${field}" has a negative value (${formatCentsStr(cents)}). Verify if credit note.`,
      });
    }
  }

  // 4. Line item math: Quantity * Unit Price == Line Total
  let sumLineTotalsCents = 0;
  let allLinesHaveTotals = invoice.line_items.length > 0;

  invoice.line_items.forEach((item, index) => {
    if (item.line_total_cents === null) {
      allLinesHaveTotals = false;
    } else {
      sumLineTotalsCents += item.line_total_cents;
    }

    if (
      item.quantity_scaled !== null &&
      item.unit_price_cents !== null &&
      item.line_total_cents !== null
    ) {
      const expectedLineCents = multiplyQtyPriceCents(item.quantity_scaled, item.unit_price_cents);
      const diff = item.line_total_cents - expectedLineCents;
      if (Math.abs(diff) > toleranceCents) {
        issues.push({
          rule_code: 'LINE_ITEM_CALCULATION_MISMATCH',
          severity: 'error',
          field_name: `line_items[${index}].line_total`,
          expected_value: formatCentsStr(expectedLineCents),
          actual_value: formatCentsStr(item.line_total_cents),
          difference_value: formatCentsStr(diff),
          page_reference: item.page_reference ?? 1,
          message: `Line item #${index + 1} (${item.description ?? 'Unnamed'}): quantity × unit_price = ${formatCentsStr(expectedLineCents)}, but extracted line_total is ${formatCentsStr(item.line_total_cents)}.`,
        });
      }
    }
  });

  // 5. Subtotal vs sum of line items
  if (allLinesHaveTotals && invoice.subtotal_cents !== null) {
    const subDiff = invoice.subtotal_cents - sumLineTotalsCents;
    if (Math.abs(subDiff) > toleranceCents) {
      issues.push({
        rule_code: 'SUBTOTAL_LINE_ITEMS_MISMATCH',
        severity: 'error',
        field_name: 'subtotal',
        expected_value: formatCentsStr(sumLineTotalsCents),
        actual_value: formatCentsStr(invoice.subtotal_cents),
        difference_value: formatCentsStr(subDiff),
        page_reference: 1,
        message: `Sum of line items (${formatCentsStr(sumLineTotalsCents)}) differs from subtotal (${formatCentsStr(invoice.subtotal_cents)}) by ${formatCentsStr(subDiff)}.`,
      });
    }
  }

  // 6. Total = Subtotal + Tax - Discount + Additional Charges
  if (invoice.subtotal_cents !== null && invoice.total_cents !== null) {
    const taxCents = invoice.tax_cents ?? 0;
    const discountCents = invoice.discount_cents ?? 0;
    const chargesCents = invoice.additional_charges_cents ?? 0;
    const expectedTotalCents = invoice.subtotal_cents + taxCents - discountCents + chargesCents;
    const totalDiff = invoice.total_cents - expectedTotalCents;

    if (Math.abs(totalDiff) > toleranceCents) {
      issues.push({
        rule_code: 'TOTAL_FORMULA_MISMATCH',
        severity: 'error',
        field_name: 'total',
        expected_value: formatCentsStr(expectedTotalCents),
        actual_value: formatCentsStr(invoice.total_cents),
        difference_value: formatCentsStr(totalDiff),
        page_reference: 1,
        message: `Subtotal + Tax - Discount + Charges = ${formatCentsStr(expectedTotalCents)}, but extracted total is ${formatCentsStr(invoice.total_cents)} (diff ${formatCentsStr(totalDiff)}).`,
      });
    }
  }

  // 7. Duplicate Invoice Detection (Exact & Potential, org-scoped across invoice documents, never false-positiving against spreadsheet ledgers)
  if (invoice.invoice_number && invoice.invoice_number.trim()) {
    const exactDup = db
      .prepare(
        `SELECT i.document_id, d.filename, i.supplier_name, i.total_cents
         FROM invoices i
         JOIN documents d ON d.id = i.document_id
         WHERE i.organization_id = ?
           AND i.document_id != ?
           AND d.file_type != 'spreadsheet'
           AND LOWER(TRIM(i.invoice_number)) = LOWER(TRIM(?))
           AND LOWER(TRIM(COALESCE(i.supplier_name, ''))) = LOWER(TRIM(COALESCE(?, '')))
         LIMIT 1`
      )
      .get(
        invoice.organization_id,
        invoice.document_id,
        invoice.invoice_number,
        invoice.supplier_name
      ) as { document_id: string; filename: string; supplier_name: string | null; total_cents: number | null } | undefined;

    if (exactDup) {
      issues.push({
        rule_code: 'DUPLICATE_INVOICE_EXACT',
        severity: 'error',
        field_name: 'invoice_number',
        expected_value: 'Unique invoice_number per supplier',
        actual_value: `${invoice.invoice_number} (matches ${exactDup.filename})`,
        difference_value: null,
        page_reference: 1,
        message: `Exact duplicate invoice detected: ${invoice.invoice_number} from "${invoice.supplier_name}" already exists in "${exactDup.filename}".`,
      });
    } else if (invoice.supplier_name && invoice.invoice_date && invoice.total_cents !== null) {
      const potentialDup = db
        .prepare(
          `SELECT i.document_id, d.filename, i.invoice_number
           FROM invoices i
           JOIN documents d ON d.id = i.document_id
           WHERE i.organization_id = ?
             AND i.document_id != ?
             AND d.file_type != 'spreadsheet'
             AND LOWER(TRIM(COALESCE(i.supplier_name, ''))) = LOWER(TRIM(?))
             AND i.invoice_date = ?
             AND i.total_cents = ?
           LIMIT 1`
        )
        .get(
          invoice.organization_id,
          invoice.document_id,
          invoice.supplier_name,
          invoice.invoice_date,
          invoice.total_cents
        ) as { document_id: string; filename: string; invoice_number: string | null } | undefined;

      if (potentialDup) {
        issues.push({
          rule_code: 'DUPLICATE_INVOICE_POTENTIAL',
          severity: 'warning',
          field_name: 'total',
          expected_value: 'Distinct supplier/date/total record',
          actual_value: `${formatCentsStr(invoice.total_cents)} on ${invoice.invoice_date} (matches ${potentialDup.filename})`,
          difference_value: null,
          page_reference: 1,
          message: `Potential duplicate detected: same supplier, date (${invoice.invoice_date}), and total (${formatCentsStr(invoice.total_cents)}) as "${potentialDup.filename}".`,
        });
      }
    }
  }

  // 8. Duplicate binary file SHA-256 check
  if (documentSha256) {
    const hashDup = db
      .prepare(
        `SELECT id, filename FROM documents
         WHERE organization_id = ? AND id != ? AND sha256 = ?
         LIMIT 1`
      )
      .get(invoice.organization_id, invoice.document_id, documentSha256) as
      | { id: string; filename: string }
      | undefined;

    if (hashDup) {
      issues.push({
        rule_code: 'DUPLICATE_FILE_HASH',
        severity: 'warning',
        field_name: 'document',
        expected_value: 'Unique file SHA-256',
        actual_value: `Identical binary hash to ${hashDup.filename}`,
        difference_value: null,
        page_reference: null,
        message: `Uploaded file has identical SHA-256 hash to existing document "${hashDup.filename}".`,
      });
    }
  }

  const requiresManualReview = issues.length > 0;
  return { issues, requiresManualReview };
}

export function persistValidationResults(
  documentId: string,
  invoiceId: string,
  issues: ValidationIssue[]
): void {
  const now = new Date().toISOString();
  db.prepare('DELETE FROM validation_errors WHERE document_id = ?').run(documentId);

  const insert = db.prepare(
    `INSERT INTO validation_errors
      (id, document_id, invoice_id, rule_code, severity, field_name, expected_value, actual_value, difference_value, page_reference, message, resolved, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  );

  for (const issue of issues) {
    insert.run(
      crypto.randomUUID(),
      documentId,
      invoiceId,
      issue.rule_code,
      issue.severity,
      issue.field_name,
      issue.expected_value,
      issue.actual_value,
      issue.difference_value,
      issue.page_reference,
      issue.message,
      now
    );
  }
}

export function loadInvoiceForValidation(documentId: string, organizationId: string): InvoiceRecordForValidation | null {
  const inv = db
    .prepare(
      `SELECT * FROM invoices WHERE document_id = ? AND organization_id = ?`
    )
    .get(documentId, organizationId) as Record<string, unknown> | undefined;
  if (!inv) return null;

  const lines = db
    .prepare(
      `SELECT description, quantity_scaled, unit_price_cents, tax_rate_bps, line_total_cents, page_reference
       FROM invoice_line_items WHERE invoice_id = ? ORDER BY line_order ASC`
    )
    .all(inv.id as string) as Array<Record<string, unknown>>;

  return {
    id: inv.id as string,
    document_id: inv.document_id as string,
    organization_id: inv.organization_id as string,
    invoice_number: (inv.invoice_number as string | null) ?? null,
    invoice_date: (inv.invoice_date as string | null) ?? null,
    supplier_name: (inv.supplier_name as string | null) ?? null,
    customer_name: (inv.customer_name as string | null) ?? null,
    subtotal_cents: (inv.subtotal_cents as number | null) ?? null,
    tax_cents: (inv.tax_cents as number | null) ?? null,
    discount_cents: (inv.discount_cents as number | null) ?? 0,
    additional_charges_cents: (inv.additional_charges_cents as number | null) ?? 0,
    total_cents: (inv.total_cents as number | null) ?? null,
    currency: (inv.currency as string | null) ?? null,
    uncertain_fields: JSON.parse((inv.uncertain_fields_json as string) || '[]'),
    line_items: lines.map((l) => ({
      description: (l.description as string | null) ?? null,
      quantity_scaled: (l.quantity_scaled as number | null) ?? null,
      unit_price_cents: (l.unit_price_cents as number | null) ?? null,
      tax_rate_bps: (l.tax_rate_bps as number | null) ?? null,
      line_total_cents: (l.line_total_cents as number | null) ?? null,
      page_reference: (l.page_reference as number | null) ?? null,
    })),
  };
}

export function normalizeMoneyToCents(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return toCents(raw);
  const cleaned = String(raw).replace(/[^0-9.-]/g, '').trim();
  return toCents(cleaned);
}

export function normalizeQtyScaled(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return toScaledQty(raw);
  const cleaned = String(raw).replace(/[^0-9.-]/g, '').trim();
  return toScaledQty(cleaned);
}

export interface SpreadsheetSheetLike {
  sheetName: string;
  headers: string[];
  rows: Array<Record<string, unknown>>;
}

function findHeaderKey(headers: string[], patterns: RegExp[]): string | null {
  for (const pat of patterns) {
    const match = headers.find((h) => pat.test(h.trim()));
    if (match) return match;
  }
  return null;
}

export function detectMultiInvoiceLedgerSheet(sheets: SpreadsheetSheetLike[]): {
  summarySheet: SpreadsheetSheetLike;
  invCol: string;
  lineItemsSheet?: SpreadsheetSheetLike;
} | null {
  for (const sheet of sheets) {
    if (sheet.rows.length < 2) continue;
    const invCol = findHeaderKey(sheet.headers, [
      /^(invoice[_\s-]*(no|num|number)|inv[_\s-]*(no|num|number))$/i,
      /^invoice$/i,
    ]);
    const totalCol = findHeaderKey(sheet.headers, [/^(grand[_\s-]*)?total$/i, /^amount$/i]);
    if (!invCol || !totalCol) continue;

    const distinctInvoices = new Set(
      sheet.rows
        .map((r) => String(r[invCol] ?? '').trim().toLowerCase())
        .filter((v) => v.length > 0 && v !== 'null')
    );
    if (distinctInvoices.size >= 2) {
      const lineItemsSheet = sheets.find((s) => {
        if (s === sheet || s.rows.length === 0) return false;
        const sInv = findHeaderKey(s.headers, [/^(invoice[_\s-]*(no|num|number)|inv[_\s-]*(no|num|number))$/i]);
        const sLineTotal = findHeaderKey(s.headers, [/^line[_\s-]*total$/i, /^amount$/i, /^total$/i]);
        return Boolean(sInv && sLineTotal);
      });
      return { summarySheet: sheet, invCol, lineItemsSheet };
    }
  }
  return null;
}

export function validateSpreadsheetLedgerDeterministically(params: {
  sheets: SpreadsheetSheetLike[];
  documentId: string;
  organizationId: string;
  toleranceCents?: number;
  documentSha256?: string;
}): { isLedger: boolean; issues: ValidationIssue[]; requiresManualReview: boolean } {
  const detected = detectMultiInvoiceLedgerSheet(params.sheets);
  if (!detected) {
    return { isLedger: false, issues: [], requiresManualReview: false };
  }

  const tolerance = params.toleranceCents ?? 2;
  const { summarySheet, invCol, lineItemsSheet } = detected;
  const headers = summarySheet.headers;

  const dateCol = findHeaderKey(headers, [/invoice[_\s-]*date/i, /^date$/i]);
  const supplierCol = findHeaderKey(headers, [/supplier/i, /vendor/i, /seller/i]);
  const customerCol = findHeaderKey(headers, [/customer/i, /buyer/i, /client/i]);
  const subCol = findHeaderKey(headers, [/sub[_\s-]*total/i]);
  const taxCol = findHeaderKey(headers, [/^tax/i, /vat/i, /gst/i]);
  const discCol = findHeaderKey(headers, [/discount/i]);
  const chargesCol = findHeaderKey(headers, [/charge/i, /shipping/i, /fee/i]);
  const totalCol = findHeaderKey(headers, [/^(grand[_\s-]*)?total$/i, /^amount$/i]);
  const currCol = findHeaderKey(headers, [/currency/i, /^curr$/i]);

  const issues: ValidationIssue[] = [];
  const seenKeys = new Map<string, number>();

  summarySheet.rows.forEach((row, idx) => {
    const rowNo = typeof row.__row_number === 'number' ? row.__row_number : idx + 2;
    const invNo = String(row[invCol] ?? '').trim();
    const supplier = supplierCol ? String(row[supplierCol] ?? '').trim() : '';
    const customer = customerCol ? String(row[customerCol] ?? '').trim() : '';
    const invDate = dateCol ? String(row[dateCol] ?? '').trim() : '';
    const currency = currCol ? String(row[currCol] ?? '').trim() : '';
    const rowLabel = invNo ? `Row ${rowNo} (${invNo})` : `Row ${rowNo}`;

    // 1. Internal duplicate detection within spreadsheet ledger
    if (invNo) {
      const dupKey = `${invNo.toLowerCase()}::${supplier.toLowerCase()}`;
      const firstRow = seenKeys.get(dupKey);
      if (firstRow !== undefined) {
        issues.push({
          rule_code: 'DUPLICATE_INVOICE_IN_LEDGER',
          severity: 'error',
          field_name: invCol,
          expected_value: `Unique invoice per supplier in ${summarySheet.sheetName}`,
          actual_value: `${invNo} (first seen at Row ${firstRow}, repeated at Row ${rowNo})`,
          difference_value: null,
          page_reference: 1,
          message: `${rowLabel}: Duplicate invoice "${invNo}" from "${supplier || 'Unknown'}" already appears at Row ${firstRow} in "${summarySheet.sheetName}".`,
        });
      } else {
        seenKeys.set(dupKey, rowNo);
      }
    }

    // 2. Per-row missing required fields
    const checks: Array<[string, string | null, string]> = [
      ['invoice_number', invCol, invNo],
      ...(dateCol ? [['invoice_date', dateCol, invDate] as [string, string, string]] : []),
      ...(supplierCol ? [['supplier_name', supplierCol, supplier] as [string, string, string]] : []),
      ...(customerCol ? [['customer_name', customerCol, customer] as [string, string, string]] : []),
      ...(currCol ? [['currency', currCol, currency] as [string, string, string]] : []),
    ];
    for (const [label, colName, val] of checks) {
      if (!val || val.toLowerCase() === 'null') {
        issues.push({
          rule_code: 'MISSING_REQUIRED_FIELD',
          severity: label === 'customer_name' ? 'warning' : 'error',
          field_name: `${colName} (Row ${rowNo})`,
          expected_value: 'Non-empty value',
          actual_value: 'empty',
          difference_value: null,
          page_reference: 1,
          message: `${rowLabel}: Required field "${label}" is missing.`,
        });
      }
    }

    // 3. Per-row arithmetic checks
    const subCents = subCol ? normalizeMoneyToCents(row[subCol]) : null;
    const taxCents = taxCol ? normalizeMoneyToCents(row[taxCol]) : null;
    const discCents = discCol ? normalizeMoneyToCents(row[discCol]) ?? 0 : 0;
    const chargesCents = chargesCol ? normalizeMoneyToCents(row[chargesCol]) ?? 0 : 0;
    const totalCents = totalCol ? normalizeMoneyToCents(row[totalCol]) : null;

    if (subCents !== null && totalCents !== null) {
      const expectedTotal = subCents + (taxCents ?? 0) - discCents + chargesCents;
      const diff = totalCents - expectedTotal;
      if (Math.abs(diff) > tolerance) {
        issues.push({
          rule_code: 'TOTAL_FORMULA_MISMATCH',
          severity: 'error',
          field_name: `total (Row ${rowNo})`,
          expected_value: formatCentsStr(expectedTotal),
          actual_value: formatCentsStr(totalCents),
          difference_value: formatCentsStr(diff),
          page_reference: 1,
          message: `${rowLabel}: Subtotal + Tax - Discount + Charges = ${formatCentsStr(expectedTotal)}, but row total is ${formatCentsStr(totalCents)}.`,
        });
      }
    }
  });

  // 4. Optional linked Line_Items sheet check per invoice_number
  if (lineItemsSheet) {
    const lInvCol = findHeaderKey(lineItemsSheet.headers, [/^(invoice[_\s-]*(no|num|number)|inv[_\s-]*(no|num|number))$/i])!;
    const lQtyCol = findHeaderKey(lineItemsSheet.headers, [/^qty$/i, /quantity/i]);
    const lUnitCol = findHeaderKey(lineItemsSheet.headers, [/unit[_\s-]*price/i, /price/i]);
    const lTotalCol = findHeaderKey(lineItemsSheet.headers, [/^line[_\s-]*total$/i, /^amount$/i, /^total$/i])!;
    const sumByInv = new Map<string, number>();

    lineItemsSheet.rows.forEach((lRow, lIdx) => {
      const lRowNo = typeof lRow.__row_number === 'number' ? lRow.__row_number : lIdx + 2;
      const lInv = String(lRow[lInvCol] ?? '').trim().toLowerCase();
      const lineCents = normalizeMoneyToCents(lRow[lTotalCol]);
      const qtyScaled = lQtyCol ? normalizeQtyScaled(lRow[lQtyCol]) : null;
      const unitCents = lUnitCol ? normalizeMoneyToCents(lRow[lUnitCol]) : null;

      if (qtyScaled !== null && unitCents !== null && lineCents !== null) {
        const expectedLine = multiplyQtyPriceCents(qtyScaled, unitCents);
        const diff = lineCents - expectedLine;
        if (Math.abs(diff) > tolerance) {
          issues.push({
            rule_code: 'LINE_ITEM_CALCULATION_MISMATCH',
            severity: 'error',
            field_name: `${lineItemsSheet.sheetName} Row ${lRowNo}`,
            expected_value: formatCentsStr(expectedLine),
            actual_value: formatCentsStr(lineCents),
            difference_value: formatCentsStr(diff),
            page_reference: 1,
            message: `${lineItemsSheet.sheetName} Row ${lRowNo}: qty × unit_price = ${formatCentsStr(expectedLine)}, but line_total is ${formatCentsStr(lineCents)}.`,
          });
        }
      }
      if (lInv && lineCents !== null) {
        sumByInv.set(lInv, (sumByInv.get(lInv) ?? 0) + lineCents);
      }
    });

    if (subCol) {
      summarySheet.rows.forEach((row, idx) => {
        const rowNo = typeof row.__row_number === 'number' ? row.__row_number : idx + 2;
        const invNo = String(row[invCol] ?? '').trim();
        const lineSum = sumByInv.get(invNo.toLowerCase());
        const subCents = normalizeMoneyToCents(row[subCol]);
        if (invNo && lineSum !== undefined && subCents !== null && Math.abs(subCents - lineSum) > tolerance) {
          issues.push({
            rule_code: 'SUBTOTAL_LINE_ITEMS_MISMATCH',
            severity: 'error',
            field_name: `subtotal (Row ${rowNo})`,
            expected_value: formatCentsStr(lineSum),
            actual_value: formatCentsStr(subCents),
            difference_value: formatCentsStr(subCents - lineSum),
            page_reference: 1,
            message: `Row ${rowNo} (${invNo}): Sum of "${lineItemsSheet.sheetName}" (${formatCentsStr(lineSum)}) differs from summary subtotal (${formatCentsStr(subCents)}).`,
          });
        }
      });
    }
  }

  // 5. Duplicate binary SHA-256 file upload check
  if (params.documentSha256) {
    const hashDup = db
      .prepare(
        `SELECT id, filename FROM documents
         WHERE organization_id = ? AND id != ? AND sha256 = ?
         LIMIT 1`
      )
      .get(params.organizationId, params.documentId, params.documentSha256) as
      | { id: string; filename: string }
      | undefined;

    if (hashDup) {
      issues.push({
        rule_code: 'DUPLICATE_FILE_HASH',
        severity: 'warning',
        field_name: 'document',
        expected_value: 'Unique file SHA-256',
        actual_value: `Identical binary hash to ${hashDup.filename}`,
        difference_value: null,
        page_reference: null,
        message: `Uploaded file has identical SHA-256 hash to existing document "${hashDup.filename}".`,
      });
    }
  }

  return { isLedger: true, issues, requiresManualReview: issues.length > 0 };
}
