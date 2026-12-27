"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { apiClient } from "@/services/api";

export default function ValidationReviewPage() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["reviews"],
    queryFn: async () => (await apiClient.get("/reviews/")).data,
  });

  const approve = useMutation({
    mutationFn: (id: string) => apiClient.post(`/reviews/${id}/approve/`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["reviews"] }),
  });

  const items = data?.results ?? [];

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">Validation Review Queue</h1>
          <p className="text-[13px] text-slate-500 mt-1">
            Records flagged by deterministic math checks, missing required fields, duplicates, or cross-document
            mismatches.
          </p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
          {isLoading ? (
            <div className="p-6 text-xs text-slate-500">Loading review queue...</div>
          ) : items.length === 0 ? (
            <div className="p-10 text-center space-y-2.5">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <p className="text-xs text-slate-500">All uploaded documents have passed or been approved.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50/70 border-b border-slate-200/80 text-slate-500">
                  <tr>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Document</th>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Invoice #</th>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Supplier</th>
                    <th className="px-5 py-3 text-right font-semibold whitespace-nowrap">Total</th>
                    <th className="px-5 py-3 text-right font-semibold whitespace-nowrap">Findings</th>
                    <th className="px-5 py-3 text-right font-semibold whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((r: Record<string, string | number | null>) => (
                    <tr key={String(r.document_id)} className="hover:bg-slate-50/80">
                      <td className="px-5 py-3.5 font-medium text-blue-700 max-w-[240px] truncate">
                        <Link href={`/documents/${r.document_id}`} className="hover:underline">
                          {r.filename}
                        </Link>
                      </td>
                      <td className="px-5 py-3.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {r.invoice_number || "null"}
                      </td>
                      <td className="px-5 py-3.5 text-slate-700 max-w-[180px] truncate">
                        {r.supplier_name || "null"}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                        {r.total ? `${r.currency || ""} ${r.total}` : "null"}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums font-semibold text-red-700 whitespace-nowrap">
                        {r.issues_count ?? 0}
                      </td>
                      <td className="px-5 py-3.5 text-right space-x-3 whitespace-nowrap">
                        <Link
                          href={`/documents/${r.document_id}`}
                          className="font-semibold text-blue-700 hover:underline"
                        >
                          Edit &amp; Inspect
                        </Link>
                        <button
                          type="button"
                          onClick={() => approve.mutate(String(r.document_id))}
                          className="px-3 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-md hover:bg-emerald-800 whitespace-nowrap cursor-pointer"
                        >
                          Approve
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
