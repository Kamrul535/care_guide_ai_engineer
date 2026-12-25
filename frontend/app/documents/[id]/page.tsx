"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "next/navigation";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { AppShell } from "@/components/AppShell";
import { invoiceCorrectionSchema, type InvoiceCorrectionValues } from "@/schemas/invoice";
import { apiClient } from "@/services/api";

export default function DocumentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();

  const { data: docData } = useQuery({
    queryKey: ["document", id],
    queryFn: async () => (await apiClient.get(`/documents/${id}/`)).data,
  });

  const { data: extData } = useQuery({
    queryKey: ["extraction", id],
    queryFn: async () => (await apiClient.get(`/documents/${id}/extraction/`)).data,
  });

  const form = useForm<InvoiceCorrectionValues>({
    resolver: zodResolver(invoiceCorrectionSchema),
    defaultValues: { line_items: [] },
  });

  useEffect(() => {
    if (extData?.invoice) {
      form.reset({
        invoice_number: extData.invoice.invoice_number,
        invoice_date: extData.invoice.invoice_date,
        supplier_name: extData.invoice.supplier_name,
        customer_name: extData.invoice.customer_name,
        currency: extData.invoice.currency,
        subtotal: extData.invoice.subtotal,
        tax: extData.invoice.tax,
        total: extData.invoice.total,
        reason: "Manual verification correction",
        line_items: extData.invoice.line_items || [],
      });
    }
  }, [extData, form]);

  const mutation = useMutation({
    mutationFn: (values: InvoiceCorrectionValues) => apiClient.patch(`/documents/${id}/extraction/`, values),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["extraction", id] }),
  });

  return (
    <AppShell>
      <h1 className="text-xl font-bold text-slate-900 mb-4">{docData?.document?.filename || "Document Details"}</h1>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <pre className="bg-white border border-slate-200 rounded-lg p-4 text-xs font-mono whitespace-pre-wrap max-h-[600px] overflow-auto">
          {docData?.extracted_text?.full_text || "No extracted text available."}
        </pre>
        <form
          onSubmit={form.handleSubmit((vals) => mutation.mutate(vals))}
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-3"
        >
          <h2 className="text-sm font-semibold">Structured Invoice Correction</h2>
          <input {...form.register("invoice_number")} placeholder="Invoice Number" className="w-full px-3 py-1.5 text-xs border rounded" />
          <input {...form.register("supplier_name")} placeholder="Supplier" className="w-full px-3 py-1.5 text-xs border rounded" />
          <input {...form.register("subtotal")} placeholder="Subtotal" className="w-full px-3 py-1.5 text-xs font-mono border rounded" />
          <input {...form.register("tax")} placeholder="Tax" className="w-full px-3 py-1.5 text-xs font-mono border rounded" />
          <input {...form.register("total")} placeholder="Total" className="w-full px-3 py-1.5 text-xs font-mono border rounded" />
          <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-md">
            Save & Revalidate
          </button>
        </form>
      </div>
    </AppShell>
  );
}
