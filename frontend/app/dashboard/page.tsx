"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Clock, Files, FileWarning, UploadCloud } from "lucide-react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { StatusLabel } from "@/components/StatusLabel";
import { apiClient } from "@/services/api";

export default function DashboardPage() {
  const { data, isLoading } = useQuery({
    queryKey: ["dashboard-stats"],
    queryFn: async () => (await apiClient.get("/dashboard/statistics/")).data,
  });

  const { data: docsData } = useQuery({
    queryKey: ["dashboard-recent-docs"],
    queryFn: async () => (await apiClient.get("/documents/")).data,
  });

  const s = data?.summary ?? {};
  const docs = (docsData?.results ?? []).slice(0, 8);

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">Operations Overview</h1>
            <p className="text-[13px] text-slate-500 mt-1">
              Document throughput, review queue backlog, dead-letter isolation, and processing latency.
            </p>
          </div>
          <Link
            href="/upload"
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap shrink-0 shadow-xs"
          >
            <UploadCloud className="w-3.5 h-3.5 shrink-0" />
            <span>Upload Documents</span>
          </Link>
        </div>

        {isLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="bg-white border border-slate-200/80 rounded-xl p-5 h-[96px] shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
            <div className="bg-white border border-slate-200/80 rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] min-w-0">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-500 truncate">Total Documents</p>
                <Files className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </div>
              <p className="text-2xl font-bold font-mono tabular-nums mt-2 text-slate-950 tracking-tight">
                {s.total_documents ?? 0}
              </p>
            </div>

            <div className="bg-white border border-slate-200/80 rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] min-w-0">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-emerald-700 truncate">Completed</p>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              </div>
              <p className="text-2xl font-bold font-mono tabular-nums mt-2 text-slate-950 tracking-tight">
                {s.completed_documents ?? 0}
              </p>
            </div>

            <div className="bg-white border border-slate-200/80 rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] min-w-0">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-amber-700 truncate">Needs Review</p>
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              </div>
              <p className="text-2xl font-bold font-mono tabular-nums mt-2 text-slate-950 tracking-tight">
                {s.needs_review_documents ?? 0}
              </p>
            </div>

            <div className="bg-white border border-slate-200/80 rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] min-w-0">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-red-700 truncate">Corrupted / Failed</p>
                <FileWarning className="w-3.5 h-3.5 text-red-600 shrink-0" />
              </div>
              <p className="text-2xl font-bold font-mono tabular-nums mt-2 text-slate-950 tracking-tight">
                {(s.corrupted_documents ?? 0) + (s.failed_documents ?? 0)}
              </p>
            </div>

            <div className="bg-white border border-slate-200/80 rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] min-w-0">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-red-700 truncate">Dead-Letter Queue</p>
                <FileWarning className="w-3.5 h-3.5 text-red-600 shrink-0" />
              </div>
              <p className="text-2xl font-bold font-mono tabular-nums mt-2 text-slate-950 tracking-tight">
                {s.dead_letter_jobs ?? 0}
              </p>
            </div>

            <div className="bg-white border border-slate-200/80 rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] min-w-0">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-500 truncate">p50 / p95 Latency</p>
                <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </div>
              <p className="text-base font-bold font-mono tabular-nums mt-3 text-slate-950 whitespace-nowrap">
                {Math.round(s.p50_processing_ms ?? 0)} / {Math.round(s.p95_processing_ms ?? 0)} ms
              </p>
            </div>
          </div>
        )}

        <div className="bg-white border border-slate-200/80 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between gap-4">
            <h2 className="font-display text-sm font-semibold text-slate-950">Recent Documents</h2>
            <Link
              href="/documents"
              className="text-xs font-semibold text-blue-700 hover:text-blue-800 hover:underline whitespace-nowrap shrink-0"
            >
              View All Documents
            </Link>
          </div>
          {docs.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
                <Files className="w-5 h-5" />
              </div>
              <p className="text-xs text-slate-500">No documents uploaded in this organization yet.</p>
              <Link
                href="/upload"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
              >
                Upload PDF, Image, or Spreadsheet Files
              </Link>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50/70 border-b border-slate-200/80 text-slate-500">
                  <tr>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Filename</th>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Invoice #</th>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Supplier</th>
                    <th className="px-5 py-3 text-right font-semibold whitespace-nowrap">Total</th>
                    <th className="px-5 py-3 text-right font-semibold whitespace-nowrap">Issues</th>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {docs.map((doc: Record<string, string | number | null>) => (
                    <tr key={String(doc.id)} className="hover:bg-slate-50/80">
                      <td className="px-5 py-3.5 font-medium text-blue-700 max-w-[260px] truncate">
                        <Link href={`/documents/${doc.id}`} className="hover:underline">
                          {doc.filename}
                        </Link>
                      </td>
                      <td className="px-5 py-3.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {doc.invoice_number || "null"}
                      </td>
                      <td className="px-5 py-3.5 text-slate-700 max-w-[200px] truncate">
                        {doc.supplier_name || "null"}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-900 font-medium whitespace-nowrap">
                        {doc.total ? `${doc.currency || ""} ${doc.total}` : "null"}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {doc.issues_count ?? 0}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <StatusLabel status={String(doc.status)} />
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
