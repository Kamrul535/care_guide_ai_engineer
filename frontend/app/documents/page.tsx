"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { StatusLabel } from "@/components/StatusLabel";
import { apiClient } from "@/services/api";

export default function DocumentsPage() {
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState("");

  const { data, isLoading } = useQuery({
    queryKey: ["documents", statusFilter],
    queryFn: async () => {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : "";
      return (await apiClient.get(`/documents/${qs}`)).data;
    },
  });

  const deleteDoc = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/documents/${id}/`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["documents"] }),
  });

  const docs = data?.results ?? [];

  return (
    <AppShell>
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900">Documents Ledger</h1>
            <p className="text-xs text-slate-500 mt-0.5">All uploaded PDFs, scanned images, and XLSX/CSV files.</p>
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
          >
            <option value="">All Statuses</option>
            <option value="COMPLETED">COMPLETED</option>
            <option value="NEEDS_REVIEW">NEEDS_REVIEW</option>
            <option value="CORRUPTED_FILE">CORRUPTED_FILE</option>
            <option value="FAILED">FAILED</option>
            <option value="QUEUED">QUEUED</option>
          </select>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {isLoading ? (
            <div className="p-6 text-xs text-slate-500">Loading documents...</div>
          ) : docs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 space-y-2">
              <p>No matching documents found.</p>
              <Link href="/upload" className="inline-block text-blue-700 font-medium hover:underline">
                Upload First Document
              </Link>
            </div>
          ) : (
            <table className="min-w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium">Filename</th>
                  <th className="px-4 py-2.5 text-left font-medium">Type</th>
                  <th className="px-4 py-2.5 text-left font-medium">Invoice #</th>
                  <th className="px-4 py-2.5 text-left font-medium">Supplier</th>
                  <th className="px-4 py-2.5 text-right font-medium">Total</th>
                  <th className="px-4 py-2.5 text-right font-medium">Issues</th>
                  <th className="px-4 py-2.5 text-left font-medium">Status</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {docs.map((doc: Record<string, string | number | null>) => (
                  <tr key={String(doc.id)} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-medium text-blue-700">
                      <Link href={`/documents/${doc.id}`} className="hover:underline">
                        {doc.filename}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">{doc.file_type}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">{doc.invoice_number || "null"}</td>
                    <td className="px-4 py-2.5">{doc.supplier_name || "null"}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {doc.total ? `${doc.currency || ""} ${doc.total}` : "null"}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{doc.issues_count ?? 0}</td>
                    <td className="px-4 py-2.5">
                      <StatusLabel status={String(doc.status)} />
                    </td>
                    <td className="px-4 py-2.5 text-right space-x-3 whitespace-nowrap">
                      <Link href={`/documents/${doc.id}`} className="text-blue-700 hover:underline">
                        Inspect
                      </Link>
                      <button
                        type="button"
                        onClick={() => deleteDoc.mutate(String(doc.id))}
                        className="text-red-700 hover:underline"
                      >
                        Delete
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
