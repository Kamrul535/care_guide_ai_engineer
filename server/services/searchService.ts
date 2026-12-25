import { db } from '../db.ts';
import { formatCentsStr, toCents } from '../types.ts';
import { cosineSimilarity, getExtractionProvider } from './aiExtractor.ts';

export interface KeywordSearchParams {
  organizationId: string;
  q?: string;
  invoice_number?: string;
  supplier?: string;
  customer?: string;
  currency?: string;
  status?: string;
  validation_status?: 'valid' | 'flagged';
  date_from?: string;
  date_to?: string;
  amount_min?: number;
  amount_max?: number;
  limit?: number;
  offset?: number;
}

export function keywordSearchDocuments(params: KeywordSearchParams) {
  const conditions: string[] = ['d.organization_id = ?'];
  const values: Array<string | number> = [params.organizationId];

  if (params.q && params.q.trim()) {
    const like = `%${params.q.trim()}%`;
    conditions.push(
      `(d.filename LIKE ? OR COALESCE(i.invoice_number, '') LIKE ? OR COALESCE(i.supplier_name, '') LIKE ? OR COALESCE(i.customer_name, '') LIKE ? OR COALESCE(et.full_text, '') LIKE ?)`
    );
    values.push(like, like, like, like, like);
  }
  if (params.invoice_number && params.invoice_number.trim()) {
    conditions.push(`LOWER(COALESCE(i.invoice_number, '')) LIKE LOWER(?)`);
    values.push(`%${params.invoice_number.trim()}%`);
  }
  if (params.supplier && params.supplier.trim()) {
    conditions.push(`LOWER(COALESCE(i.supplier_name, '')) LIKE LOWER(?)`);
    values.push(`%${params.supplier.trim()}%`);
  }
  if (params.customer && params.customer.trim()) {
    conditions.push(`LOWER(COALESCE(i.customer_name, '')) LIKE LOWER(?)`);
    values.push(`%${params.customer.trim()}%`);
  }
  if (params.currency && params.currency.trim()) {
    conditions.push(`UPPER(COALESCE(i.currency, '')) = UPPER(?)`);
    values.push(params.currency.trim());
  }
  if (params.status && params.status.trim()) {
    conditions.push(`d.status = ?`);
    values.push(params.status.trim());
  }
  if (params.validation_status === 'valid') {
    conditions.push(`COALESCE(i.requires_manual_review, 0) = 0 AND d.status = 'COMPLETED'`);
  } else if (params.validation_status === 'flagged') {
    conditions.push(`(COALESCE(i.requires_manual_review, 0) = 1 OR d.status = 'NEEDS_REVIEW')`);
  }
  if (params.date_from) {
    conditions.push(`COALESCE(i.invoice_date, '') >= ?`);
    values.push(params.date_from);
  }
  if (params.date_to) {
    conditions.push(`COALESCE(i.invoice_date, '') <= ?`);
    values.push(params.date_to);
  }
  if (params.amount_min !== undefined && !Number.isNaN(params.amount_min)) {
    const minCents = toCents(params.amount_min);
    if (minCents !== null) {
      conditions.push(`i.total_cents >= ?`);
      values.push(minCents);
    }
  }
  if (params.amount_max !== undefined && !Number.isNaN(params.amount_max)) {
    const maxCents = toCents(params.amount_max);
    if (maxCents !== null) {
      conditions.push(`i.total_cents <= ?`);
      values.push(maxCents);
    }
  }

  const limit = Math.min(100, Math.max(1, params.limit ?? 50));
  const offset = Math.max(0, params.offset ?? 0);

  const sql = `
    SELECT
      d.id, d.filename, d.file_type, d.status, d.page_count, d.sheet_count, d.created_at,
      i.invoice_number, i.invoice_date, i.supplier_name, i.customer_name,
      i.subtotal_cents, i.tax_cents, i.total_cents, i.currency, i.confidence_score, i.requires_manual_review,
      (SELECT COUNT(*) FROM validation_errors ve WHERE ve.document_id = d.id AND ve.resolved = 0) as validation_error_count,
      SUBSTR(COALESCE(et.full_text, ''), 1, 220) as snippet
    FROM documents d
    LEFT JOIN invoices i ON i.document_id = d.id
    LEFT JOIN extracted_texts et ON et.document_id = d.id
    WHERE ${conditions.join(' AND ')}
    ORDER BY d.created_at DESC
    LIMIT ? OFFSET ?
  `;

  const rows = db.prepare(sql).all(...values, limit, offset) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    ...r,
    subtotal: r.subtotal_cents !== null ? Number(formatCentsStr(r.subtotal_cents as number)) : null,
    tax: r.tax_cents !== null ? Number(formatCentsStr(r.tax_cents as number)) : null,
    total: r.total_cents !== null ? Number(formatCentsStr(r.total_cents as number)) : null,
  }));
}

export async function semanticSearchDocuments(params: {
  organizationId: string;
  query: string;
  currency?: string;
  supplier?: string;
  topK?: number;
}) {
  const provider = getExtractionProvider();
  const queryVec = await provider.embedText(params.query);
  if (!queryVec.length) {
    return { mode: 'semantic_fallback_keyword', results: keywordSearchDocuments({ organizationId: params.organizationId, q: params.query }) };
  }

  const conditions = ['de.organization_id = ?'];
  const values: Array<string | number> = [params.organizationId];
  if (params.currency) {
    conditions.push(`UPPER(COALESCE(i.currency, '')) = UPPER(?)`);
    values.push(params.currency);
  }
  if (params.supplier) {
    conditions.push(`LOWER(COALESCE(i.supplier_name, '')) LIKE LOWER(?)`);
    values.push(`%${params.supplier}%`);
  }

  const candidates = db
    .prepare(
      `SELECT de.document_id, de.chunk_text, de.embedding_json,
              d.filename, d.file_type, d.status, d.created_at,
              i.invoice_number, i.invoice_date, i.supplier_name, i.customer_name,
              i.subtotal_cents, i.tax_cents, i.total_cents, i.currency, i.requires_manual_review
       FROM document_embeddings de
       JOIN documents d ON d.id = de.document_id
       LEFT JOIN invoices i ON i.document_id = d.id
       WHERE ${conditions.join(' AND ')}`
    )
    .all(...values) as Array<Record<string, unknown>>;

  const scored = candidates
    .map((row) => {
      const vec = JSON.parse((row.embedding_json as string) || '[]') as number[];
      const similarity = cosineSimilarity(queryVec, vec);
      return {
        id: row.document_id,
        filename: row.filename,
        file_type: row.file_type,
        status: row.status,
        created_at: row.created_at,
        invoice_number: row.invoice_number,
        invoice_date: row.invoice_date,
        supplier_name: row.supplier_name,
        customer_name: row.customer_name,
        currency: row.currency,
        subtotal: row.subtotal_cents !== null ? Number(formatCentsStr(row.subtotal_cents as number)) : null,
        tax: row.tax_cents !== null ? Number(formatCentsStr(row.tax_cents as number)) : null,
        total: row.total_cents !== null ? Number(formatCentsStr(row.total_cents as number)) : null,
        requires_manual_review: Boolean(row.requires_manual_review),
        similarity_score: Number(similarity.toFixed(4)),
        snippet: String(row.chunk_text || '').slice(0, 240),
      };
    })
    .sort((a, b) => b.similarity_score - a.similarity_score)
    .slice(0, params.topK ?? 15);

  return {
    mode: 'semantic_vector',
    disclaimer: 'Semantic similarity ranks conceptual relevance and does not replace deterministic financial validation.',
    results: scored,
  };
}
