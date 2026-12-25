import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db.ts';
import { toCents, toScaledQty } from '../types.ts';
import { getExtractionProvider, DEFAULT_EMBEDDING_MODEL } from './aiExtractor.ts';
import { writeAuditLog } from './auth.ts';
import { processDocumentBuffer } from './documentProcessor.ts';
import {
  detectMultiInvoiceLedgerSheet,
  loadInvoiceForValidation,
  persistValidationResults,
  validateInvoiceDeterministically,
  validateSpreadsheetLedgerDeterministically,
} from './validationEngine.ts';

export const UPLOADS_ROOT = path.resolve(process.cwd(), '.data', 'uploads');
fs.mkdirSync(UPLOADS_ROOT, { recursive: true });

export function safeResolveUploadPath(relPath: string): string {
  const resolved = path.resolve(UPLOADS_ROOT, relPath);
  if (!resolved.startsWith(UPLOADS_ROOT + path.sep)) {
    throw new Error('Invalid storage path traversal attempt blocked.');
  }
  return resolved;
}

const pendingQueue: string[] = [];
let activeWorkers = 0;
const MAX_CONCURRENCY = Math.max(1, parseInt(process.env.WORKER_CONCURRENCY || '3', 10));

function updateJobAndDoc(params: {
  documentId: string;
  jobId: string;
  status: string;
  stage: string;
  progressPct: number;
  errorMessage?: string | null;
}) {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE documents SET status = ?, current_stage = ?, progress_pct = ?, error_message = ?, updated_at = ? WHERE id = ?`
  ).run(params.status, params.stage, params.progressPct, params.errorMessage ?? null, now, params.documentId);

  db.prepare(
    `UPDATE processing_jobs SET status = ?, stage = ?, progress_pct = ?, error_message = ? WHERE id = ?`
  ).run(params.status, params.stage, params.progressPct, params.errorMessage ?? null, params.jobId);
}

export function enqueueDocumentJob(documentId: string, organizationId: string): string {
  const jobId = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO processing_jobs (id, document_id, organization_id, status, stage, progress_pct, attempts, created_at)
     VALUES (?, ?, ?, 'QUEUED', 'QUEUED', 5, 0, ?)`
  ).run(jobId, documentId, organizationId, now);

  db.prepare(
    `UPDATE documents SET status = 'QUEUED', current_stage = 'QUEUED', progress_pct = 5, error_message = NULL, updated_at = ? WHERE id = ?`
  ).run(now, documentId);

  pendingQueue.push(jobId);
  drainQueue();
  return jobId;
}

function drainQueue() {
  while (activeWorkers < MAX_CONCURRENCY && pendingQueue.length > 0) {
    const jobId = pendingQueue.shift();
    if (!jobId) break;
    activeWorkers += 1;
    void processJob(jobId).finally(() => {
      activeWorkers -= 1;
      drainQueue();
    });
  }
}

export async function processJob(jobId: string): Promise<void> {
  const startTime = Date.now();
  const jobRow = db
    .prepare(
      `SELECT j.*, d.filename, d.storage_rel_path, d.sha256, o.rounding_tolerance_cents
       FROM processing_jobs j
       JOIN documents d ON d.id = j.document_id
       JOIN organizations o ON o.id = j.organization_id
       WHERE j.id = ?`
    )
    .get(jobId) as
    | {
        id: string;
        document_id: string;
        organization_id: string;
        attempts: number;
        filename: string;
        storage_rel_path: string;
        sha256: string;
        rounding_tolerance_cents: number;
      }
    | undefined;

  if (!jobRow) return;

  db.prepare(`UPDATE processing_jobs SET attempts = attempts + 1, started_at = ? WHERE id = ?`).run(
    new Date().toISOString(),
    jobId
  );

  try {
    // Stage 1: Document Parsing & OCR
    updateJobAndDoc({
      documentId: jobRow.document_id,
      jobId,
      status: 'EXTRACTING',
      stage: 'EXTRACTING',
      progressPct: 15,
    });

    const absPath = safeResolveUploadPath(jobRow.storage_rel_path);
    const buffer = fs.readFileSync(absPath);

    const parsed = await processDocumentBuffer({
      buffer,
      filename: jobRow.filename,
      onProgress: (pct) => {
        updateJobAndDoc({
          documentId: jobRow.document_id,
          jobId,
          status: 'EXTRACTING',
          stage: 'EXTRACTING',
          progressPct: pct,
        });
      },
    });

    // Save pages and full extracted text
    db.prepare('DELETE FROM document_pages WHERE document_id = ?').run(jobRow.document_id);
    const insPage = db.prepare(
      `INSERT INTO document_pages (id, document_id, page_number, is_scanned, ocr_used, ocr_confidence, extracted_text, quality_notes_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const page of parsed.pages) {
      insPage.run(
        crypto.randomUUID(),
        jobRow.document_id,
        page.pageNumber,
        page.isScanned ? 1 : 0,
        page.ocrUsed ? 1 : 0,
        page.ocrConfidence,
        page.text,
        JSON.stringify(page.qualityNotes)
      );
    }

    db.prepare(
      `INSERT INTO extracted_texts (document_id, full_text, structured_json, ocr_used, quality_warnings_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(document_id) DO UPDATE SET
         full_text = excluded.full_text,
         structured_json = excluded.structured_json,
         ocr_used = excluded.ocr_used,
         quality_warnings_json = excluded.quality_warnings_json,
         updated_at = excluded.updated_at`
    ).run(
      jobRow.document_id,
      parsed.fullText,
      JSON.stringify({ sheets: parsed.sheets }),
      parsed.ocrUsed ? 1 : 0,
      JSON.stringify(parsed.qualityWarnings),
      new Date().toISOString()
    );

    db.prepare('UPDATE documents SET page_count = ?, sheet_count = ? WHERE id = ?').run(
      parsed.pageCount,
      parsed.sheetCount,
      jobRow.document_id
    );

    // Stage 2: AI Structured Extraction
    updateJobAndDoc({
      documentId: jobRow.document_id,
      jobId,
      status: 'AI_PROCESSING',
      stage: 'AI_PROCESSING',
      progressPct: 55,
    });

    const provider = getExtractionProvider();
    const isLedgerSpreadsheet =
      parsed.fileCategory === 'spreadsheet' && Boolean(detectMultiInvoiceLedgerSheet(parsed.sheets));
    const aiResult = await provider.extractInvoice({
      text: parsed.fullText,
      filename: jobRow.filename,
      ocrConfidence: parsed.averageOcrConfidence,
    });

    const p = aiResult.payload;
    if (isLedgerSpreadsheet) {
      // Multi-invoice ledger exports represent multiple invoices across rows, not line items of Row 1
      p.line_items = [];
      p.uncertain_fields = [];
    }
    const now = new Date().toISOString();
    const existingInv = db
      .prepare('SELECT id FROM invoices WHERE document_id = ?')
      .get(jobRow.document_id) as { id: string } | undefined;
    const invoiceId = existingInv?.id ?? crypto.randomUUID();

    if (existingInv) {
      db.prepare(
        `UPDATE invoices SET
          invoice_number = ?, invoice_date = ?, supplier_name = ?, customer_name = ?,
          subtotal_cents = ?, tax_cents = ?, discount_cents = ?, additional_charges_cents = ?, total_cents = ?,
          currency = ?, confidence_score = ?, model_confidence = ?, llm_model = ?, prompt_version = ?,
          missing_fields_json = ?, uncertain_fields_json = ?, evidence_json = ?, raw_ai_json = ?,
          manually_corrected = 0, updated_at = ?
         WHERE id = ?`
      ).run(
        p.invoice_number,
        p.invoice_date,
        p.supplier_name,
        p.customer_name,
        toCents(p.subtotal),
        toCents(p.tax),
        toCents(p.discount ?? 0) ?? 0,
        toCents(p.additional_charges ?? 0) ?? 0,
        toCents(p.total),
        p.currency,
        aiResult.calibrated_confidence,
        p.model_confidence,
        aiResult.model,
        aiResult.prompt_version,
        JSON.stringify(p.missing_fields),
        JSON.stringify(p.uncertain_fields),
        JSON.stringify(p.evidence),
        aiResult.raw_response,
        now,
        invoiceId
      );
      db.prepare('DELETE FROM invoice_line_items WHERE invoice_id = ?').run(invoiceId);
    } else {
      db.prepare(
        `INSERT INTO invoices
          (id, document_id, organization_id, invoice_number, invoice_date, supplier_name, customer_name,
           subtotal_cents, tax_cents, discount_cents, additional_charges_cents, total_cents, currency,
           confidence_score, model_confidence, llm_model, prompt_version, missing_fields_json,
           uncertain_fields_json, evidence_json, raw_ai_json, requires_manual_review, review_status, manually_corrected, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'PENDING', 0, ?)`
      ).run(
        invoiceId,
        jobRow.document_id,
        jobRow.organization_id,
        p.invoice_number,
        p.invoice_date,
        p.supplier_name,
        p.customer_name,
        toCents(p.subtotal),
        toCents(p.tax),
        toCents(p.discount ?? 0) ?? 0,
        toCents(p.additional_charges ?? 0) ?? 0,
        toCents(p.total),
        p.currency,
        aiResult.calibrated_confidence,
        p.model_confidence,
        aiResult.model,
        aiResult.prompt_version,
        JSON.stringify(p.missing_fields),
        JSON.stringify(p.uncertain_fields),
        JSON.stringify(p.evidence),
        aiResult.raw_response,
        now
      );
    }

    const insLine = db.prepare(
      `INSERT INTO invoice_line_items
        (id, invoice_id, line_order, description, quantity_scaled, unit_price_cents, tax_rate_bps, line_total_cents, page_reference)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    p.line_items.forEach((item, idx) => {
      insLine.run(
        crypto.randomUUID(),
        invoiceId,
        idx,
        item.description,
        toScaledQty(item.quantity),
        toCents(item.unit_price),
        item.tax_rate !== null && item.tax_rate !== undefined ? Math.round(item.tax_rate * 100) : null,
        toCents(item.line_total),
        item.page_reference ?? 1
      );
    });

    // Stage 3: Deterministic Financial Validation
    updateJobAndDoc({
      documentId: jobRow.document_id,
      jobId,
      status: 'VALIDATING',
      stage: 'VALIDATING',
      progressPct: 78,
    });

    const valTarget = loadInvoiceForValidation(jobRow.document_id, jobRow.organization_id);
    let requiresReview = false;
    if (valTarget) {
      const ledgerCheck = isLedgerSpreadsheet
        ? validateSpreadsheetLedgerDeterministically({
            sheets: parsed.sheets,
            documentId: jobRow.document_id,
            organizationId: jobRow.organization_id,
            toleranceCents: jobRow.rounding_tolerance_cents ?? 2,
            documentSha256: jobRow.sha256,
          })
        : null;

      const { issues, requiresManualReview } = ledgerCheck?.isLedger
        ? ledgerCheck
        : validateInvoiceDeterministically(
            valTarget,
            jobRow.rounding_tolerance_cents ?? 2,
            jobRow.sha256
          );
      persistValidationResults(jobRow.document_id, invoiceId, issues);
      requiresReview = requiresManualReview || parsed.qualityWarnings.length > 0;
      db.prepare('UPDATE invoices SET requires_manual_review = ?, review_status = ? WHERE id = ?').run(
        requiresReview ? 1 : 0,
        requiresReview ? 'NEEDS_REVIEW' : 'AUTO_VERIFIED',
        invoiceId
      );
    }

    // Stage 4: Embedding Generation for Semantic Search
    updateJobAndDoc({
      documentId: jobRow.document_id,
      jobId,
      status: 'INDEXING',
      stage: 'INDEXING',
      progressPct: 90,
    });

    await refreshDocumentEmbeddings({
      documentId: jobRow.document_id,
      organizationId: jobRow.organization_id,
      summaryText: [
        `Filename: ${jobRow.filename}`,
        `Invoice Number: ${p.invoice_number ?? ''}`,
        `Date: ${p.invoice_date ?? ''}`,
        `Supplier: ${p.supplier_name ?? ''}`,
        `Customer: ${p.customer_name ?? ''}`,
        `Currency: ${p.currency ?? ''} Subtotal: ${p.subtotal ?? ''} Tax: ${p.tax ?? ''} Total: ${p.total ?? ''}`,
        `Line Items: ${p.line_items.map((l) => `${l.description ?? ''} qty ${l.quantity ?? ''} total ${l.line_total ?? ''}`).join('; ')}`,
        parsed.fullText.slice(0, 4000),
      ].join('\n'),
    });

    const durationMs = Date.now() - startTime;
    const finalStatus = requiresReview ? 'NEEDS_REVIEW' : 'COMPLETED';
    db.prepare(
      `UPDATE documents SET status = ?, current_stage = ?, progress_pct = 100, processing_time_ms = ?, updated_at = ? WHERE id = ?`
    ).run(finalStatus, finalStatus, durationMs, new Date().toISOString(), jobRow.document_id);

    db.prepare(
      `UPDATE processing_jobs SET status = ?, stage = ?, progress_pct = 100, completed_at = ? WHERE id = ?`
    ).run(finalStatus, finalStatus, new Date().toISOString(), jobId);

    writeAuditLog({
      organization_id: jobRow.organization_id,
      action: 'DOCUMENT_PROCESSED',
      target_type: 'document',
      target_id: jobRow.document_id,
      details: {
        status: finalStatus,
        duration_ms: durationMs,
        ocr_used: parsed.ocrUsed,
        confidence: aiResult.calibrated_confidence,
      },
    });
  } catch (err) {
    const durationMs = Date.now() - startTime;
    const msg = err instanceof Error ? err.message : 'Unknown processing failure';
    updateJobAndDoc({
      documentId: jobRow.document_id,
      jobId,
      status: 'FAILED',
      stage: 'FAILED',
      progressPct: 100,
      errorMessage: msg,
    });
    db.prepare('UPDATE documents SET processing_time_ms = ? WHERE id = ?').run(durationMs, jobRow.document_id);
    db.prepare('UPDATE processing_jobs SET completed_at = ? WHERE id = ?').run(new Date().toISOString(), jobId);

    writeAuditLog({
      organization_id: jobRow.organization_id,
      action: 'DOCUMENT_FAILED',
      target_type: 'document',
      target_id: jobRow.document_id,
      details: { error: msg, duration_ms: durationMs },
    });
  }
}

export async function refreshDocumentEmbeddings(params: {
  documentId: string;
  organizationId: string;
  summaryText: string;
}): Promise<void> {
  db.prepare('DELETE FROM document_embeddings WHERE document_id = ?').run(params.documentId);
  try {
    const provider = getExtractionProvider();
    const vec = await provider.embedText(params.summaryText);
    if (vec.length > 0) {
      db.prepare(
        `INSERT INTO document_embeddings (id, document_id, organization_id, chunk_index, chunk_text, embedding_json, model_name, created_at)
         VALUES (?, ?, ?, 0, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        params.documentId,
        params.organizationId,
        params.summaryText.slice(0, 2000),
        JSON.stringify(vec),
        DEFAULT_EMBEDDING_MODEL,
        new Date().toISOString()
      );
    }
  } catch {
    // Keyword search remains operational even if embedding quota is temporarily unavailable
  }
}
