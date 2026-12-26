"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
      <div className="space-y-5">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Validation Review Queue</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Records flagged by deterministic math checks, missing required fields, duplicates, or cross-document mismatches.
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {isLoading ? (
            <div className="p-6 text-xs text-slate-500">Loading review queue...</div>
          ) : items.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">All uploaded documents have passed or been approved.</div>
          ) : (
            <table className="min-w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium">Document</th>
                  <th className="px-4 py-2.5 text-left font-medium">Invoice #</th>
                  <th className="px-4 py-2.5 text-left font-medium">Supplier</th>
                  <th className="px-4 py-2.5 text-right font-medium">Total</th>
                  <th className="px-4 py-2.5 text-right font-medium">Findings</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((r: Record<string, string | number | null>) => (
                  <tr key={String(r.document_id)} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-medium text-blue-700">
                      <Link href={`/documents/${r.document_id}`} className="hover:underline">
                        {r.filename}
                      </Link>
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums">{r.invoice_number || "null"}</td>
                    <td className="px-4 py-3">{r.supplier_name || "null"}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {r.total ? `${r.currency || ""} ${r.total}` : "null"}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-red-700">{r.issues_count ?? 0}</td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      <Link href={`/documents/${r.document_id}`} className="text-blue-700 hover:underline">
                        Edit &amp; Inspect
                      </Link>
                      <button
                        type="button"
                        onClick={() => approve.mutate(String(r.document_id))}
                        className="px-3 py-1 bg-emerald-700 text-white rounded hover:bg-emerald-800"
                      >
                        Approve
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </AppShell>
  );
}
