import React, { useEffect, useState } from 'react';
import { ArrowLeft, Check, Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { api } from '../lib/apiClient';
import type { DocumentDetailResponse, ExtractedInvoice, LineItem, ValidationErrorRecord } from '../types/api';
import { StatusLabel } from './StatusLabel';

interface DocumentInspectorProps {
  documentId: string;
  onBack: () => void;
  onChanged: () => void;
}

export function DocumentInspector({ documentId, onBack, onChanged }: DocumentInspectorProps) {
  const [detail, setDetail] = useState<DocumentDetailResponse | null>(null);
  const [invoice, setInvoice] = useState<ExtractedInvoice | null>(null);
  const [issues, setIssues] = useState<ValidationErrorRecord[]>([]);
  const [corrections, setCorrections] = useState<
    Array<{ id: string; field_name: string; old_value: string | null; new_value: string | null; reason: string | null; corrected_by_email: string | null; created_at: string }>
  >([]);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [sourceTab, setSourceTab] = useState<'preview' | 'text' | 'sheets'>('text');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Editable invoice form state
  const [formState, setFormState] = useState({
    invoice_number: '',
    invoice_date: '',
    supplier_name: '',
    customer_name: '',
    currency: '',
    subtotal: '',
    tax: '',
    discount: '',
    additional_charges: '',
    total: '',
    reason: 'Manual verification correction',
  });
  const [lineItems, setLineItems] = useState<LineItem[]>([]);

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    setInvoice(null);
    setCorrections([]);
    setIssues([]);
    setPreviewUrl(null);
    try {
      const docRes = await api.getDocument(documentId);
      setDetail(docRes);
      if (docRes.extracted_text?.structured?.sheets?.length) {
        setSourceTab('sheets');
      } else if (docRes.document.file_type === 'pdf' || docRes.document.file_type === 'image') {
        setSourceTab('preview');
      }

      const [valRes, extRes] = await Promise.all([
        api.getValidation(documentId),
        api.getExtraction(documentId).catch(() => null),
      ]);
      setIssues(valRes.issues);
      if (extRes) {
        setInvoice(extRes.invoice);
        setCorrections(extRes.corrections);
        setFormState({
          invoice_number: extRes.invoice.invoice_number ?? '',
          invoice_date: extRes.invoice.invoice_date ?? '',
          supplier_name: extRes.invoice.supplier_name ?? '',
          customer_name: extRes.invoice.customer_name ?? '',
          currency: extRes.invoice.currency ?? '',
          subtotal: extRes.invoice.subtotal !== null ? String(extRes.invoice.subtotal) : '',
          tax: extRes.invoice.tax !== null ? String(extRes.invoice.tax) : '',
          discount: extRes.invoice.discount !== null ? String(extRes.invoice.discount) : '0',
          additional_charges:
            extRes.invoice.additional_charges !== null ? String(extRes.invoice.additional_charges) : '0',
          total: extRes.invoice.total !== null ? String(extRes.invoice.total) : '',
          reason: 'Manual verification correction',
        });
        setLineItems(extRes.invoice.line_items);
      }

      if (docRes.document.file_type === 'pdf' || docRes.document.file_type === 'image') {
        const blobUrl = await api.fetchDocumentPreviewBlobUrl(documentId).catch(() => null);
        setPreviewUrl(blobUrl);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load document details.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId]);

  const toNullableNum = (v: string): number | null => {
    if (v.trim() === '') return null;
    const n = Number(v);
    return Number.isNaN(n) ? null : n;
  };

  const handleSaveCorrections = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    setError(null);
    try {
      const res = await api.saveExtractionCorrections(documentId, {
        invoice_number: formState.invoice_number.trim() || null,
        invoice_date: formState.invoice_date.trim() || null,
        supplier_name: formState.supplier_name.trim() || null,
        customer_name: formState.customer_name.trim() || null,
        currency: formState.currency.trim() || null,
        subtotal: toNullableNum(formState.subtotal),
        tax: toNullableNum(formState.tax),
        discount: toNullableNum(formState.discount) ?? 0,
        additional_charges: toNullableNum(formState.additional_charges) ?? 0,
        total: toNullableNum(formState.total),
        reason: formState.reason,
        line_items: lineItems.map((l) => ({
          description: l.description,
          quantity: l.quantity,
          unit_price: l.unit_price,
          tax_rate: l.tax_rate,
          line_total: l.line_total,
          page_reference: l.page_reference ?? 1,
        })),
      });
      setInvoice(res.invoice);
      setFeedback('Corrections saved, audit log updated, and deterministic validation re-run.');
      await loadAll();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save corrections.');
    } finally {
      setSaving(false);
    }
  };

  const handleApprove = async () => {
    setSaving(true);
    try {
      await api.approveReview(documentId);
      setFeedback('Document marked APPROVED.');
      await loadAll();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleReprocess = async () => {
    setSaving(true);
    try {
      await api.reprocessDocument(documentId);
      setFeedback('Reprocessing job queued.');
      await loadAll();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reprocess failed.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 text-sm text-slate-600">
        Loading document inspection workbench...
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8">
        <p className="text-sm text-red-700">{error || 'Document not found.'}</p>
        <button type="button" onClick={onBack} className="mt-4 text-xs text-blue-600 hover:underline">
          Back to Documents
        </button>
      </div>
    );
  }

  const sheets = detail.extracted_text?.structured?.sheets ?? [];

  return (
    <div className="space-y-5">
      {/* Top Action Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-lg px-5 py-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="p-2 border border-slate-200 rounded-md hover:bg-slate-50 text-slate-700"
            aria-label="Back to list"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 truncate">{detail.document.filename}</h2>
            <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
              {detail.document.file_type.toUpperCase()} · {detail.document.page_count} page(s) ·{' '}
              {(detail.document.file_size / 1024).toFixed(1)} KB · SHA-256 {detail.document.sha256.slice(0, 12)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <StatusLabel status={detail.document.status} />
          <button
            type="button"
            onClick={handleReprocess}
            disabled={saving}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Reprocess</span>
          </button>
          {invoice && (
            <button
              type="button"
              onClick={handleApprove}
              disabled={saving}
              className="px-3 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Check className="h-3.5 w-3.5" />
              <span>Approve Record</span>
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-800">{feedback}</div>
      )}
      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">{error}</div>
      )}
      {detail.document.error_message && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
          <strong className="font-semibold">Processing Error: </strong>
          {detail.document.error_message}
        </div>
      )}

      {/* Split Inspection Pane */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Pane: Source Preview, Page Texts, Spreadsheet Sheets */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-900">Source Evidence</span>
            <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-md">
              {(detail.document.file_type === 'pdf' || detail.document.file_type === 'image') && (
                <button
                  type="button"
                  onClick={() => setSourceTab('preview')}
                  className={`px-2.5 py-1 text-xs rounded ${
                    sourceTab === 'preview' ? 'bg-white text-slate-900 font-medium' : 'text-slate-600'
                  }`}
                >
                  Preview
                </button>
              )}
              <button
                type="button"
                onClick={() => setSourceTab('text')}
                className={`px-2.5 py-1 text-xs rounded ${
                  sourceTab === 'text' ? 'bg-white text-slate-900 font-medium' : 'text-slate-600'
                }`}
              >
                Extracted Text
              </button>
              {sheets.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSourceTab('sheets')}
                  className={`px-2.5 py-1 text-xs rounded ${
                    sourceTab === 'sheets' ? 'bg-white text-slate-900 font-medium' : 'text-slate-600'
                  }`}
                >
                  Sheets ({sheets.length})
                </button>
              )}
            </div>
          </div>

          {detail.extracted_text?.quality_warnings && detail.extracted_text.quality_warnings.length > 0 && (
            <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 text-xs text-amber-800 space-y-1">
              {detail.extracted_text.quality_warnings.map((w, idx) => (
                <p key={idx}>{w}</p>
              ))}
            </div>
          )}

          <div className="p-4 max-h-[680px] overflow-auto">
            {sourceTab === 'preview' && previewUrl && detail.document.file_type === 'pdf' && (
              <iframe title={detail.document.filename} src={previewUrl} className="w-full h-[600px] border border-slate-200 rounded" />
            )}
            {sourceTab === 'preview' && previewUrl && detail.document.file_type === 'image' && (
              <img
                src={previewUrl}
                alt={detail.document.filename}
                referrerPolicy="no-referrer"
                className="max-w-full h-auto rounded border border-slate-200"
              />
            )}
            {sourceTab === 'text' && (
              <div className="space-y-4">
                {detail.pages.length > 0 ? (
                  detail.pages.map((p) => (
                    <div key={p.page_number} className="border-b border-slate-100 pb-3 last:border-b-0">
                      <p className="text-xs font-mono font-semibold text-slate-700 mb-1">
                        Page {p.page_number} · {p.ocr_used ? 'OCR' : 'Digital Text'}
                        {p.ocr_confidence !== null ? ` · Conf ${(p.ocr_confidence * 100).toFixed(0)}%` : ''}
                      </p>
                      <pre className="text-xs font-mono text-slate-700 whitespace-pre-wrap break-words bg-slate-50 p-3 rounded border border-slate-200">
                        {p.extracted_text || '[No text extracted on this page]'}
                      </pre>
                    </div>
                  ))
                ) : (
                  <pre className="text-xs font-mono text-slate-700 whitespace-pre-wrap break-words">
                    {detail.extracted_text?.full_text || 'No extracted text available.'}
                  </pre>
                )}
              </div>
            )}
            {sourceTab === 'sheets' && (
              <div className="space-y-6">
                {sheets.map((sheet) => (
                  <div key={sheet.sheetName}>
                    <p className="text-xs font-semibold text-slate-900 mb-2">
                      Worksheet: {sheet.sheetName} ({sheet.rowCount} rows)
                    </p>
                    <div className="overflow-x-auto border border-slate-200 rounded">
                      <table className="min-w-full text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200">
                          <tr>
                            {sheet.headers.map((h) => (
                              <th key={h} className="px-2.5 py-2 text-left font-medium text-slate-700 whitespace-nowrap">
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {sheet.rows.slice(0, 50).map((row, rIdx) => (
                            <tr key={rIdx}>
                              {sheet.headers.map((h) => (
                                <td key={h} className="px-2.5 py-1.5 text-slate-700 font-mono whitespace-nowrap">
                                  {row[h] !== null && row[h] !== undefined ? String(row[h]) : '—'}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Pane: Structured Invoice, Validation Errors, Line Items, Audit Trail */}
        <div className="xl:col-span-7 space-y-5">
          {/* Validation Issues */}
          <div className="bg-white border border-slate-200 rounded-lg">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Deterministic Financial Validation ({issues.length} {issues.length === 1 ? 'finding' : 'findings'})
              </h3>
              {invoice && (
                <span className="text-xs font-mono tabular-nums text-slate-600">
                  Calibrated Confidence {(invoice.confidence_score * 100).toFixed(0)}% · {invoice.llm_model}
                </span>
              )}
            </div>
            <div className="divide-y divide-slate-100">
              {issues.length === 0 ? (
                <p className="px-5 py-4 text-xs text-emerald-700">
                  All deterministic field, arithmetic, and duplicate checks passed.
                </p>
              ) : (
                issues.map((iss) => (
                  <div key={iss.id} className="px-5 py-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-slate-900">
                        {iss.rule_code} · {iss.field_name}
                      </span>
                      <StatusLabel status={iss.severity === 'error' ? 'ERROR' : 'WARNING'} />
                    </div>
                    <p className="text-slate-700">{iss.message}</p>
                    {(iss.expected_value || iss.actual_value) && (
                      <p className="font-mono tabular-nums text-slate-500">
                        Expected: {iss.expected_value ?? '—'} · Extracted: {iss.actual_value ?? '—'}
                        {iss.difference_value ? ` · Diff: ${iss.difference_value}` : ''}
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Editable Invoice & Line Items Form */}
          {invoice ? (
            <form onSubmit={handleSaveCorrections} className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Structured Invoice Data & Manual Correction</h3>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md inline-flex items-center gap-1.5"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{saving ? 'Saving...' : 'Save Corrections & Revalidate'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[
                  ['invoice_number', 'Invoice Number'],
                  ['invoice_date', 'Invoice Date (YYYY-MM-DD)'],
                  ['supplier_name', 'Supplier Name'],
                  ['customer_name', 'Customer Name'],
                  ['currency', 'Currency (ISO)'],
                  ['subtotal', 'Subtotal'],
                  ['tax', 'Tax'],
                  ['discount', 'Discount'],
                  ['additional_charges', 'Additional Charges'],
                  ['total', 'Total Amount'],
                ].map(([key, label]) => {
                  const isNumeric = ['subtotal', 'tax', 'discount', 'additional_charges', 'total'].includes(key);
                  const isUncertain = invoice.uncertain_fields.includes(key) || invoice.missing_fields.includes(key);
                  return (
                    <div key={key}>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        {label} {isUncertain && <span className="text-amber-700">(Review)</span>}
                      </label>
                      <input
                        type={isNumeric ? 'number' : 'text'}
                        step={isNumeric ? '0.01' : undefined}
                        value={formState[key as keyof typeof formState]}
                        onChange={(e) => setFormState((prev) => ({ ...prev, [key]: e.target.value }))}
                        placeholder="null"
                        className={`w-full px-3 py-1.5 text-sm border rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 ${
                          isNumeric ? 'font-mono tabular-nums' : ''
                        } ${isUncertain ? 'border-amber-300 bg-amber-50/30' : 'border-slate-300'}`}
                      />
                    </div>
                  );
                })}
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-xs font-semibold text-slate-900">Line Items ({lineItems.length})</h4>
                  <button
                    type="button"
                    onClick={() =>
                      setLineItems((prev) => [
                        ...prev,
                        { description: '', quantity: 1, unit_price: 0, tax_rate: null, line_total: 0, page_reference: 1 },
                      ])
                    }
                    className="text-xs font-medium text-blue-600 hover:underline inline-flex items-center gap-1"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Line Item</span>
                  </button>
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-md">
                  <table className="min-w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium text-slate-700">Description</th>
                        <th className="px-3 py-2 text-right font-medium text-slate-700">Qty</th>
                        <th className="px-3 py-2 text-right font-medium text-slate-700">Unit Price</th>
                        <th className="px-3 py-2 text-right font-medium text-slate-700">Line Total</th>
                        <th className="px-2 py-2" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {lineItems.map((item, idx) => (
                        <tr key={idx}>
                          <td className="p-2">
                            <input
                              type="text"
                              value={item.description ?? ''}
                              onChange={(e) =>
                                setLineItems((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, description: e.target.value } : row))
                                )
                              }
                              className="w-full px-2 py-1 border border-slate-200 rounded text-xs"
                            />
                          </td>
                          <td className="p-2 w-20">
                            <input
                              type="number"
                              step="0.01"
                              value={item.quantity ?? ''}
                              onChange={(e) =>
                                setLineItems((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, quantity: toNullableNum(e.target.value) } : row
                                  )
                                )
                              }
                              className="w-full px-2 py-1 border border-slate-200 rounded text-xs text-right font-mono tabular-nums"
                            />
                          </td>
                          <td className="p-2 w-28">
                            <input
                              type="number"
                              step="0.01"
                              value={item.unit_price ?? ''}
                              onChange={(e) =>
                                setLineItems((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, unit_price: toNullableNum(e.target.value) } : row
                                  )
                                )
                              }
                              className="w-full px-2 py-1 border border-slate-200 rounded text-xs text-right font-mono tabular-nums"
                            />
                          </td>
                          <td className="p-2 w-28">
                            <input
                              type="number"
                              step="0.01"
                              value={item.line_total ?? ''}
                              onChange={(e) =>
                                setLineItems((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, line_total: toNullableNum(e.target.value) } : row
                                  )
                                )
                              }
                              className="w-full px-2 py-1 border border-slate-200 rounded text-xs text-right font-mono tabular-nums"
                            />
                          </td>
                          <td className="p-2 text-center">
                            <button
                              type="button"
                              onClick={() => setLineItems((prev) => prev.filter((_, i) => i !== idx))}
                              className="text-slate-400 hover:text-red-600"
                              aria-label="Delete line item"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                      {lineItems.length === 0 && (
                        <tr>
                          <td colSpan={5} className="px-3 py-4 text-center text-slate-500">
                            No line items extracted.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Audit Correction Reason</label>
                <input
                  type="text"
                  value={formState.reason}
                  onChange={(e) => setFormState((prev) => ({ ...prev, reason: e.target.value }))}
                  className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md"
                />
              </div>
            </form>
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg p-6 text-xs text-slate-600">
              No extracted invoice payload available yet. If the document is queued or failed, use Reprocess above.
            </div>
          )}

          {/* Evidence & Correction Audit Trail */}
          {corrections.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg">
              <div className="px-5 py-3 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900">Manual Correction History</h3>
              </div>
              <div className="divide-y divide-slate-100">
                {corrections.map((c) => (
                  <div key={c.id} className="px-5 py-2.5 text-xs flex items-center justify-between gap-4">
                    <div>
                      <span className="font-mono font-medium text-slate-900">{c.field_name}</span>:{' '}
                      <span className="text-red-700 line-through">{c.old_value}</span> →{' '}
                      <span className="text-emerald-700 font-medium">{c.new_value}</span>
                      <span className="text-slate-500"> · {c.reason}</span>
                    </div>
                    <span className="font-mono text-slate-500 shrink-0">{c.corrected_by_email || 'Reviewer'}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
