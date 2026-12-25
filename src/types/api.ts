export interface User {
  id: string;
  organization_id: string;
  email: string;
  full_name: string;
  role: string;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  rounding_tolerance_cents: number;
  max_upload_mb: number;
  pdf_batch_size: number;
}

export interface DocumentListItem {
  id: string;
  filename: string;
  file_type: 'pdf' | 'image' | 'spreadsheet';
  status: string;
  page_count: number;
  sheet_count: number;
  created_at: string;
  invoice_number: string | null;
  invoice_date: string | null;
  supplier_name: string | null;
  customer_name: string | null;
  subtotal: number | null;
  tax: number | null;
  total: number | null;
  currency: string | null;
  confidence_score: number | null;
  requires_manual_review: number | boolean;
  validation_error_count: number;
  snippet?: string;
  similarity_score?: number;
}

export interface LineItem {
  id?: string;
  description: string | null;
  quantity: number | null;
  unit_price: number | null;
  tax_rate: number | null;
  line_total: number | null;
  page_reference: number | null;
}

export interface ExtractedInvoice {
  id: string;
  document_id: string;
  invoice_number: string | null;
  invoice_date: string | null;
  supplier_name: string | null;
  customer_name: string | null;
  subtotal: number | null;
  tax: number | null;
  discount: number | null;
  additional_charges: number | null;
  total: number | null;
  currency: string | null;
  confidence_score: number;
  model_confidence: number | null;
  llm_model: string | null;
  prompt_version: string | null;
  missing_fields: string[];
  uncertain_fields: string[];
  evidence: Array<{ field: string; quote: string | null; page_reference: number | null }>;
  requires_manual_review: boolean;
  review_status: string;
  manually_corrected: boolean;
  updated_at: string;
  line_items: LineItem[];
}

export interface ValidationErrorRecord {
  id: string;
  rule_code: string;
  severity: 'error' | 'warning';
  field_name: string;
  expected_value: string | null;
  actual_value: string | null;
  difference_value: string | null;
  page_reference: number | null;
  message: string;
  resolved: number;
  created_at: string;
}

export interface ProcessingJobItem {
  id: string;
  document_id: string;
  filename: string;
  file_type: string;
  status: string;
  stage: string;
  progress_pct: number;
  attempts: number;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface DocumentDetailResponse {
  document: {
    id: string;
    filename: string;
    file_type: string;
    mime_type: string;
    file_size: number;
    sha256: string;
    page_count: number;
    sheet_count: number;
    status: string;
    progress_pct: number;
    current_stage: string;
    processing_time_ms: number | null;
    error_message: string | null;
    is_duplicate_upload: number;
    created_at: string;
  };
  pages: Array<{
    page_number: number;
    is_scanned: number;
    ocr_used: number;
    ocr_confidence: number | null;
    extracted_text: string;
    quality_notes: string[];
  }>;
  extracted_text: {
    full_text: string;
    structured: {
      sheets?: Array<{
        sheetName: string;
        headers: string[];
        rowCount: number;
        rows: Array<Record<string, unknown>>;
      }>;
    };
    ocr_used: boolean;
    quality_warnings: string[];
  } | null;
  jobs: ProcessingJobItem[];
}

export interface DashboardStatsResponse {
  summary: {
    total_documents: number;
    completed_documents: number;
    failed_documents: number;
    needs_review_documents: number;
    active_jobs: number;
    avg_processing_ms: number | null;
  };
  validation_breakdown: Array<{ rule_code: string; count: number }>;
  recent_activity: Array<{
    id: string;
    action: string;
    target_type: string;
    target_id: string;
    actor_email: string | null;
    details: Record<string, unknown>;
    created_at: string;
  }>;
}

export interface CrossVerificationItem {
  id: string;
  mode: 'pdf_pdf' | 'pdf_excel';
  status: string;
  match_score: number;
  summary: Record<string, unknown>;
  created_at: string;
  results?: Array<{
    field_name: string;
    primary_value: string | null;
    target_value: string | null;
    difference_value: string | null;
    status: string;
    notes: string;
  }>;
}

export interface EvaluationRun {
  id: string;
  dataset_name: string;
  total_samples: number;
  field_accuracy: number;
  invoice_accuracy: number;
  validation_accuracy: number;
  avg_processing_ms: number;
  success_rate: number;
  failure_rate: number;
  samples: Array<Record<string, unknown>>;
  created_at: string;
}
