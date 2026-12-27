"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Files, UploadCloud } from "lucide-react";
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
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">Documents Ledger</h1>
            <p className="text-[13px] text-slate-500 mt-1">All uploaded PDFs, scanned images, and XLSX/CSV files.</p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 px-3 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 hover:border-slate-300"
            >
              <option value="">All Statuses</option>
              <option value="COMPLETED">COMPLETED</option>
              <option value="NEEDS_REVIEW">NEEDS_REVIEW</option>
              <option value="CORRUPTED_FILE">CORRUPTED_FILE</option>
              <option value="FAILED">FAILED</option>
              <option value="QUEUED">QUEUED</option>
            </select>
            <Link
              href="/upload"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap shadow-xs"
            >
              <UploadCloud className="w-3.5 h-3.5 shrink-0" />
              <span>Upload</span>
            </Link>
          </div>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
          {isLoading ? (
            <div className="p-6 text-xs text-slate-500">Loading documents...</div>
          ) : docs.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
                <Files className="w-5 h-5" />
              </div>
              <p className="text-xs text-slate-500">No matching documents found.</p>
              <Link
                href="/upload"
                className="inline-flex items-center px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
              >
                Upload First Document
              </Link>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50/70 border-b border-slate-200/80 text-slate-500">
                  <tr>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Filename</th>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Type</th>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Invoice #</th>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Supplier</th>
                    <th className="px-5 py-3 text-right font-semibold whitespace-nowrap">Total</th>
                    <th className="px-5 py-3 text-right font-semibold whitespace-nowrap">Issues</th>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Status</th>
                    <th className="px-5 py-3 text-right font-semibold whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {docs.map((doc: Record<string, string | number | null>) => (
                    <tr key={String(doc.id)} className="hover:bg-slate-50/80">
                      <td className="px-5 py-3.5 font-medium text-blue-700 max-w-[240px] truncate">
                        <Link href={`/documents/${doc.id}`} className="hover:underline">
                          {doc.filename}
                        </Link>
                      </td>
                      <td className="px-5 py-3.5 font-mono text-slate-500 whitespace-nowrap">{doc.file_type}</td>
                      <td className="px-5 py-3.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {doc.invoice_number || "null"}
                      </td>
                      <td className="px-5 py-3.5 text-slate-700 max-w-[180px] truncate">
                        {doc.supplier_name || "null"}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                        {doc.total ? `${doc.currency || ""} ${doc.total}` : "null"}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {doc.issues_count ?? 0}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <StatusLabel status={String(doc.status)} />
                      </td>
                      <td className="px-5 py-3.5 text-right space-x-3 whitespace-nowrap">
                        <Link href={`/documents/${doc.id}`} className="font-semibold text-blue-700 hover:underline">
                          Inspect
                        </Link>
                        <button
                          type="button"
                          onClick={() => deleteDoc.mutate(String(doc.id))}
                          className="font-semibold text-red-700 hover:underline cursor-pointer"
                        >
                          Delete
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
