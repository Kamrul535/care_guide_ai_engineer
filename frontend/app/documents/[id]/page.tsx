"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, RotateCw, Trash2 } from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { AppShell } from "@/components/AppShell";
import { StatusLabel } from "@/components/StatusLabel";
import { invoiceCorrectionSchema, type InvoiceCorrectionValues } from "@/schemas/invoice";
import { API_BASE, apiClient, getAccessToken } from "@/services/api";

interface ValidationIssue {
  id: string;
  rule_code: string;
  severity: string;
  field_name: string;
  expected_value: string | null;
  actual_value: string | null;
  difference_value: string | null;
  page_reference: number | null;
  message: string;
}

interface SheetData {
  sheet_name: string;
  headers: string[];
  rows: Array<Record<string, string | number>>;
}

export default function DocumentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const [leftTab, setLeftTab] = useState<"preview" | "text" | "diagnostics">("text");
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const { data: docData, isLoading: docLoading } = useQuery({
    queryKey: ["document", id],
    queryFn: async () => (await apiClient.get(`/documents/${id}/`)).data,
  });

  const { data: extData } = useQuery({
    queryKey: ["extraction", id],
    queryFn: async () => (await apiClient.get(`/documents/${id}/extraction/`)).data,
  });

  useEffect(() => {
    const fileType = docData?.document?.file_type;
    if (!id || (fileType !== "pdf" && fileType !== "image")) return;
    let active = true;
    let objectUrl: string | null = null;
    const token = getAccessToken();
    fetch(`${API_BASE}/documents/${id}/preview/`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!active || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setPreviewBlobUrl(objectUrl);
        setLeftTab("preview");
      })
      .catch(() => {});
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, docData?.document?.file_type]);

  const form = useForm<InvoiceCorrectionValues>({
    resolver: zodResolver(invoiceCorrectionSchema),
    defaultValues: { reason: "Manual verification correction", line_items: [] },
  });

  const { fields, append, remove } = useFieldArray({ control: form.control, name: "line_items" });

  useEffect(() => {
    if (extData?.invoice) {
      form.reset({
        invoice_number: extData.invoice.invoice_number ?? "",
        invoice_date: extData.invoice.invoice_date ?? "",
        supplier_name: extData.invoice.supplier_name ?? "",
        customer_name: extData.invoice.customer_name ?? "",
        currency: extData.invoice.currency ?? "",
        subtotal: extData.invoice.subtotal ?? "",
        tax: extData.invoice.tax ?? "",
        total: extData.invoice.total ?? "",
        reason: "Manual verification correction",
        line_items: extData.invoice.line_items || [],
      });
    }
  }, [extData, form]);

  const saveMutation = useMutation({
    mutationFn: (values: InvoiceCorrectionValues) => apiClient.patch(`/documents/${id}/extraction/`, values),
    onSuccess: (res) => {
      setSaveFeedback(`Saved corrections. Validation issues remaining: ${res.data.issues_count}.`);
      qc.invalidateQueries({ queryKey: ["document", id] });
      qc.invalidateQueries({ queryKey: ["extraction", id] });
    },
  });

  const reprocessMutation = useMutation({
    mutationFn: () => apiClient.post(`/documents/${id}/reprocess/`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["document", id] }),
  });

  const approveMutation = useMutation({
    mutationFn: () => apiClient.post(`/reviews/${id}/approve/`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["document", id] });
      qc.invalidateQueries({ queryKey: ["extraction", id] });
    },
  });

  const doc = docData?.document;
  const inv = extData?.invoice;
  const issues: ValidationIssue[] = docData?.validation_errors ?? [];
  const diagnostics = docData?.extracted_text?.preprocessing_diagnostics ?? {};
  const sheets: SheetData[] = docData?.extracted_text?.structured?.sheets ?? [];
  const corrections = docData?.manual_corrections ?? [];
  const jobs = docData?.processing_jobs ?? [];

  if (docLoading) {
    return (
      <AppShell>
        <p className="text-xs text-slate-500">Loading document details...</p>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-3">
              <h1 className="font-display text-xl font-bold text-slate-900">{doc?.filename || "Document Inspector"}</h1>
              <StatusLabel status={doc?.status} />
            </div>
            {doc && (
              <p className="text-xs text-slate-500 font-mono">
                {doc.file_type.toUpperCase()} · {doc.page_count} page(s) · {(doc.file_size / 1024).toFixed(1)} KB · SHA-256{" "}
                {String(doc.sha256).slice(0, 12)}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => reprocessMutation.mutate()}
              disabled={reprocessMutation.isPending}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-50"
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>Reprocess</span>
            </button>
            {inv && (
              <button
                type="button"
                onClick={() => approveMutation.mutate()}
                disabled={approveMutation.isPending}
                className="px-3.5 py-2 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800"
              >
                Approve Record
              </button>
            )}
          </div>
        </div>

        {(doc?.status === "CORRUPTED_FILE" || doc?.status === "FAILED") && doc?.error_message && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-xs text-red-900 space-y-1">
            <p className="font-semibold">
              {doc.status === "CORRUPTED_FILE" ? "Corrupted File Dead-Letter Reason" : "Processing Failure"}
            </p>
            <p>{doc.error_message}</p>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* Left Panel: Source Preview, Extracted Text & OpenCV Preprocessing Diagnostics */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 flex items-center gap-1 bg-slate-50">
              <button
                type="button"
                onClick={() => setLeftTab("preview")}
                className={`px-3 py-1 text-xs font-medium rounded ${
                  leftTab === "preview" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                }`}
              >
                Source Preview
              </button>
              <button
                type="button"
                onClick={() => setLeftTab("text")}
                className={`px-3 py-1 text-xs font-medium rounded ${
                  leftTab === "text" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                }`}
              >
                Extracted Text
              </button>
              <button
                type="button"
                onClick={() => setLeftTab("diagnostics")}
                className={`px-3 py-1 text-xs font-medium rounded ${
                  leftTab === "diagnostics" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                }`}
              >
                OCR &amp; Preprocessing
              </button>
            </div>

            {leftTab === "preview" && (
              <div className="p-4">
                {doc?.file_type === "pdf" && previewBlobUrl ? (
                  <iframe src={previewBlobUrl} className="w-full h-[560px] border border-slate-200 rounded" title={doc.filename} />
                ) : doc?.file_type === "image" && previewBlobUrl ? (
                  <img
                    src={previewBlobUrl}
                    alt={doc.filename}
                    className="max-h-[560px] mx-auto border border-slate-200 rounded object-contain"
                  />
                ) : sheets.length > 0 ? (
                  <div className="space-y-4 max-h-[560px] overflow-auto">
                    {sheets.map((s) => (
                      <div key={s.sheet_name} className="space-y-2">
                        <p className="text-xs font-semibold text-slate-800">{s.sheet_name}</p>
                        <table className="min-w-full text-[11px] border border-slate-200">
                          <thead className="bg-slate-50 border-b border-slate-200">
                            <tr>
                              {s.headers.map((h) => (
                                <th key={h} className="px-2.5 py-1.5 text-left font-medium text-slate-700">
                                  {h}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {s.rows.slice(0, 50).map((r, rIdx) => (
                              <tr key={rIdx}>
                                {s.headers.map((h) => (
                                  <td key={h} className="px-2.5 py-1 font-mono">
                                    {String(r[h] ?? "")}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">Preview unavailable for this file.</p>
                )}
              </div>
            )}

            {leftTab === "text" && (
              <pre className="p-4 text-xs font-mono whitespace-pre-wrap max-h-[600px] overflow-auto text-slate-800">
                {docData?.extracted_text?.full_text || "No extracted text available."}
              </pre>
            )}

            {leftTab === "diagnostics" && (
              <div className="p-4 space-y-4 text-xs">
                <div>
                  <h3 className="font-semibold text-slate-900 mb-2">OpenCV Preprocessing &amp; OCR Diagnostics</h3>
                  <p className="text-slate-500 mb-3">
                    Logged separately from financial validation findings (border crop, deskew angle, blur Laplacian, confidence).
                  </p>
                  <pre className="bg-slate-50 border border-slate-200 rounded p-3 font-mono text-[11px] overflow-auto">
                    {JSON.stringify(diagnostics, null, 2)}
                  </pre>
                </div>
                {(docData?.extracted_text?.quality_warnings ?? []).length > 0 && (
                  <div>
                    <h3 className="font-semibold text-amber-800 mb-1">OCR Quality Warnings</h3>
                    <ul className="list-disc pl-5 space-y-1 text-amber-900">
                      {docData.extracted_text.quality_warnings.map((w: string, i: number) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right Panel: Validation Findings, Manual Correction Form & Audit History */}
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">Deterministic Validation Findings ({issues.length})</h2>
                {inv && (
                  <span className="text-xs font-mono text-slate-500">
                    Confidence {Math.round((inv.confidence_score || 0) * 100)}% · {inv.llm_model}
                  </span>
                )}
              </div>
              {issues.length === 0 ? (
                <p className="p-4 text-xs text-emerald-700">No financial or structural validation errors detected.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {issues.map((iss) => (
                    <div key={iss.id} className="p-4 space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-slate-900">
                          {iss.rule_code} · {iss.field_name}
                        </span>
                        <StatusLabel status={iss.severity} />
                      </div>
                      <p className="text-slate-700">{iss.message}</p>
                      <p className="font-mono text-[11px] text-slate-500">
                        Expected: {iss.expected_value ?? "null"} · Extracted: {iss.actual_value ?? "null"}
                        {iss.difference_value ? ` · Diff: ${iss.difference_value}` : ""}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {inv && (
              <form
                onSubmit={form.handleSubmit((vals) => saveMutation.mutate(vals))}
                className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900">Manual Field Correction</h2>
                  {saveFeedback && <span className="text-xs text-emerald-700">{saveFeedback}</span>}
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Invoice Number</label>
                    <input {...form.register("invoice_number")} className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded" />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Invoice Date</label>
                    <input {...form.register("invoice_date")} placeholder="YYYY-MM-DD" className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded" />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Supplier</label>
                    <input {...form.register("supplier_name")} className="w-full px-2.5 py-1.5 border border-slate-300 rounded" />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Customer</label>
                    <input {...form.register("customer_name")} className="w-full px-2.5 py-1.5 border border-slate-300 rounded" />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Currency</label>
                    <input {...form.register("currency")} className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded" />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Subtotal</label>
                    <input {...form.register("subtotal")} className="w-full px-2.5 py-1.5 font-mono tabular-nums border border-slate-300 rounded" />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Tax</label>
                    <input {...form.register("tax")} className="w-full px-2.5 py-1.5 font-mono tabular-nums border border-slate-300 rounded" />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Total</label>
                    <input {...form.register("total")} className="w-full px-2.5 py-1.5 font-mono tabular-nums border border-slate-300 rounded" />
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-700">Line Items ({fields.length})</span>
                    <button
                      type="button"
                      onClick={() => append({ description: "", quantity: "1", unit_price: "0.00", line_total: "0.00" })}
                      className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Line</span>
                    </button>
                  </div>
                  {fields.map((field, idx) => (
                    <div key={field.id} className="grid grid-cols-12 gap-2 items-center text-xs">
                      <input
                        {...form.register(`line_items.${idx}.description`)}
                        placeholder="Description"
                        className="col-span-5 px-2 py-1 border border-slate-300 rounded"
                      />
                      <input
                        {...form.register(`line_items.${idx}.quantity`)}
                        placeholder="Qty"
                        className="col-span-2 px-2 py-1 font-mono border border-slate-300 rounded"
                      />
                      <input
                        {...form.register(`line_items.${idx}.unit_price`)}
                        placeholder="Price"
                        className="col-span-2 px-2 py-1 font-mono border border-slate-300 rounded"
                      />
                      <input
                        {...form.register(`line_items.${idx}.line_total`)}
                        placeholder="Total"
                        className="col-span-2 px-2 py-1 font-mono border border-slate-300 rounded"
                      />
                      <button type="button" onClick={() => remove(idx)} className="col-span-1 text-red-600 hover:text-red-800">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Audit Reason</label>
                  <input {...form.register("reason")} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded" />
                </div>

                <button
                  type="submit"
                  disabled={saveMutation.isPending}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50"
                >
                  {saveMutation.isPending ? "Saving..." : "Save & Revalidate"}
                </button>
              </form>
            )}

            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
                Manual Correction History ({corrections.length})
              </div>
              {corrections.length === 0 ? (
                <p className="p-4 text-xs text-slate-500">No manual edits recorded yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {corrections.map((c: Record<string, string>) => (
                    <div key={c.id} className="p-3.5 space-y-0.5">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-medium text-slate-900">{c.field_name}</span>
                        <span className="text-slate-500 font-mono">{new Date(c.created_at).toLocaleString()}</span>
                      </div>
                      <p className="font-mono text-slate-700">
                        {c.old_value ?? "null"} -&gt; {c.new_value ?? "null"}
                      </p>
                      <p className="text-slate-500">
                        By {c.corrected_by} · {c.reason}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
                Reprocess &amp; Job History ({jobs.length})
              </div>
              {jobs.length === 0 ? (
                <p className="p-4 text-xs text-slate-500">No job attempts logged.</p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {jobs.map((j: Record<string, string | number | boolean>) => (
                    <div key={String(j.id)} className="px-4 py-2.5 flex items-center justify-between">
                      <div>
                        <StatusLabel status={String(j.status)} />
                        <span className="ml-2 text-slate-500 font-mono">Attempt #{String(j.attempts)}</span>
                        {j.dead_letter_reason && <p className="text-red-700 mt-0.5">{String(j.dead_letter_reason)}</p>}
                      </div>
                      <span className="text-slate-500 font-mono">{new Date(String(j.created_at)).toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
