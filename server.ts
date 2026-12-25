import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { db, initDatabase, seedDefaultOrganizationIfEmpty } from './server/db.ts';
import {
  authenticateUser,
  issueTokenPair,
  registerOrganizationAndUser,
  requireAuth,
  revokeRefreshToken,
  rotateRefreshToken,
  writeAuditLog,
  type AuthedRequest,
} from './server/services/auth.ts';
import { verifyPdfToExcel, verifyPdfToPdf } from './server/services/crossVerifier.ts';
import { classifyExtension } from './server/services/documentProcessor.ts';
import { runBenchmarkEvaluation } from './server/services/evaluator.ts';
import {
  enqueueDocumentJob,
  refreshDocumentEmbeddings,
  safeResolveUploadPath,
  UPLOADS_ROOT,
} from './server/services/jobQueue.ts';
import { keywordSearchDocuments, semanticSearchDocuments } from './server/services/searchService.ts';
import {
  loadInvoiceForValidation,
  persistValidationResults,
  validateInvoiceDeterministically,
  validateSpreadsheetLedgerDeterministically,
  type SpreadsheetSheetLike,
} from './server/services/validationEngine.ts';
import {
  formatCentsStr,
  fromCents,
  fromScaledQty,
  ManualCorrectionRequestSchema,
  toCents,
  toScaledQty,
} from './server/types.ts';

initDatabase();
seedDefaultOrganizationIfEmpty();

const MAX_UPLOAD_BYTES = (parseInt(process.env.MAX_UPLOAD_SIZE_MB || '50', 10) || 50) * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 20 },
});

// Simple per-IP in-memory rate limiter for auth & write routes
const rateHits = new Map<string, { count: number; resetAt: number }>();
function rateLimit(maxReqs: number, windowMs: number) {
  return (req: Request, res: Response, next: express.NextFunction) => {
    const key = `${req.ip || 'unknown'}:${req.path}`;
    const now = Date.now();
    const entry = rateHits.get(key);
    if (!entry || entry.resetAt < now) {
      rateHits.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    entry.count += 1;
    if (entry.count > maxReqs) {
      res.status(429).json({ detail: 'Rate limit exceeded. Please wait before retrying.' });
      return;
    }
    next();
  };
}

function serializeInvoiceRow(inv: Record<string, unknown>, lines: Array<Record<string, unknown>>) {
  return {
    id: inv.id,
    document_id: inv.document_id,
    invoice_number: inv.invoice_number,
    invoice_date: inv.invoice_date,
    supplier_name: inv.supplier_name,
    customer_name: inv.customer_name,
    subtotal: fromCents(inv.subtotal_cents as number | null),
    tax: fromCents(inv.tax_cents as number | null),
    discount: fromCents((inv.discount_cents as number | null) ?? 0),
    additional_charges: fromCents((inv.additional_charges_cents as number | null) ?? 0),
    total: fromCents(inv.total_cents as number | null),
    currency: inv.currency,
    confidence_score: inv.confidence_score,
    model_confidence: inv.model_confidence,
    llm_model: inv.llm_model,
    prompt_version: inv.prompt_version,
    missing_fields: JSON.parse((inv.missing_fields_json as string) || '[]'),
    uncertain_fields: JSON.parse((inv.uncertain_fields_json as string) || '[]'),
    evidence: JSON.parse((inv.evidence_json as string) || '[]'),
    requires_manual_review: Boolean(inv.requires_manual_review),
    review_status: inv.review_status,
    manually_corrected: Boolean(inv.manually_corrected),
    updated_at: inv.updated_at,
    line_items: lines.map((l) => ({
      id: l.id,
      description: l.description,
      quantity: fromScaledQty(l.quantity_scaled as number | null),
      unit_price: fromCents(l.unit_price_cents as number | null),
      tax_rate: l.tax_rate_bps !== null && l.tax_rate_bps !== undefined ? Number(((l.tax_rate_bps as number) / 100).toFixed(2)) : null,
      line_total: fromCents(l.line_total_cents as number | null),
      page_reference: l.page_reference,
    })),
  };
}

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'docledger-ai-api' });
  });

  // ── AUTH ENDPOINTS ──────────────────────────────────────────────────────────
  app.post('/api/auth/register/', rateLimit(20, 60_000), (req, res) => {
    const schema = z.object({
      email: z.string().email(),
      password: z.string().min(8),
      full_name: z.string().min(2).max(120),
      organization_name: z.string().min(2).max(120),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ detail: 'Invalid registration input.', errors: parsed.error.flatten() });
      return;
    }
    try {
      const user = registerOrganizationAndUser(parsed.data);
      const tokens = issueTokenPair(user);
      writeAuditLog({
        organization_id: user.organization_id,
        user_id: user.id,
        action: 'USER_REGISTERED',
        target_type: 'user',
        target_id: user.id,
      });
      res.status(201).json({ user, ...tokens });
    } catch (err) {
      res.status(409).json({ detail: err instanceof Error ? err.message : 'Registration failed.' });
    }
  });

  app.post('/api/auth/login/', rateLimit(30, 60_000), (req, res) => {
    const schema = z.object({
      email: z.string().email(),
      password: z.string().min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ detail: 'Email and password are required.' });
      return;
    }
    const user = authenticateUser(parsed.data.email, parsed.data.password);
    if (!user) {
      res.status(401).json({ detail: 'Invalid email or password.' });
      return;
    }
    const tokens = issueTokenPair(user);
    writeAuditLog({
      organization_id: user.organization_id,
      user_id: user.id,
      action: 'USER_LOGIN',
      target_type: 'user',
      target_id: user.id,
    });
    res.json({ user, ...tokens });
  });

  app.post('/api/auth/refresh/', (req, res) => {
    const refresh = typeof req.body?.refresh === 'string' ? req.body.refresh : '';
    if (!refresh) {
      res.status(400).json({ detail: 'Refresh token is required.' });
      return;
    }
    const rotated = rotateRefreshToken(refresh);
    if (!rotated) {
      res.status(401).json({ detail: 'Invalid or expired refresh token.' });
      return;
    }
    res.json(rotated);
  });

  app.post('/api/auth/logout/', (req, res) => {
    const refresh = typeof req.body?.refresh === 'string' ? req.body.refresh : '';
    if (refresh) revokeRefreshToken(refresh);
    res.json({ detail: 'Logged out.' });
  });

  app.get('/api/auth/me/', requireAuth, (req: AuthedRequest, res) => {
    const org = db
      .prepare('SELECT id, name, slug, rounding_tolerance_cents, max_upload_mb, pdf_batch_size FROM organizations WHERE id = ?')
      .get(req.user!.organization_id);
    res.json({ user: req.user, organization: org });
  });

  // ── ORGANIZATION SETTINGS ───────────────────────────────────────────────────
  app.patch('/api/organization/settings/', requireAuth, (req: AuthedRequest, res) => {
    const schema = z.object({
      rounding_tolerance_cents: z.number().int().min(0).max(500).optional(),
      max_upload_mb: z.number().int().min(1).max(200).optional(),
      pdf_batch_size: z.number().int().min(1).max(100).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ detail: 'Invalid settings payload.' });
      return;
    }
    const orgId = req.user!.organization_id;
    const current = db.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId) as Record<string, unknown>;
    db.prepare(
      `UPDATE organizations SET rounding_tolerance_cents = ?, max_upload_mb = ?, pdf_batch_size = ? WHERE id = ?`
    ).run(
      parsed.data.rounding_tolerance_cents ?? (current.rounding_tolerance_cents as number),
      parsed.data.max_upload_mb ?? (current.max_upload_mb as number),
      parsed.data.pdf_batch_size ?? (current.pdf_batch_size as number),
      orgId
    );
    writeAuditLog({
      organization_id: orgId,
      user_id: req.user!.id,
      action: 'SETTINGS_UPDATED',
      target_type: 'organization',
      target_id: orgId,
      details: parsed.data,
    });
    res.json(db.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId));
  });

  // ── DOCUMENTS & MULTI-FILE UPLOAD ───────────────────────────────────────────
  app.post('/api/documents/upload/', requireAuth, upload.array('files', 20), (req: AuthedRequest, res) => {
    const files = (req.files as Express.Multer.File[]) || [];
    if (!files.length) {
      res.status(400).json({ detail: 'No files provided.' });
      return;
    }

    const orgId = req.user!.organization_id;
    const results: Array<Record<string, unknown>> = [];

    for (const file of files) {
      const safeName = path.basename(file.originalname).replace(/[^\w.\- ()]/g, '_');
      const classified = classifyExtension(safeName);
      if (!classified) {
        results.push({
          filename: safeName,
          accepted: false,
          error: 'Unsupported file extension. Allowed: .pdf, .jpg, .jpeg, .png, .tif, .tiff, .xlsx, .xls, .csv',
        });
        continue;
      }

      const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
      const dupUpload = db
        .prepare('SELECT id, filename FROM documents WHERE organization_id = ? AND sha256 = ? LIMIT 1')
        .get(orgId, sha256) as { id: string; filename: string } | undefined;

      const docId = crypto.randomUUID();
      const relPath = path.join(orgId, `${docId}${classified.ext}`);
      const absPath = safeResolveUploadPath(relPath);
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, file.buffer);

      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO documents
          (id, organization_id, uploaded_by, filename, file_type, mime_type, file_size, sha256, storage_rel_path,
           status, progress_pct, current_stage, is_duplicate_upload, duplicate_of_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'UPLOADED', 2, 'UPLOADED', ?, ?, ?, ?)`
      ).run(
        docId,
        orgId,
        req.user!.id,
        safeName,
        classified.category,
        file.mimetype || 'application/octet-stream',
        file.size,
        sha256,
        relPath,
        dupUpload ? 1 : 0,
        dupUpload?.id ?? null,
        now,
        now
      );

      const jobId = enqueueDocumentJob(docId, orgId);
      writeAuditLog({
        organization_id: orgId,
        user_id: req.user!.id,
        action: 'DOCUMENT_UPLOADED',
        target_type: 'document',
        target_id: docId,
        details: { filename: safeName, job_id: jobId, duplicate_upload: Boolean(dupUpload) },
      });

      results.push({
        accepted: true,
        document_id: docId,
        job_id: jobId,
        filename: safeName,
        file_type: classified.category,
        sha256,
        duplicate_warning: dupUpload ? `Matches existing file "${dupUpload.filename}"` : null,
      });
    }

    res.status(202).json({ uploaded: results });
  });

  app.get('/api/documents/', requireAuth, (req: AuthedRequest, res) => {
    const orgId = req.user!.organization_id;
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const rows = keywordSearchDocuments({
      organizationId: orgId,
      status,
      q,
      limit: 100,
    });
    res.json({ count: rows.length, results: rows });
  });

  app.get('/api/documents/:id/', requireAuth, (req: AuthedRequest, res) => {
    const doc = db
      .prepare(
        `SELECT id, organization_id, filename, file_type, mime_type, file_size, sha256, page_count, sheet_count,
                status, progress_pct, current_stage, processing_time_ms, error_message, is_duplicate_upload,
                duplicate_of_id, created_at, updated_at
         FROM documents WHERE id = ? AND organization_id = ?`
      )
      .get(req.params.id, req.user!.organization_id);
    if (!doc) {
      res.status(404).json({ detail: 'Document not found.' });
      return;
    }
    const pages = db
      .prepare('SELECT page_number, is_scanned, ocr_used, ocr_confidence, extracted_text, quality_notes_json FROM document_pages WHERE document_id = ? ORDER BY page_number ASC')
      .all(req.params.id) as Array<Record<string, unknown>>;
    const textRow = db
      .prepare('SELECT full_text, structured_json, ocr_used, quality_warnings_json FROM extracted_texts WHERE document_id = ?')
      .get(req.params.id) as Record<string, unknown> | undefined;
    const jobs = db
      .prepare('SELECT id, status, stage, progress_pct, attempts, error_message, started_at, completed_at, created_at FROM processing_jobs WHERE document_id = ? ORDER BY created_at DESC')
      .all(req.params.id);

    res.json({
      document: doc,
      pages: pages.map((p) => ({ ...p, quality_notes: JSON.parse((p.quality_notes_json as string) || '[]') })),
      extracted_text: textRow
        ? {
            full_text: textRow.full_text,
            structured: JSON.parse((textRow.structured_json as string) || '{}'),
            ocr_used: Boolean(textRow.ocr_used),
            quality_warnings: JSON.parse((textRow.quality_warnings_json as string) || '[]'),
          }
        : null,
      jobs,
    });
  });

  app.get('/api/documents/:id/preview/', requireAuth, (req: AuthedRequest, res) => {
    const doc = db
      .prepare('SELECT filename, mime_type, storage_rel_path FROM documents WHERE id = ? AND organization_id = ?')
      .get(req.params.id, req.user!.organization_id) as
      | { filename: string; mime_type: string; storage_rel_path: string }
      | undefined;
    if (!doc) {
      res.status(404).json({ detail: 'Document not found.' });
      return;
    }
    try {
      const abs = safeResolveUploadPath(doc.storage_rel_path);
      if (!fs.existsSync(abs)) {
        res.status(404).json({ detail: 'Stored file missing.' });
        return;
      }
      const safeHeaderName = path.basename(doc.filename).replace(/["\r\n]/g, '_');
      res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
      res.setHeader('Content-Disposition', `inline; filename="${safeHeaderName}"`);
      fs.createReadStream(abs).pipe(res);
    } catch {
      res.status(400).json({ detail: 'Invalid file path.' });
    }
  });

  app.delete('/api/documents/:id/', requireAuth, (req: AuthedRequest, res) => {
    const doc = db
      .prepare('SELECT id, filename, storage_rel_path FROM documents WHERE id = ? AND organization_id = ?')
      .get(req.params.id, req.user!.organization_id) as
      | { id: string; filename: string; storage_rel_path: string }
      | undefined;
    if (!doc) {
      res.status(404).json({ detail: 'Document not found.' });
      return;
    }
    try {
      const abs = safeResolveUploadPath(doc.storage_rel_path);
      if (fs.existsSync(abs)) fs.unlinkSync(abs);
    } catch {
      // ignore missing physical file during delete
    }
    db.prepare('DELETE FROM documents WHERE id = ? AND organization_id = ?').run(doc.id, req.user!.organization_id);
    writeAuditLog({
      organization_id: req.user!.organization_id,
      user_id: req.user!.id,
      action: 'DOCUMENT_DELETED',
      target_type: 'document',
      target_id: doc.id,
      details: { filename: doc.filename },
    });
    res.status(204).send();
  });

  app.post('/api/documents/:id/reprocess/', requireAuth, (req: AuthedRequest, res) => {
    const doc = db
      .prepare('SELECT id FROM documents WHERE id = ? AND organization_id = ?')
      .get(req.params.id, req.user!.organization_id) as { id: string } | undefined;
    if (!doc) {
      res.status(404).json({ detail: 'Document not found.' });
      return;
    }
    const jobId = enqueueDocumentJob(doc.id, req.user!.organization_id);
    writeAuditLog({
      organization_id: req.user!.organization_id,
      user_id: req.user!.id,
      action: 'DOCUMENT_REPROCESS_QUEUED',
      target_type: 'document',
      target_id: doc.id,
      details: { job_id: jobId },
    });
    res.status(202).json({ document_id: doc.id, job_id: jobId, status: 'QUEUED' });
  });

  // ── PROCESSING JOBS ─────────────────────────────────────────────────────────
  app.get('/api/processing/', requireAuth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT j.id, j.document_id, d.filename, d.file_type, j.status, j.stage, j.progress_pct,
                j.attempts, j.error_message, j.started_at, j.completed_at, j.created_at
         FROM processing_jobs j
         JOIN documents d ON d.id = j.document_id
         WHERE j.organization_id = ?
         ORDER BY j.created_at DESC
         LIMIT 100`
      )
      .all(req.user!.organization_id);
    res.json({ results: rows });
  });

  app.get('/api/processing/:job_id/status/', requireAuth, (req: AuthedRequest, res) => {
    const job = db
      .prepare(
        `SELECT j.id, j.document_id, d.filename, j.status, j.stage, j.progress_pct, j.attempts,
                j.error_message, j.started_at, j.completed_at, j.created_at
         FROM processing_jobs j
         JOIN documents d ON d.id = j.document_id
         WHERE j.id = ? AND j.organization_id = ?`
      )
      .get(req.params.job_id, req.user!.organization_id);
    if (!job) {
      res.status(404).json({ detail: 'Job not found.' });
      return;
    }
    res.json(job);
  });

  // ── EXTRACTION & MANUAL CORRECTIONS ─────────────────────────────────────────
  app.get('/api/documents/:id/extraction/', requireAuth, (req: AuthedRequest, res) => {
    const inv = db
      .prepare('SELECT * FROM invoices WHERE document_id = ? AND organization_id = ?')
      .get(req.params.id, req.user!.organization_id) as Record<string, unknown> | undefined;
    if (!inv) {
      res.status(404).json({ detail: 'No extracted invoice available for this document yet.' });
      return;
    }
    const lines = db
      .prepare('SELECT * FROM invoice_line_items WHERE invoice_id = ? ORDER BY line_order ASC')
      .all(inv.id as string) as Array<Record<string, unknown>>;
    const corrections = db
      .prepare(
        `SELECT mc.*, u.email as corrected_by_email
         FROM manual_corrections mc
         LEFT JOIN users u ON u.id = mc.corrected_by
         WHERE mc.document_id = ? ORDER BY mc.created_at DESC`
      )
      .all(req.params.id);
    res.json({ invoice: serializeInvoiceRow(inv, lines), corrections });
  });

  async function applyCorrectionsAndRevalidate(
    documentId: string,
    user: NonNullable<AuthedRequest['user']>,
    body: unknown
  ) {
    const parsed = ManualCorrectionRequestSchema.parse(body);
    const inv = db
      .prepare('SELECT * FROM invoices WHERE document_id = ? AND organization_id = ?')
      .get(documentId, user.organization_id) as Record<string, unknown> | undefined;
    if (!inv) {
      throw new Error('NOT_FOUND');
    }
    const now = new Date().toISOString();
    const recordDiff = (field: string, oldVal: unknown, newVal: unknown) => {
      const oStr = oldVal === null || oldVal === undefined ? 'null' : String(oldVal);
      const nStr = newVal === null || newVal === undefined ? 'null' : String(newVal);
      if (oStr !== nStr) {
        db.prepare(
          `INSERT INTO manual_corrections (id, document_id, invoice_id, field_name, old_value, new_value, reason, corrected_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          documentId,
          inv.id as string,
          field,
          oStr,
          nStr,
          parsed.reason ?? 'Manual reviewer correction',
          user.id,
          now
        );
      }
    };

    if (parsed.invoice_number !== undefined) recordDiff('invoice_number', inv.invoice_number, parsed.invoice_number);
    if (parsed.invoice_date !== undefined) recordDiff('invoice_date', inv.invoice_date, parsed.invoice_date);
    if (parsed.supplier_name !== undefined) recordDiff('supplier_name', inv.supplier_name, parsed.supplier_name);
    if (parsed.customer_name !== undefined) recordDiff('customer_name', inv.customer_name, parsed.customer_name);
    if (parsed.currency !== undefined) recordDiff('currency', inv.currency, parsed.currency);
    if (parsed.subtotal !== undefined) recordDiff('subtotal', fromCents(inv.subtotal_cents as number | null), parsed.subtotal);
    if (parsed.tax !== undefined) recordDiff('tax', fromCents(inv.tax_cents as number | null), parsed.tax);
    if (parsed.total !== undefined) recordDiff('total', fromCents(inv.total_cents as number | null), parsed.total);

    const nextSub = parsed.subtotal !== undefined ? toCents(parsed.subtotal) : (inv.subtotal_cents as number | null);
    const nextTax = parsed.tax !== undefined ? toCents(parsed.tax) : (inv.tax_cents as number | null);
    const nextDisc = parsed.discount !== undefined ? (toCents(parsed.discount) ?? 0) : ((inv.discount_cents as number | null) ?? 0);
    const nextCharges = parsed.additional_charges !== undefined ? (toCents(parsed.additional_charges) ?? 0) : ((inv.additional_charges_cents as number | null) ?? 0);
    const nextTotal = parsed.total !== undefined ? toCents(parsed.total) : (inv.total_cents as number | null);

    db.prepare(
      `UPDATE invoices SET
        invoice_number = ?, invoice_date = ?, supplier_name = ?, customer_name = ?,
        subtotal_cents = ?, tax_cents = ?, discount_cents = ?, additional_charges_cents = ?, total_cents = ?,
        currency = ?, manually_corrected = 1, updated_at = ?
       WHERE id = ?`
    ).run(
      parsed.invoice_number !== undefined ? parsed.invoice_number : ((inv.invoice_number as string | null) ?? null),
      parsed.invoice_date !== undefined ? parsed.invoice_date : ((inv.invoice_date as string | null) ?? null),
      parsed.supplier_name !== undefined ? parsed.supplier_name : ((inv.supplier_name as string | null) ?? null),
      parsed.customer_name !== undefined ? parsed.customer_name : ((inv.customer_name as string | null) ?? null),
      nextSub,
      nextTax,
      nextDisc,
      nextCharges,
      nextTotal,
      parsed.currency !== undefined ? parsed.currency : ((inv.currency as string | null) ?? null),
      now,
      inv.id as string
    );

    if (parsed.line_items) {
      db.prepare('DELETE FROM invoice_line_items WHERE invoice_id = ?').run(inv.id as string);
      const insLine = db.prepare(
        `INSERT INTO invoice_line_items
          (id, invoice_id, line_order, description, quantity_scaled, unit_price_cents, tax_rate_bps, line_total_cents, page_reference)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      parsed.line_items.forEach((item, idx) => {
        insLine.run(
          crypto.randomUUID(),
          inv.id as string,
          idx,
          item.description,
          toScaledQty(item.quantity),
          toCents(item.unit_price),
          item.tax_rate !== null && item.tax_rate !== undefined ? Math.round(item.tax_rate * 100) : null,
          toCents(item.line_total),
          item.page_reference ?? 1
        );
      });
      recordDiff('line_items', 'previous line items', `${parsed.line_items.length} line item(s)`);
    }

    const org = db
      .prepare('SELECT rounding_tolerance_cents FROM organizations WHERE id = ?')
      .get(user.organization_id) as { rounding_tolerance_cents: number } | undefined;
    const doc = db.prepare('SELECT filename, sha256 FROM documents WHERE id = ?').get(documentId) as {
      filename: string;
      sha256: string;
    };

    const valTarget = loadInvoiceForValidation(documentId, user.organization_id)!;
    const { issues, requiresManualReview } = validateInvoiceDeterministically(
      valTarget,
      org?.rounding_tolerance_cents ?? 2,
      doc.sha256
    );
    persistValidationResults(documentId, inv.id as string, issues);

    const nextDocStatus = requiresManualReview ? 'NEEDS_REVIEW' : 'COMPLETED';
    db.prepare('UPDATE invoices SET requires_manual_review = ?, review_status = ? WHERE id = ?').run(
      requiresManualReview ? 1 : 0,
      requiresManualReview ? 'NEEDS_REVIEW' : 'CORRECTED_VERIFIED',
      inv.id as string
    );
    db.prepare('UPDATE documents SET status = ?, current_stage = ?, updated_at = ? WHERE id = ?').run(
      nextDocStatus,
      nextDocStatus,
      now,
      documentId
    );

    const updatedInv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv.id as string) as Record<string, unknown>;
    const updatedLines = db
      .prepare('SELECT * FROM invoice_line_items WHERE invoice_id = ? ORDER BY line_order ASC')
      .all(inv.id as string) as Array<Record<string, unknown>>;

    await refreshDocumentEmbeddings({
      documentId,
      organizationId: user.organization_id,
      summaryText: `Filename: ${doc.filename}\nInvoice: ${updatedInv.invoice_number ?? ''}\nSupplier: ${updatedInv.supplier_name ?? ''}\nCustomer: ${updatedInv.customer_name ?? ''}\nTotal: ${formatCentsStr(updatedInv.total_cents as number | null)} ${updatedInv.currency ?? ''}`,
    });

    writeAuditLog({
      organization_id: user.organization_id,
      user_id: user.id,
      action: 'INVOICE_MANUALLY_CORRECTED',
      target_type: 'invoice',
      target_id: inv.id as string,
      details: { document_id: documentId, issues_remaining: issues.length },
    });

    return { invoice: serializeInvoiceRow(updatedInv, updatedLines), validation_issues: issues };
  }

  app.patch('/api/documents/:id/extraction/', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const result = await applyCorrectionsAndRevalidate(req.params.id, req.user!, req.body);
      res.json(result);
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        res.status(404).json({ detail: 'Invoice not found.' });
        return;
      }
      res.status(400).json({ detail: err instanceof Error ? err.message : 'Invalid correction payload.' });
    }
  });

  // ── VALIDATION & REVIEWS ────────────────────────────────────────────────────
  app.get('/api/documents/:id/validation/', requireAuth, (req: AuthedRequest, res) => {
    const doc = db
      .prepare('SELECT id, status FROM documents WHERE id = ? AND organization_id = ?')
      .get(req.params.id, req.user!.organization_id);
    if (!doc) {
      res.status(404).json({ detail: 'Document not found.' });
      return;
    }
    const errors = db
      .prepare('SELECT * FROM validation_errors WHERE document_id = ? ORDER BY severity ASC, created_at DESC')
      .all(req.params.id);
    res.json({ document: doc, issues: errors });
  });

  app.post('/api/documents/:id/validate/', requireAuth, (req: AuthedRequest, res) => {
    const valTarget = loadInvoiceForValidation(req.params.id, req.user!.organization_id);
    if (!valTarget) {
      res.status(404).json({ detail: 'Extracted invoice not found.' });
      return;
    }
    const org = db
      .prepare('SELECT rounding_tolerance_cents FROM organizations WHERE id = ?')
      .get(req.user!.organization_id) as { rounding_tolerance_cents: number } | undefined;
    const doc = db
      .prepare('SELECT sha256, file_type FROM documents WHERE id = ?')
      .get(req.params.id) as { sha256: string; file_type: string };

    let sheets: SpreadsheetSheetLike[] = [];
    if (doc.file_type === 'spreadsheet') {
      const extRow = db
        .prepare('SELECT structured_json FROM extracted_texts WHERE document_id = ?')
        .get(req.params.id) as { structured_json?: string } | undefined;
      if (extRow?.structured_json) {
        const parsedStruct = JSON.parse(extRow.structured_json) as { sheets?: SpreadsheetSheetLike[] };
        sheets = parsedStruct.sheets ?? [];
      }
    }

    const ledgerRes =
      doc.file_type === 'spreadsheet' && sheets.length > 0
        ? validateSpreadsheetLedgerDeterministically({
            sheets,
            documentId: req.params.id,
            organizationId: req.user!.organization_id,
            toleranceCents: org?.rounding_tolerance_cents ?? 2,
            documentSha256: doc.sha256,
          })
        : null;

    const { issues, requiresManualReview } = ledgerRes?.isLedger
      ? ledgerRes
      : validateInvoiceDeterministically(valTarget, org?.rounding_tolerance_cents ?? 2, doc.sha256);

    persistValidationResults(req.params.id, valTarget.id, issues);
    db.prepare('UPDATE invoices SET requires_manual_review = ?, review_status = ? WHERE id = ?').run(
      requiresManualReview ? 1 : 0,
      requiresManualReview ? 'NEEDS_REVIEW' : 'AUTO_VERIFIED',
      valTarget.id
    );
    db.prepare('UPDATE documents SET status = ?, current_stage = ?, updated_at = ? WHERE id = ?').run(
      requiresManualReview ? 'NEEDS_REVIEW' : 'COMPLETED',
      requiresManualReview ? 'NEEDS_REVIEW' : 'COMPLETED',
      new Date().toISOString(),
      req.params.id
    );
    res.json({ requires_manual_review: requiresManualReview, issues });
  });

  app.get('/api/reviews/', requireAuth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT d.id as document_id, d.filename, d.status, d.created_at,
                i.id as invoice_id, i.invoice_number, i.supplier_name, i.total_cents, i.currency,
                i.confidence_score, i.review_status, i.requires_manual_review,
                (SELECT COUNT(*) FROM validation_errors ve WHERE ve.document_id = d.id AND ve.resolved = 0) as issue_count
         FROM documents d
         JOIN invoices i ON i.document_id = d.id
         WHERE d.organization_id = ? AND (i.requires_manual_review = 1 OR d.status = 'NEEDS_REVIEW')
         ORDER BY d.created_at DESC`
      )
      .all(req.user!.organization_id) as Array<Record<string, unknown>>;
    res.json({
      results: rows.map((r) => ({
        ...r,
        total: fromCents(r.total_cents as number | null),
      })),
    });
  });

  app.post('/api/reviews/:id/approve/', requireAuth, (req: AuthedRequest, res) => {
    const inv = db
      .prepare('SELECT id FROM invoices WHERE document_id = ? AND organization_id = ?')
      .get(req.params.id, req.user!.organization_id) as { id: string } | undefined;
    if (!inv) {
      res.status(404).json({ detail: 'Invoice review record not found.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE validation_errors SET resolved = 1 WHERE document_id = ?').run(req.params.id);
    db.prepare(`UPDATE invoices SET requires_manual_review = 0, review_status = 'APPROVED', updated_at = ? WHERE id = ?`).run(
      now,
      inv.id
    );
    db.prepare(`UPDATE documents SET status = 'COMPLETED', current_stage = 'COMPLETED', updated_at = ? WHERE id = ?`).run(
      now,
      req.params.id
    );
    writeAuditLog({
      organization_id: req.user!.organization_id,
      user_id: req.user!.id,
      action: 'REVIEW_APPROVED',
      target_type: 'document',
      target_id: req.params.id,
      details: { notes: req.body?.notes ?? 'Approved by reviewer' },
    });
    res.json({ status: 'APPROVED', document_id: req.params.id });
  });

  app.post('/api/reviews/:id/correct/', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const result = await applyCorrectionsAndRevalidate(req.params.id, req.user!, req.body);
      res.json(result);
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : 'Correction failed.' });
    }
  });

  // ── CROSS-VERIFICATION (PDF-PDF & PDF-EXCEL) ────────────────────────────────
  app.post('/api/verification/pdf-pdf/', requireAuth, (req: AuthedRequest, res) => {
    const schema = z.object({
      primary_document_id: z.string().min(1),
      target_document_ids: z.array(z.string().min(1)).min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ detail: 'Provide primary_document_id and target_document_ids.' });
      return;
    }
    try {
      const verifications = verifyPdfToPdf({
        organizationId: req.user!.organization_id,
        userId: req.user!.id,
        primaryDocId: parsed.data.primary_document_id,
        targetDocIds: parsed.data.target_document_ids,
      });
      res.status(201).json({ verifications });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : 'PDF-to-PDF comparison failed.' });
    }
  });

  app.post('/api/verification/pdf-excel/', requireAuth, (req: AuthedRequest, res) => {
    const schema = z.object({
      pdf_document_id: z.string().min(1),
      excel_document_id: z.string().min(1),
      column_mapping: z.object({
        sheet_name: z.string().optional(),
        invoice_number: z.string().optional(),
        supplier_name: z.string().optional(),
        invoice_date: z.string().optional(),
        subtotal: z.string().optional(),
        tax: z.string().optional(),
        total: z.string().optional(),
        currency: z.string().optional(),
      }),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ detail: 'Invalid PDF-to-Excel verification payload.' });
      return;
    }
    try {
      const verification = verifyPdfToExcel({
        organizationId: req.user!.organization_id,
        userId: req.user!.id,
        pdfDocumentId: parsed.data.pdf_document_id,
        excelDocumentId: parsed.data.excel_document_id,
        columnMapping: parsed.data.column_mapping,
      });
      res.status(201).json(verification);
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : 'PDF-to-Excel verification failed.' });
    }
  });

  app.get('/api/verification/', requireAuth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare('SELECT * FROM cross_verifications WHERE organization_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(req.user!.organization_id) as Array<Record<string, unknown>>;
    res.json({
      results: rows.map((r) => ({
        ...r,
        summary: JSON.parse((r.summary_json as string) || '{}'),
        column_mapping: JSON.parse((r.column_mapping_json as string) || '{}'),
      })),
    });
  });

  app.get('/api/verification/:id/', requireAuth, (req: AuthedRequest, res) => {
    const row = db
      .prepare('SELECT * FROM cross_verifications WHERE id = ? AND organization_id = ?')
      .get(req.params.id, req.user!.organization_id) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ detail: 'Verification report not found.' });
      return;
    }
    const items = db
      .prepare('SELECT * FROM verification_results WHERE cross_verification_id = ?')
      .all(req.params.id);
    res.json({
      ...row,
      summary: JSON.parse((row.summary_json as string) || '{}'),
      column_mapping: JSON.parse((row.column_mapping_json as string) || '{}'),
      results: items,
    });
  });

  // ── SEARCH (KEYWORD + SEMANTIC) ─────────────────────────────────────────────
  app.get('/api/search/keyword/', requireAuth, (req: AuthedRequest, res) => {
    const results = keywordSearchDocuments({
      organizationId: req.user!.organization_id,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      invoice_number: typeof req.query.invoice_number === 'string' ? req.query.invoice_number : undefined,
      supplier: typeof req.query.supplier === 'string' ? req.query.supplier : undefined,
      customer: typeof req.query.customer === 'string' ? req.query.customer : undefined,
      currency: typeof req.query.currency === 'string' ? req.query.currency : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      validation_status:
        req.query.validation_status === 'valid' || req.query.validation_status === 'flagged'
          ? req.query.validation_status
          : undefined,
      date_from: typeof req.query.date_from === 'string' ? req.query.date_from : undefined,
      date_to: typeof req.query.date_to === 'string' ? req.query.date_to : undefined,
      amount_min: typeof req.query.amount_min === 'string' && req.query.amount_min ? Number(req.query.amount_min) : undefined,
      amount_max: typeof req.query.amount_max === 'string' && req.query.amount_max ? Number(req.query.amount_max) : undefined,
    });
    res.json({ mode: 'keyword', count: results.length, results });
  });

  app.post('/api/search/semantic/', requireAuth, async (req: AuthedRequest, res) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    if (!query) {
      res.status(400).json({ detail: 'Provide a natural-language search query.' });
      return;
    }
    try {
      const output = await semanticSearchDocuments({
        organizationId: req.user!.organization_id,
        query,
        currency: typeof req.body?.currency === 'string' ? req.body.currency : undefined,
        supplier: typeof req.body?.supplier === 'string' ? req.body.supplier : undefined,
      });
      res.json(output);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Semantic search failed.';
      const status = /GEMINI_API_KEY is not configured/i.test(msg) ? 503 : 502;
      res.status(status).json({ detail: msg });
    }
  });

  app.get('/api/search/', requireAuth, (req: AuthedRequest, res) => {
    const results = keywordSearchDocuments({
      organizationId: req.user!.organization_id,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
    });
    res.json({ mode: 'keyword', count: results.length, results });
  });

  // ── DASHBOARD STATISTICS & AUDIT LOGS ───────────────────────────────────────
  app.get('/api/dashboard/statistics/', requireAuth, (req: AuthedRequest, res) => {
    const orgId = req.user!.organization_id;
    const counts = db
      .prepare(
        `SELECT
          COUNT(*) as total_documents,
          SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) as completed_documents,
          SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) as failed_documents,
          SUM(CASE WHEN status = 'NEEDS_REVIEW' THEN 1 ELSE 0 END) as needs_review_documents,
          SUM(CASE WHEN status IN ('UPLOADED','QUEUED','EXTRACTING','AI_PROCESSING','VALIDATING','INDEXING') THEN 1 ELSE 0 END) as active_jobs,
          AVG(processing_time_ms) as avg_processing_ms
         FROM documents WHERE organization_id = ?`
      )
      .get(orgId) as Record<string, number | null>;

    const validationBreakdown = db
      .prepare(
        `SELECT ve.rule_code, COUNT(*) as count
         FROM validation_errors ve
         JOIN documents d ON d.id = ve.document_id
         WHERE d.organization_id = ? AND ve.resolved = 0
         GROUP BY ve.rule_code
         ORDER BY count DESC`
      )
      .all(orgId);

    const recentActivity = db
      .prepare(
        `SELECT al.id, al.action, al.target_type, al.target_id, al.details_json, al.created_at, u.email as actor_email
         FROM audit_logs al
         LEFT JOIN users u ON u.id = al.user_id
         WHERE al.organization_id = ?
         ORDER BY al.created_at DESC
         LIMIT 15`
      )
      .all(orgId) as Array<Record<string, unknown>>;

    res.json({
      summary: {
        total_documents: counts.total_documents ?? 0,
        completed_documents: counts.completed_documents ?? 0,
        failed_documents: counts.failed_documents ?? 0,
        needs_review_documents: counts.needs_review_documents ?? 0,
        active_jobs: counts.active_jobs ?? 0,
        avg_processing_ms: counts.avg_processing_ms ? Math.round(counts.avg_processing_ms) : null,
      },
      validation_breakdown: validationBreakdown,
      recent_activity: recentActivity.map((a) => ({
        ...a,
        details: JSON.parse((a.details_json as string) || '{}'),
      })),
    });
  });

  // ── EVALUATION BENCHMARK RUNNER (TASK 7) ────────────────────────────────────
  app.get('/api/evaluation/', requireAuth, (req: AuthedRequest, res) => {
    const runs = db
      .prepare('SELECT * FROM evaluation_runs WHERE organization_id = ? ORDER BY created_at DESC LIMIT 10')
      .all(req.user!.organization_id) as Array<Record<string, unknown>>;
    res.json({
      runs: runs.map((r) => ({
        ...r,
        samples: JSON.parse((r.details_json as string) || '[]'),
      })),
    });
  });

  app.post('/api/evaluation/run/', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const report = await runBenchmarkEvaluation(req.user!.organization_id);
      res.status(201).json(report);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Evaluation run failed.';
      const status = /GEMINI_API_KEY is not configured/i.test(msg) ? 503 : 502;
      res.status(status).json({
        detail: msg,
      });
    }
  });

  // Ensure unmatched /api/* routes always return JSON 404 (never fall through to SPA HTML)
  app.use('/api', (_req, res) => {
    res.status(404).json({ detail: 'API endpoint not found.' });
  });

  // Global Express JSON error handler (e.g. Multer upload limits, malformed JSON bodies)
  app.use((err: unknown, _req: Request, res: Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const status =
      typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 400;
    const message = err instanceof Error ? err.message : 'Unexpected server request error.';
    res.status(status).json({ detail: message });
  });

  return app;
}

async function startServer() {
  const app = createApp();
  const port = 3000;

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`DocLedger AI running on http://0.0.0.0:${port}`);
  });
}

// Only start HTTP listener when executed directly (allows Supertest/unit tests to import createApp cleanly)
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]).endsWith('server.ts');
const isProdBundle = process.argv[1] && path.resolve(process.argv[1]).endsWith('server.mjs');
if (isDirectRun || isProdBundle) {
  void startServer();
}
