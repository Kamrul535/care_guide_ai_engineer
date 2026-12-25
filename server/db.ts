import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const dbFile = process.env.DOCINTEL_DB_PATH
  ? path.resolve(process.env.DOCINTEL_DB_PATH)
  : path.resolve(process.cwd(), '.data', 'docintel.sqlite');

fs.mkdirSync(path.dirname(dbFile), { recursive: true });

export const db = new DatabaseSync(dbFile);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      rounding_tolerance_cents INTEGER NOT NULL DEFAULT 2,
      max_upload_mb INTEGER NOT NULL DEFAULT 50,
      pdf_batch_size INTEGER NOT NULL DEFAULT 20,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      email TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'analyst',
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      revoked INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      filename TEXT NOT NULL,
      file_type TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      storage_rel_path TEXT NOT NULL,
      page_count INTEGER NOT NULL DEFAULT 1,
      sheet_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'UPLOADED',
      progress_pct INTEGER NOT NULL DEFAULT 0,
      current_stage TEXT NOT NULL DEFAULT 'UPLOADED',
      processing_time_ms INTEGER,
      error_message TEXT,
      is_duplicate_upload INTEGER NOT NULL DEFAULT 0,
      duplicate_of_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_documents_org_status ON documents(organization_id, status);
    CREATE INDEX IF NOT EXISTS idx_documents_org_sha256 ON documents(organization_id, sha256);

    CREATE TABLE IF NOT EXISTS document_pages (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      page_number INTEGER NOT NULL,
      is_scanned INTEGER NOT NULL DEFAULT 0,
      ocr_used INTEGER NOT NULL DEFAULT 0,
      ocr_confidence REAL,
      extracted_text TEXT NOT NULL DEFAULT '',
      quality_notes_json TEXT NOT NULL DEFAULT '[]'
    );

    CREATE INDEX IF NOT EXISTS idx_doc_pages_doc ON document_pages(document_id, page_number);

    CREATE TABLE IF NOT EXISTS extracted_texts (
      document_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
      full_text TEXT NOT NULL DEFAULT '',
      structured_json TEXT NOT NULL DEFAULT '{}',
      ocr_used INTEGER NOT NULL DEFAULT 0,
      quality_warnings_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS processing_jobs (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'QUEUED',
      stage TEXT NOT NULL DEFAULT 'QUEUED',
      progress_pct INTEGER NOT NULL DEFAULT 0,
      attempts INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      started_at TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_jobs_org_status ON processing_jobs(organization_id, status);

    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL UNIQUE REFERENCES documents(id) ON DELETE CASCADE,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      invoice_number TEXT,
      invoice_date TEXT,
      supplier_name TEXT,
      customer_name TEXT,
      subtotal_cents INTEGER,
      tax_cents INTEGER,
      discount_cents INTEGER DEFAULT 0,
      additional_charges_cents INTEGER DEFAULT 0,
      total_cents INTEGER,
      currency TEXT,
      confidence_score REAL NOT NULL DEFAULT 0,
      model_confidence REAL,
      llm_model TEXT,
      prompt_version TEXT,
      missing_fields_json TEXT NOT NULL DEFAULT '[]',
      uncertain_fields_json TEXT NOT NULL DEFAULT '[]',
      evidence_json TEXT NOT NULL DEFAULT '[]',
      raw_ai_json TEXT NOT NULL DEFAULT '{}',
      requires_manual_review INTEGER NOT NULL DEFAULT 0,
      review_status TEXT NOT NULL DEFAULT 'PENDING',
      manually_corrected INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_invoices_org_num ON invoices(organization_id, invoice_number);
    CREATE INDEX IF NOT EXISTS idx_invoices_org_supplier ON invoices(organization_id, supplier_name);

    CREATE TABLE IF NOT EXISTS invoice_line_items (
      id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      line_order INTEGER NOT NULL,
      description TEXT,
      quantity_scaled INTEGER,
      unit_price_cents INTEGER,
      tax_rate_bps INTEGER,
      line_total_cents INTEGER,
      page_reference INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_line_items_inv ON invoice_line_items(invoice_id, line_order);

    CREATE TABLE IF NOT EXISTS validation_errors (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      invoice_id TEXT REFERENCES invoices(id) ON DELETE CASCADE,
      rule_code TEXT NOT NULL,
      severity TEXT NOT NULL,
      field_name TEXT NOT NULL,
      expected_value TEXT,
      actual_value TEXT,
      difference_value TEXT,
      page_reference INTEGER,
      message TEXT NOT NULL,
      resolved INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_validation_doc ON validation_errors(document_id);

    CREATE TABLE IF NOT EXISTS cross_verifications (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      mode TEXT NOT NULL,
      primary_document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      target_document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      column_mapping_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL,
      match_score REAL NOT NULL DEFAULT 0,
      summary_json TEXT NOT NULL DEFAULT '{}',
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS verification_results (
      id TEXT PRIMARY KEY,
      cross_verification_id TEXT NOT NULL REFERENCES cross_verifications(id) ON DELETE CASCADE,
      field_name TEXT NOT NULL,
      primary_value TEXT,
      target_value TEXT,
      difference_value TEXT,
      status TEXT NOT NULL,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS manual_corrections (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      field_name TEXT NOT NULL,
      old_value TEXT,
      new_value TEXT,
      reason TEXT,
      corrected_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_audit_org_created ON audit_logs(organization_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS document_embeddings (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      chunk_index INTEGER NOT NULL,
      chunk_text TEXT NOT NULL,
      embedding_json TEXT NOT NULL,
      model_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_embeddings_org_doc ON document_embeddings(organization_id, document_id);

    CREATE TABLE IF NOT EXISTS evaluation_runs (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      dataset_name TEXT NOT NULL,
      total_samples INTEGER NOT NULL,
      field_accuracy REAL NOT NULL,
      invoice_accuracy REAL NOT NULL,
      validation_accuracy REAL NOT NULL,
      avg_processing_ms REAL NOT NULL,
      success_rate REAL NOT NULL,
      failure_rate REAL NOT NULL,
      details_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, keyHex] = stored.split(':');
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

export function seedDefaultOrganizationIfEmpty(): void {
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM organizations').get() as { cnt: number };
  if (countRow.cnt > 0) return;

  const now = new Date().toISOString();
  const orgId = 'org-acme-finance';
  db.prepare(
    `INSERT INTO organizations (id, name, slug, rounding_tolerance_cents, max_upload_mb, pdf_batch_size, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(orgId, 'Acme Financial Ops', 'acme-financial-ops', 2, 50, 20, now);

  // Seed a clearly labeled demo workspace user so reviewers can test immediately or register their own org
  db.prepare(
    `INSERT INTO users (id, organization_id, email, full_name, role, password_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    'user-demo-admin',
    orgId,
    'demo@docledger.local',
    'Lead Finance Reviewer',
    'admin',
    hashPassword('DemoReview!2026'),
    now
  );
}
